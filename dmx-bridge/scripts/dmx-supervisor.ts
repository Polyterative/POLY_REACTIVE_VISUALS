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
  private dashboardRenderTimer?: NodeJS.Timeout;
  private dashboardInitialized = false;
  private lastDashboardRows: string[] = [];
  private lastDashboardWidth = 0;
  private lastDashboardHeight = 0;
  private lastDashboardRenderMs = 0;
  private readonly dashboardMinRenderMs = 100;
  private readonly recentEvents: string[] = [];
  private activeSequence = '-';
  private sequenceEnergy = '-';
  private sequencePhrase = '-';
  private sequenceRating = '-';
  private sequenceRatingValue = 0;
  private nextChange = '-';
  private nextStepsRemaining?: number;
  private nextStepsTotal?: number;
  private nextBeats = '-';
  private liveScore = '0.00';
  private liveScoreValue = 0;
  private targetEnergy = '-';
  private liveDrivers = 'kick=0.00 percussion=0.00 lfoMotion=0.00';
  private masterShape = 'balanced';
  private masterDamping = '1.00';
  private masterFocus = '0.00';
  private liveDriverValues = {
    kick: 0,
    percussion: 0,
    bass: 0,
    lead: 0,
    atmospheres: 0,
    masterLow: 0,
    masterMid: 0,
    masterHigh: 0,
    lfoMotion: 0,
  };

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
      this.dashboardTimer = setInterval(() => this.requestDashboardRender(), 1000);
      this.requestDashboardRender(true);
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
          this.requestDashboardRender();
        }
        continue;
      }
      const output = `[${child.name}] ${trimmedLine}`;
      if (this.dashboardEnabled) {
        if (this.isDashboardEvent(child, trimmedLine, isError)) {
          this.logEvent(output, isError);
        } else {
          this.requestDashboardRender();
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
      this.requestDashboardRender(true);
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
    process.on('exit', () => {
      if (this.dashboardEnabled) {
        this.showCursor();
      }
    });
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
    if (this.dashboardRenderTimer) {
      clearTimeout(this.dashboardRenderTimer);
      this.dashboardRenderTimer = undefined;
    }
    if (this.dashboardEnabled) {
      this.showCursor();
      process.stdout.write('\n');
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
      if (this.dashboardEnabled) {
        this.renderDashboard();
        this.showCursor();
        process.stdout.write('\n');
      } else {
        this.printStatus();
      }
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
      this.requestDashboardRender();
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

    if (/^Clock transport stop/.test(line)) {
      this.nextChange = 'transport stopped';
      this.clearCountdown();
      return;
    }

    if (/^Clock transport play/.test(line)) {
      this.nextChange = 'waiting for downbeat';
      this.clearCountdown();
      return;
    }

    if (/^Clock synchronized on downbeat/.test(line)) {
      this.nextChange = 'synced';
      this.clearCountdown();
      return;
    }

    const bankMatch = /^Sequence bank enabled .* active=(\S+) sequenceEnergy=(\S+) sequenceRating=(\S+) phrase=(\S+)/.exec(line);
    if (bankMatch) {
      this.activeSequence = bankMatch[1] ?? '-';
      this.sequenceEnergy = bankMatch[2] ?? '-';
      this.sequenceRating = bankMatch[3] ?? '-';
      this.setSequenceRating(this.sequenceRating);
      this.sequencePhrase = bankMatch[4] ?? '-';
      return;
    }

    const transitionMatch = /^Sequence (\S+) -> (\S+) sequenceEnergy=(\S+) sequenceRating=(\S+) liveScore=(\S+) target=(\S+) phrase=(\S+)(?: nextSteps=(\S+) nextBeats=(\S+))?/.exec(line);
    if (transitionMatch) {
      this.activeSequence = transitionMatch[2] ?? '-';
      this.sequenceEnergy = transitionMatch[3] ?? '-';
      this.sequenceRating = transitionMatch[4] ?? '-';
      this.setSequenceRating(this.sequenceRating);
      this.liveScore = transitionMatch[5] ?? this.liveScore;
      this.setLiveScore(this.liveScore);
      this.targetEnergy = transitionMatch[6] ?? this.targetEnergy;
      this.sequencePhrase = transitionMatch[7] ?? '-';
      this.nextChange = transitionMatch[8] && transitionMatch[9]
        ? `${transitionMatch[8]} steps / ${transitionMatch[9]} beats`
        : this.nextChange;
      this.updateCountdown(transitionMatch[8], transitionMatch[9]);
      return;
    }

    if (line.startsWith('Energy ')) {
      const values = this.keyValueFields(line);
      this.liveScore = values.liveScore ?? this.liveScore;
      this.setLiveScore(this.liveScore);
      this.targetEnergy = values.target ?? this.targetEnergy;
      this.liveDrivers = [
        `kick=${values.kick ?? '0.00'}`,
        `percussion=${values.percussion ?? '0.00'}`,
        `bass=${values.bass ?? '0.00'}`,
        `lead=${values.lead ?? '0.00'}`,
        `atmos=${values.atmospheres ?? '0.00'}`,
        `low=${values.masterLow ?? '0.00'}`,
        `mid=${values.masterMid ?? '0.00'}`,
        `high=${values.masterHigh ?? '0.00'}`,
        `shape=${values.masterShape ?? 'balanced'}`,
        `damp=${values.masterDamping ?? '1.00'}`,
        `focus=${values.masterFocus ?? '0.00'}`,
        `lfo=${values.lfoMotion ?? '0.00'}`,
      ].join(' ');
      this.masterShape = values.masterShape ?? this.masterShape;
      this.masterDamping = values.masterDamping ?? this.masterDamping;
      this.masterFocus = values.masterFocus ?? this.masterFocus;
      this.liveDriverValues = {
        kick: this.toUnitNumber(values.kick),
        percussion: this.toUnitNumber(values.percussion),
        bass: this.toUnitNumber(values.bass),
        lead: this.toUnitNumber(values.lead),
        atmospheres: this.toUnitNumber(values.atmospheres),
        masterLow: this.toUnitNumber(values.masterLow),
        masterMid: this.toUnitNumber(values.masterMid),
        masterHigh: this.toUnitNumber(values.masterHigh),
        lfoMotion: this.toUnitNumber(values.lfoMotion),
      };
      this.nextChange = values.nextSteps && values.nextBeats
        ? `${values.nextSteps} steps / ${values.nextBeats} beats`
        : this.nextChange;
      this.updateCountdown(values.nextSteps, values.nextBeats);
    }
  }

  private keyValueFields(line: string) {
    const fields: Record<string, string> = {};
    for (const field of line.split(/\s+/).slice(1)) {
      const separator = field.indexOf('=');
      if (separator <= 0) {
        continue;
      }
      fields[field.slice(0, separator)] = field.slice(separator + 1);
    }
    return fields;
  }

  private setLiveScore(score: string) {
    this.liveScoreValue = this.toUnitNumber(score);
  }

  private setSequenceRating(rating: string) {
    this.sequenceRating = rating;
    this.sequenceRatingValue = this.toUnitNumber(rating);
  }

  private updateCountdown(rawSteps?: string, rawBeats?: string) {
    if (!rawSteps || !rawBeats) {
      return;
    }
    const match = /^(\d+)\/(\d+)$/.exec(rawSteps);
    if (!match) {
      return;
    }
    this.nextStepsRemaining = Number(match[1]);
    this.nextStepsTotal = Number(match[2]);
    this.nextBeats = rawBeats;
  }

  private clearCountdown() {
    this.nextStepsRemaining = undefined;
    this.nextStepsTotal = undefined;
    this.nextBeats = '-';
  }

  private isDashboardEvent(child: ManagedChild, line: string, isError: boolean) {
    return isError
      || child.name === 'sequencer' && (/^Sequence /.test(line) || /^Energy /.test(line))
      || /OSC listening|DMX universe|Open DMX|transport=|Clock transport|Clock synchronized|ERROR/.test(line);
  }

  private renderDashboard() {
    if (!this.dashboardEnabled) {
      return;
    }

    const width = Math.max(4, process.stdout.columns || 100);
    const height = Math.max(6, process.stdout.rows || 30);
    const rows = this.dashboardRows(width, height);
    this.paintDashboard(rows, width);
  }

  private childStatusRow(name: string) {
    const child = this.children.find((candidate) => candidate.name === name);
    if (!child) {
      return `${name.padEnd(9)} ${'MIS'.padEnd(4)} ${'-'.padEnd(7)} ${'-'.padStart(2)} ${'-'.padEnd(5)} missing`;
    }
    const uptime = child.startedAt && child.pid ? `${Math.floor((Date.now() - child.startedAt) / 1000)}s` : '-';
    const last = child.lastLines.at(-1) ?? '-';
    return `${child.name.padEnd(9)} ${this.statusBadge(child.status).padEnd(4)} ${String(child.pid ?? '-').padEnd(7)} ${String(child.restarts).padStart(2)} ${uptime.padEnd(5)} ${last}`;
  }

  private requestDashboardRender(force = false) {
    if (!this.dashboardEnabled) {
      return;
    }

    if (force) {
      if (this.dashboardRenderTimer) {
        clearTimeout(this.dashboardRenderTimer);
        this.dashboardRenderTimer = undefined;
      }
      this.renderDashboard();
      return;
    }

    if (this.dashboardRenderTimer) {
      return;
    }

    const elapsedMs = Date.now() - this.lastDashboardRenderMs;
    const delayMs = Math.max(0, this.dashboardMinRenderMs - elapsedMs);
    this.dashboardRenderTimer = setTimeout(() => {
      this.dashboardRenderTimer = undefined;
      this.renderDashboard();
    }, delayMs);
  }

  private dashboardRows(width: number, height: number) {
    const compact = width < 72;
    const innerWidth = Math.max(4, width - 4);
    const barWidth = Math.max(6, Math.min(compact ? 10 : 18, width - 28));
    const nextRatio = this.nextStepsRemaining !== undefined && this.nextStepsTotal
      ? this.clamp01(this.nextStepsRemaining / this.nextStepsTotal)
      : 0;
    const nextLabel = this.nextStepsRemaining !== undefined && this.nextStepsTotal
      ? `${this.nextStepsRemaining}/${this.nextStepsTotal} steps (${this.nextBeats} beats)`
      : this.nextChange;

    const header = compact
      ? [
          `DMX ${this.variantName} ${new Date().toLocaleTimeString()}`,
          `OSC ${this.variant.bridge.oscPort} ${this.variant.bridge.driver} ${this.variant.bridge.serial ?? 'n/a'}`,
          `CLK ${this.variant.clock.mode} ${this.variant.clock.bpm}bpm  SEQ base=${this.variant.sequencer.base}`,
        ]
      : [
          `DMX supervisor ${this.variantName}  ${new Date().toLocaleTimeString()}  ${this.stopping ? 'stopping' : 'running'}`,
          `Bridge ${this.variant.bridge.oscHost}:${this.variant.bridge.oscPort}  driver=${this.variant.bridge.driver}  serial=${this.variant.bridge.serial ?? 'n/a'}`,
          `Clock  ${this.variant.clock.mode} -> ${this.variant.clock.host}:${this.variant.clock.port}  bpm=${this.variant.clock.bpm} steps=${this.variant.clock.steps}`,
          `Seq    ${this.variant.sequencer.listenHost}:${this.variant.sequencer.listenPort} -> ${this.variant.sequencer.dmxHost}:${this.variant.sequencer.dmxPort}  base=${this.variant.sequencer.base}`,
        ];

    const childRows = [
      compact ? 'NAME      ST   PID      R  UP' : 'NAME      ST   PID      R  UP    LAST',
      ...CHILD_NAMES.map((name) => this.childStatusRow(name)),
    ];

    const liveRows = compact
      ? [
          `score ${this.liveScore} ${this.bar(this.liveScoreValue, barWidth)} ${this.targetEnergy}`,
          `k ${this.liveDriverValues.kick.toFixed(2)} p ${this.liveDriverValues.percussion.toFixed(2)} b ${this.liveDriverValues.bass.toFixed(2)} l ${this.liveDriverValues.lead.toFixed(2)} a ${this.liveDriverValues.atmospheres.toFixed(2)}`,
          `m ${this.liveDriverValues.masterLow.toFixed(2)}/${this.liveDriverValues.masterMid.toFixed(2)}/${this.liveDriverValues.masterHigh.toFixed(2)} ${this.masterShape} d${this.masterDamping} f${this.masterFocus}`,
        ]
      : [
          `score  ${this.liveScore.padStart(4)} ${this.bar(this.liveScoreValue, barWidth)} target=${this.targetEnergy}`,
          `kick   ${this.liveDriverValues.kick.toFixed(2)} ${this.bar(this.liveDriverValues.kick, barWidth)}  percussion ${this.liveDriverValues.percussion.toFixed(2)} ${this.bar(this.liveDriverValues.percussion, barWidth)}`,
          `bass   ${this.liveDriverValues.bass.toFixed(2)} ${this.bar(this.liveDriverValues.bass, barWidth)}  lead ${this.liveDriverValues.lead.toFixed(2)} ${this.bar(this.liveDriverValues.lead, barWidth)}  atmos ${this.liveDriverValues.atmospheres.toFixed(2)} ${this.bar(this.liveDriverValues.atmospheres, barWidth)}`,
          `master ${this.liveDriverValues.masterLow.toFixed(2)}/${this.liveDriverValues.masterMid.toFixed(2)}/${this.liveDriverValues.masterHigh.toFixed(2)} shape=${this.masterShape} damping=${this.masterDamping} focus=${this.masterFocus}`,
        ];

    const sequenceRows = compact
      ? [
          `active ${this.activeSequence} ${this.sequenceEnergy}`,
          `rating ${this.sequenceRating} ${this.bar(this.sequenceRatingValue, barWidth)}`,
          `next ${nextLabel} ${this.bar(nextRatio, barWidth)}`,
        ]
      : [
          `active ${this.activeSequence}  energy=${this.sequenceEnergy}  phrase=${this.sequencePhrase}`,
          `rating ${this.sequenceRating.padStart(4)} ${this.bar(this.sequenceRatingValue, barWidth)}`,
          `next   ${nextLabel} ${this.bar(nextRatio, barWidth)}`,
        ];

    const baseRows = [
      ...this.framedSection('DMX', header, width),
      ...this.framedSection('CHILDREN', childRows, width),
      ...this.framedSection('LIVE', liveRows, width),
      ...this.framedSection('SEQUENCE', sequenceRows, width),
    ];
    const remainingRows = Math.max(2, height - baseRows.length - 3);
    const recentRows = this.recentEvents.slice(-remainingRows).map((event) => ` ${event}`);

    return [
      ...baseRows,
      ...this.framedSection('RECENT', recentRows.length > 0 ? recentRows : ['-'], width),
      this.fit('Commands: s refresh | h help | q quit', width),
    ].slice(0, height);
  }

  private framedSection(title: string, body: string[], width: number) {
    const safeWidth = Math.max(4, width);
    const innerWidth = Math.max(0, safeWidth - 4);
    const safeTitle = ` ${title} `;
    const top = `+${safeTitle}${'-'.repeat(Math.max(0, safeWidth - safeTitle.length - 2))}+`;
    const bottom = `+${'-'.repeat(Math.max(0, safeWidth - 2))}+`;
    return [
      this.fit(top, safeWidth),
      ...body.map((line) => `| ${this.fit(line, innerWidth)} |`),
      this.fit(bottom, safeWidth),
    ];
  }

  private paintDashboard(rows: string[], width: number) {
    const normalizedRows = rows.map((row) => this.fit(row, width));
    const shouldReset = !this.dashboardInitialized || this.lastDashboardWidth !== width || this.lastDashboardHeight !== normalizedRows.length;
    const writes: string[] = [];

    if (shouldReset) {
      writes.push('\x1b[?25l\x1b[2J');
      this.dashboardInitialized = true;
    } else {
      writes.push('\x1b[?25l');
    }

    for (let index = 0; index < Math.max(normalizedRows.length, this.lastDashboardRows.length); index += 1) {
      const row = normalizedRows[index] ?? '';
      if (shouldReset || row !== (this.lastDashboardRows[index] ?? '')) {
        writes.push(`\x1b[${index + 1};1H\x1b[2K${row}`);
      }
    }

    if (writes.length > 1) {
      process.stdout.write(writes.join(''));
    }
    this.lastDashboardRows = normalizedRows;
    this.lastDashboardWidth = width;
    this.lastDashboardHeight = normalizedRows.length;
    this.lastDashboardRenderMs = Date.now();
  }

  private statusBadge(status: string) {
    switch (status) {
      case 'running':
        return 'RUN';
      case 'starting':
        return 'STA';
      case 'stopping':
        return 'STP';
      case 'restarting':
        return 'RST';
      case 'exited':
        return 'EXT';
      default:
        return '---';
    }
  }

  private bar(value: number, width: number) {
    const safeWidth = Math.max(1, width);
    const filled = Math.round(this.clamp01(value) * safeWidth);
    return `[${'█'.repeat(filled)}${'░'.repeat(safeWidth - filled)}]`;
  }

  private fit(value: string, width: number) {
    if (width <= 0) {
      return '';
    }
    if (value.length > width) {
      return width > 1 ? `${value.slice(0, width - 1)}…` : value.slice(0, width);
    }
    return value.padEnd(width);
  }

  private toUnitNumber(value?: string) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? this.clamp01(numeric) : 0;
  }

  private clamp01(value: number) {
    return Math.max(0, Math.min(1, value));
  }

  private showCursor() {
    process.stdout.write('\x1b[?25h');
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
