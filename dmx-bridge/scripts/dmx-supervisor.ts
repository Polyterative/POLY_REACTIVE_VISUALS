import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { createManagedChildren } from './supervisor/children';
import { loadConfig, packageRoot, parseArgs, validateVariant } from './supervisor/config';
import { CHILD_NAMES, type DMXVariantConfig, type ManagedChild, type SupervisorConfig } from './supervisor/types';

class Supervisor {
  private readonly root: string;
  private readonly configPath: string;
  private readonly variantName: string;
  private config: SupervisorConfig;
  private variant: DMXVariantConfig;
  private children: ManagedChild[];
  private restartDelayMs: number;
  private maxRestarts: number;
  private shutdownGraceMs: number;
  private statusIntervalMs: number;
  private statusTimer?: NodeJS.Timeout;
  private watchDebounceTimer?: NodeJS.Timeout;
  private watchDebounceMs: number;
  private readonly watchers: fs.FSWatcher[] = [];
  private readonly pendingRestartReasons = new Set<string>();
  private stopping = false;
  private restartingAll = false;
  private restartQueued = false;
  private readonly dashboardEnabled = process.stdout.isTTY && process.env.DMX_SUPERVISOR_TUI !== '0';
  private dashboardTimer?: NodeJS.Timeout;
  private readonly recentEvents: string[] = [];
  private activeSequence = '-';
  private sequenceEnergy = '-';
  private sequencePhrase = '-';
  private sequenceRating = '-';
  private nextChange = '-';
  private liveScore = '0.00';
  private targetEnergy = '-';
  private liveDrivers = 'kick=0.00 percussion=0.00 lfoMotion=0.00';

  constructor(root: string, configPath: string, config: SupervisorConfig, variantName: string, variant: DMXVariantConfig) {
    this.root = root;
    this.configPath = configPath;
    this.config = config;
    this.variantName = variantName;
    this.variant = variant;
    this.children = createManagedChildren({ root, variantName, variant });
    this.restartDelayMs = config.restart?.delayMs ?? 1500;
    this.maxRestarts = config.restart?.maxRestarts ?? 8;
    this.shutdownGraceMs = config.shutdown?.graceMs ?? 3500;
    this.statusIntervalMs = Math.max(0, config.statusIntervalSeconds ?? 15) * 1000;
    this.watchDebounceMs = config.watch?.debounceMs ?? 500;
  }

  start() {
    this.logEvent(`DMX supervisor (${this.variantName})`);
    if (this.variant.description) {
      this.logEvent(this.variant.description);
    }
    this.printHeader();
    for (const child of this.children) {
      this.startChild(child);
    }

    if (this.dashboardEnabled) {
      this.dashboardTimer = setInterval(() => this.renderDashboard(), 250);
      this.renderDashboard();
    }
    if (this.statusIntervalMs > 0) {
      this.statusTimer = setInterval(() => this.printStatus(), this.statusIntervalMs);
    }
    this.setupSignals();
    this.setupInput();
    this.setupFileWatchers();
  }

  private loadRuntimeConfig() {
    const config = loadConfig(this.root, this.configPath);
    const variant = config.variants[this.variantName];
    if (!variant) {
      throw new Error(`Unknown DMX variant "${this.variantName}". Available variants: ${Object.keys(config.variants).join(', ')}`);
    }
    validateVariant(config, this.variantName, variant);
    return {
      config,
      variant,
      children: createManagedChildren({ root: this.root, variantName: this.variantName, variant }),
      restartDelayMs: config.restart?.delayMs ?? 1500,
      maxRestarts: config.restart?.maxRestarts ?? 8,
      shutdownGraceMs: config.shutdown?.graceMs ?? 3500,
      statusIntervalMs: Math.max(0, config.statusIntervalSeconds ?? 15) * 1000,
      watchDebounceMs: config.watch?.debounceMs ?? 500,
    };
  }

  private applyRuntimeConfig(runtime: ReturnType<Supervisor['loadRuntimeConfig']>) {
    this.config = runtime.config;
    this.variant = runtime.variant;
    this.children = runtime.children;
    this.restartDelayMs = runtime.restartDelayMs;
    this.maxRestarts = runtime.maxRestarts;
    this.shutdownGraceMs = runtime.shutdownGraceMs;
    this.statusIntervalMs = runtime.statusIntervalMs;
    this.watchDebounceMs = runtime.watchDebounceMs;
  }

  private printHeader() {
    this.logEvent(`Bridge OSC ${this.variant.bridge.oscHost}:${this.variant.bridge.oscPort} driver=${this.variant.bridge.driver} fps=${this.variant.bridge.fps} serial=${this.variant.bridge.serial ?? 'n/a'}`);
    this.logEvent(`Clock ${this.variant.clock.mode} -> ${this.variant.clock.host}:${this.variant.clock.port} bpm=${this.variant.clock.bpm} steps=${this.variant.clock.steps}`);
    this.logEvent(`Sequencer ${this.variant.sequencer.listenHost}:${this.variant.sequencer.listenPort} -> ${this.variant.sequencer.dmxHost}:${this.variant.sequencer.dmxPort} base=${this.variant.sequencer.base} hsi<=${this.config.safety?.maxHsiIntensity ?? 0.1} mode6<=${this.config.safety?.maxMode6Intensity ?? 0.1}`);
    this.logEvent('Commands: s=status, h=help, q=quit');
  }

  private startChild(child: ManagedChild) {
    child.status = 'starting';
    child.exitCode = undefined;
    child.exitSignal = undefined;
    child.startedAt = Date.now();
    this.logEvent(`[supervisor] starting ${child.name}: ${child.command} ${child.args.join(' ')}`);

    const childProcess = spawn(child.command, child.args, {
      cwd: this.root,
      env: process.env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.process = childProcess;
    child.pid = childProcess.pid;
    child.status = 'running';
    this.logEvent(`[supervisor] ${child.name} running pid=${child.pid ?? 'unknown'}`);

    childProcess.stdout.on('data', (chunk: Buffer) => this.handleOutput(child, chunk, false));
    childProcess.stderr.on('data', (chunk: Buffer) => this.handleOutput(child, chunk, true));
    childProcess.on('error', (error) => {
      this.recordLine(child, `spawn error: ${error.message}`);
      this.logEvent(`[${child.name}] spawn error: ${error.message}`, true);
    });
    childProcess.on('close', (code, signal) => this.handleClose(child, code, signal));
  }

  private handleOutput(child: ManagedChild, chunk: Buffer, isError: boolean) {
    for (const line of chunk.toString().split(/\r?\n/)) {
      const trimmedLine = line.trimEnd();
      if (!trimmedLine) {
        continue;
      }
      this.recordLine(child, trimmedLine);
      this.updateDashboardState(child, trimmedLine);
      if (child.quietPatterns.some((pattern) => pattern.test(trimmedLine))) {
        if (this.dashboardEnabled) {
          this.renderDashboard();
        }
        continue;
      }
      const output = `[${child.name}] ${trimmedLine}`;
      if (this.dashboardEnabled) {
        if (this.isDashboardEvent(child, trimmedLine, isError)) {
          this.logEvent(output, isError);
        } else {
          this.renderDashboard();
        }
      } else if (isError) {
        console.error(output);
      } else {
        console.log(output);
      }
    }
  }

  private recordLine(child: ManagedChild, line: string) {
    child.lastLines.push(line);
    child.lastLines = child.lastLines.slice(-6);
  }

  private handleClose(child: ManagedChild, code: number | null, signal: NodeJS.Signals | null) {
    child.exitCode = code;
    child.exitSignal = signal;
    child.pid = undefined;
    child.process = undefined;
    if (child.killTimer) {
      clearTimeout(child.killTimer);
      child.killTimer = undefined;
    }
    if (child.stopResolvers) {
      for (const resolve of child.stopResolvers) {
        resolve();
      }
      child.stopResolvers = undefined;
    }

    const detail = `code=${code ?? 'null'} signal=${signal ?? 'none'}`;
    if (this.stopping || this.restartingAll) {
      child.status = 'exited';
      this.logEvent(`[supervisor] ${child.name} stopped (${detail})`);
      return;
    }

    child.status = 'restarting';
    this.logEvent(`[supervisor] ${child.name} exited unexpectedly (${detail})`, true);
    if (child.lastLines.length > 0) {
      this.logEvent(`[supervisor] ${child.name} last logs: ${child.lastLines.join(' | ')}`, true);
    }

    if (child.restarts >= this.maxRestarts) {
      child.status = 'exited';
      this.logEvent(`[supervisor] ${child.name} reached max restarts (${this.maxRestarts}); leaving it stopped`, true);
      return;
    }

    child.restarts += 1;
    child.restartTimer = setTimeout(() => {
      child.restartTimer = undefined;
      if (!this.stopping) {
        this.startChild(child);
      }
    }, this.restartDelayMs);
  }

  private printStatus() {
    if (this.dashboardEnabled) {
      this.renderDashboard();
      return;
    }
    console.log('[supervisor] status');
    for (const name of CHILD_NAMES) {
      const child = this.children.find((candidate) => candidate.name === name);
      if (!child) {
        continue;
      }
      const uptime = child.startedAt && child.pid ? `${Math.floor((Date.now() - child.startedAt) / 1000)}s` : '-';
      const last = child.lastLines.at(-1) ?? '-';
      console.log(`  ${child.name.padEnd(9)} status=${child.status.padEnd(10)} pid=${String(child.pid ?? '-').padEnd(7)} restarts=${child.restarts} uptime=${uptime} last="${last}"`);
    }
  }

  private setupSignals() {
    process.on('SIGINT', () => this.shutdown('SIGINT'));
    process.on('SIGTERM', () => this.shutdown('SIGTERM'));
  }

  private setupInput() {
    if (process.stdin.isTTY) {
      process.stdin.setEncoding('utf8');
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.on('data', (data) => {
        const key = data.toString().toLowerCase();
        if (key === '\u0003' || key === 'q') {
          this.shutdown('keyboard');
        } else if (key === 's') {
          this.printStatus();
        } else if (key === 'h') {
          this.logEvent('Commands: s=status, h=help, q=quit. File changes trigger a debounced full-stack restart; SIGINT/SIGTERM cleanly stop all supervised children.');
        }
      });
      return;
    }

    const input = readline.createInterface({ input: process.stdin });
    input.on('line', (line) => {
      const command = line.trim().toLowerCase();
      if (command === 'q' || command === 'quit') {
        this.shutdown('stdin');
      } else if (command === 's' || command === 'status') {
        this.printStatus();
      }
    });
  }

  private setupFileWatchers() {
    if (this.config.watch?.enabled === false) {
      this.logEvent('[supervisor] file watching disabled by config');
      return;
    }

    const watchedPaths = this.collectWatchPaths();
    for (const watchedPath of watchedPaths) {
      try {
        const isDirectory = fs.statSync(watchedPath).isDirectory();
        const watcher = fs.watch(watchedPath, (eventType, filename) => {
          const changedPath = isDirectory && filename ? path.resolve(watchedPath, filename.toString()) : watchedPath;
          if (!this.isRelevantWatchPath(changedPath)) {
            return;
          }
          const relativePath = path.relative(this.root, changedPath) || path.basename(watchedPath);
          this.scheduleFullRestart(`${eventType} ${relativePath}`);
        });
        watcher.on('error', (error) => {
          this.logEvent(`[supervisor] file watcher error for ${path.relative(this.root, watchedPath)}: ${error.message}`, true);
        });
        this.watchers.push(watcher);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logEvent(`[supervisor] failed to watch ${path.relative(this.root, watchedPath)}: ${message}`, true);
      }
    }

    this.logEvent(`[supervisor] watching ${this.watchers.length} source/config paths for full-stack restarts`);
  }

  private collectWatchPaths() {
    const configuredPaths = this.config.watch?.paths;
    const defaults = [
      this.configPath,
      this.variant.bridge.config,
      'package.json',
      'pnpm-lock.yaml',
      'tsconfig.json',
      'src',
      'scripts',
      'types',
    ];
    const candidates = configuredPaths && configuredPaths.length > 0 ? configuredPaths : defaults;
    const watchPaths = new Set<string>();

    for (const candidate of candidates) {
      const resolved = path.resolve(this.root, candidate);
      if (!fs.existsSync(resolved)) {
        continue;
      }

      const stats = fs.statSync(resolved);
      if (stats.isDirectory()) {
        this.addDirectoryWatchPaths(resolved, watchPaths);
      } else {
        watchPaths.add(resolved);
      }
    }

    return Array.from(watchPaths).sort();
  }

  private addDirectoryWatchPaths(directoryPath: string, watchPaths: Set<string>) {
    const relativeDirectory = path.relative(this.root, directoryPath);
    if (relativeDirectory.startsWith('dist') || relativeDirectory.includes(`node_modules${path.sep}`)) {
      return;
    }

    watchPaths.add(directoryPath);
    for (const entry of fs.readdirSync(directoryPath, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      if (entry.name === 'dist' || entry.name === 'node_modules' || entry.name.startsWith('.')) {
        continue;
      }
      this.addDirectoryWatchPaths(path.join(directoryPath, entry.name), watchPaths);
    }
  }

  private isRelevantWatchPath(changedPath: string) {
    const relativePath = path.relative(this.root, changedPath);
    if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      return false;
    }
    if (relativePath.startsWith(`dist${path.sep}`) || relativePath.includes(`node_modules${path.sep}`)) {
      return false;
    }

    const basename = path.basename(relativePath);
    return basename === 'package.json'
      || basename === 'pnpm-lock.yaml'
      || basename === 'tsconfig.json'
      || basename === path.basename(this.configPath)
      || basename === path.basename(this.variant.bridge.config)
      || relativePath.endsWith('.ts')
      || relativePath.endsWith('.json');
  }

  private scheduleFullRestart(reason: string) {
    if (this.stopping) {
      return;
    }

    this.pendingRestartReasons.add(reason);
    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer);
    } else {
      this.logEvent(`[supervisor] file change detected (${reason}); restarting full DMX stack after ${this.watchDebounceMs}ms debounce`);
    }

    this.watchDebounceTimer = setTimeout(() => {
      this.watchDebounceTimer = undefined;
      const reasons = Array.from(this.pendingRestartReasons).join('; ');
      this.pendingRestartReasons.clear();
      void this.restartAll(reasons);
    }, this.watchDebounceMs);
  }

  private async restartAll(reason: string) {
    if (this.stopping) {
      return;
    }

    if (this.restartingAll) {
      this.restartQueued = true;
      this.logEvent(`[supervisor] restart already in progress; queued another restart (${reason})`);
      return;
    }

    let runtime: ReturnType<Supervisor['loadRuntimeConfig']>;
    try {
      runtime = this.loadRuntimeConfig();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logEvent(`[supervisor] config validation failed after file change; keeping current stack running: ${message}`, true);
      return;
    }

    this.restartingAll = true;
    this.logEvent(`[supervisor] restarting full DMX stack (${reason})`);
    const oldChildren = this.children;
    for (const child of oldChildren) {
      if (child.restartTimer) {
        clearTimeout(child.restartTimer);
        child.restartTimer = undefined;
      }
    }
    await Promise.all(oldChildren.map((child) => this.stopChild(child)));
    this.applyRuntimeConfig(runtime);
    this.resetFileWatchers();
    for (const child of this.children) {
      this.startChild(child);
    }
    this.logEvent(`[supervisor] full DMX stack running: ${this.children.map((child) => `${child.name} pid=${child.pid ?? 'unknown'}`).join(', ')}`);
    this.restartingAll = false;

    if (this.restartQueued) {
      this.restartQueued = false;
      await this.restartAll('queued changes during restart');
    }
  }

  private shutdown(reason: string) {
    if (this.stopping) {
      return;
    }
    this.stopping = true;
    this.logEvent(`[supervisor] shutting down (${reason})`);
    if (this.statusTimer) {
      clearInterval(this.statusTimer);
    }
    if (this.dashboardTimer) {
      clearInterval(this.dashboardTimer);
    }
    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer);
      this.watchDebounceTimer = undefined;
    }
    for (const watcher of this.watchers) {
      this.closeWatcher(watcher);
    }
    this.watchers.splice(0, this.watchers.length);
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
    }

    for (const child of this.children) {
      if (child.restartTimer) {
        clearTimeout(child.restartTimer);
        child.restartTimer = undefined;
      }
      this.stopChild(child);
    }

    setTimeout(() => {
      this.printStatus();
      process.exit(0);
    }, this.shutdownGraceMs + 250);
  }

  private stopChild(child: ManagedChild) {
    if (!child.process || !child.pid) {
      child.status = 'exited';
      return Promise.resolve();
    }

    this.logEvent(`[supervisor] stopping ${child.name} pid=${child.pid}`);
    child.status = 'stopping';
    const stopped = new Promise<void>((resolve) => {
      child.stopResolvers = child.stopResolvers ?? [];
      child.stopResolvers.push(resolve);
    });
    if (!this.signalChild(child, 'SIGTERM')) {
      child.status = 'exited';
      child.process = undefined;
      child.pid = undefined;
      for (const resolve of child.stopResolvers ?? []) {
        resolve();
      }
      child.stopResolvers = undefined;
      return stopped;
    }
    child.killTimer = setTimeout(() => {
      if (child.process && child.pid) {
        this.logEvent(`[supervisor] ${child.name} did not stop within ${this.shutdownGraceMs}ms; sending SIGKILL to pid=${child.pid}`, true);
        this.signalChild(child, 'SIGKILL');
      }
    }, this.shutdownGraceMs);
    return stopped;
  }

  private signalChild(child: ManagedChild, signal: NodeJS.Signals) {
    if (!child.pid) {
      return false;
    }
    try {
      if (process.platform !== 'win32') {
        process.kill(-child.pid, signal);
      } else {
        child.process?.kill(signal);
      }
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logEvent(`[supervisor] failed to signal ${child.name}: ${message}`, true);
      return false;
    }
  }

  private logEvent(message: string, isError = false) {
    const timestamped = `${new Date().toLocaleTimeString()} ${message}`;
    this.recentEvents.push(timestamped);
    this.recentEvents.splice(0, Math.max(0, this.recentEvents.length - 8));
    if (this.dashboardEnabled) {
      this.renderDashboard();
      return;
    }
    if (isError) {
      console.error(message);
    } else {
      console.log(message);
    }
  }

  private updateDashboardState(child: ManagedChild, line: string) {
    if (child.name !== 'sequencer') {
      return;
    }

    const bankMatch = /^Sequence bank enabled .* active=(\S+) sequenceEnergy=(\S+) sequenceRating=(\S+) phrase=(\S+)/.exec(line);
    if (bankMatch) {
      this.activeSequence = bankMatch[1] ?? '-';
      this.sequenceEnergy = bankMatch[2] ?? '-';
      this.sequenceRating = bankMatch[3] ?? '-';
      this.sequencePhrase = bankMatch[4] ?? '-';
      return;
    }

    const transitionMatch = /^Sequence (\S+) -> (\S+) sequenceEnergy=(\S+) sequenceRating=(\S+) liveScore=(\S+) target=(\S+) phrase=(\S+)(?: nextSteps=(\S+) nextBeats=(\S+))?/.exec(line);
    if (transitionMatch) {
      this.activeSequence = transitionMatch[2] ?? '-';
      this.sequenceEnergy = transitionMatch[3] ?? '-';
      this.sequenceRating = transitionMatch[4] ?? '-';
      this.liveScore = transitionMatch[5] ?? this.liveScore;
      this.targetEnergy = transitionMatch[6] ?? this.targetEnergy;
      this.sequencePhrase = transitionMatch[7] ?? '-';
      this.nextChange = transitionMatch[8] && transitionMatch[9]
        ? `${transitionMatch[8]} steps / ${transitionMatch[9]} beats`
        : this.nextChange;
      return;
    }

    const energyMatch = /^Energy liveScore=(\S+) target=(\S+) kick=(\S+) percussion=(\S+) lfoMotion=(\S+)(?: nextSteps=(\S+) nextBeats=(\S+))?/.exec(line);
    if (energyMatch) {
      this.liveScore = energyMatch[1] ?? this.liveScore;
      this.targetEnergy = energyMatch[2] ?? this.targetEnergy;
      this.liveDrivers = `kick=${energyMatch[3]} percussion=${energyMatch[4]} lfoMotion=${energyMatch[5]}`;
      this.nextChange = energyMatch[6] && energyMatch[7]
        ? `${energyMatch[6]} steps / ${energyMatch[7]} beats`
        : this.nextChange;
    }
  }

  private isDashboardEvent(child: ManagedChild, line: string, isError: boolean) {
    return isError
      || child.name === 'sequencer' && (/^Sequence /.test(line) || /^Energy /.test(line))
      || /OSC listening|DMX universe|Open DMX|transport=|Clock transport|ERROR/.test(line);
  }

  private renderDashboard() {
    if (!this.dashboardEnabled) {
      return;
    }

    const rows = [
      `DMX supervisor ${this.variantName}  ${new Date().toLocaleTimeString()}`,
      `Bridge  ${this.variant.bridge.oscHost}:${this.variant.bridge.oscPort}  driver=${this.variant.bridge.driver.padEnd(13)} serial=${this.variant.bridge.serial ?? 'n/a'}`,
      `Clock   ${this.variant.clock.mode.padEnd(8)} ${this.variant.clock.host}:${this.variant.clock.port} bpm=${String(this.variant.clock.bpm).padEnd(5)} steps=${this.variant.clock.steps}`,
      `Seq     ${this.variant.sequencer.listenHost}:${this.variant.sequencer.listenPort} -> ${this.variant.sequencer.dmxHost}:${this.variant.sequencer.dmxPort} base=${this.variant.sequencer.base}`,
      '',
      'CHILD      STATUS       PID      RESTARTS  UPTIME   LAST',
      ...CHILD_NAMES.map((name) => this.childStatusRow(name)),
      '',
      `LIVE      score=${this.liveScore} target=${this.targetEnergy} ${this.liveDrivers}`,
      `SEQUENCE  active=${this.activeSequence} rating=${this.sequenceRating} energy=${this.sequenceEnergy} phrase=${this.sequencePhrase} nextChange=${this.nextChange}`,
      '',
      'RECENT',
      ...this.recentEvents.slice(-6).map((event) => `  ${event}`),
      '',
      'Commands: s refresh | h help | q quit',
    ];

    const width = Math.max(100, process.stdout.columns || 120);
    process.stdout.write(`\x1b[2J\x1b[H${rows.map((row) => row.slice(0, width)).join('\n')}`);
  }

  private childStatusRow(name: string) {
    const child = this.children.find((candidate) => candidate.name === name);
    if (!child) {
      return `${name.padEnd(10)} ${'missing'.padEnd(12)}`;
    }
    const uptime = child.startedAt && child.pid ? `${Math.floor((Date.now() - child.startedAt) / 1000)}s` : '-';
    const last = child.lastLines.at(-1) ?? '-';
    return `${child.name.padEnd(10)} ${child.status.padEnd(12)} ${String(child.pid ?? '-').padEnd(8)} ${String(child.restarts).padEnd(9)} ${uptime.padEnd(8)} ${last}`;
  }

  private resetFileWatchers() {
    for (const watcher of this.watchers) {
      this.closeWatcher(watcher);
    }
    this.watchers.splice(0, this.watchers.length);
    this.setupFileWatchers();
  }

  private closeWatcher(watcher: fs.FSWatcher) {
    try {
      watcher.close();
    } catch {
      // Watchers may already be closed during shutdown or restart.
    }
  }
}

function main() {
  const root = packageRoot();
  const args = parseArgs(process.argv);
  const config = loadConfig(root, args.configPath);
  const variant = config.variants[args.variantName];
  if (!variant) {
    throw new Error(`Unknown DMX variant "${args.variantName}". Available variants: ${Object.keys(config.variants).join(', ')}`);
  }

  validateVariant(config, args.variantName, variant);

  if (args.checkOnly) {
    console.log(`DMX config OK: ${args.configPath} variant=${args.variantName}`);
    return;
  }

  new Supervisor(root, args.configPath, config, args.variantName, variant).start();
}

main();
