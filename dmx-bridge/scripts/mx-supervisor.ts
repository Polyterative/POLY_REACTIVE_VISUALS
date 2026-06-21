import { spawn, type ChildProcessByStdio } from 'child_process';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import type { Readable } from 'stream';

type ChildName = 'clock' | 'bridge' | 'sequencer';
type ChildStatus = 'stopped' | 'starting' | 'running' | 'restarting' | 'exited';
type ClockMode = 'link' | 'internal';
type ManagedProcess = ChildProcessByStdio<null, Readable, Readable>;

interface SupervisorConfig {
  version: number;
  statusIntervalSeconds?: number;
  restart?: {
    delayMs?: number;
    maxRestarts?: number;
  };
  shutdown?: {
    graceMs?: number;
  };
  safety?: {
    maxFps?: number;
    maxHsiIntensity?: number;
    maxMode6Intensity?: number;
  };
  variants: Record<string, MxVariantConfig>;
}

interface MxVariantConfig {
  description?: string;
  clock: ClockConfig;
  bridge: BridgeRuntimeConfig;
  sequencer: SequencerConfig;
}

interface ClockConfig {
  host: string;
  port: number;
  bpm: number;
  steps: number;
  mode: ClockMode;
}

interface BridgeRuntimeConfig {
  oscHost: string;
  oscPort: number;
  driver: string;
  serial?: string;
  device?: string;
  config: string;
  fps: number;
}

interface SequencerConfig {
  listenHost: string;
  listenPort: number;
  dmxHost: string;
  dmxPort: number;
  base: number;
  steps: number;
  intensity: number;
  minSaturation: number;
  seed: number;
  transitionFrames?: number;
  transitionIntervalMs?: number;
  diagnostic?: string;
  blackSteps?: number[];
  mode6Bases?: number[];
  mode6ActiveSteps?: number[];
  mode6Intensity?: number;
  kickAddress?: string;
  kickMemoryRate?: number;
  kickSilenceMs?: number;
  percussionAddress?: string;
  percussionSilenceMs?: number;
  percussionAccentAmount?: number;
  percussionAccentDecay?: number;
  percussionStepOneHueLockAmount?: number;
  parameterLockMemoryRate?: number;
  intensitySourceSwitchBeats?: number;
  intensitySourceBlendRate?: number;
  lfoAddress?: string;
  lfoHueAmount?: number;
  lfoHueMemoryRate?: number;
  lfoSilenceMs?: number;
  ignorePlay?: boolean;
  quietPatterns?: string[];
}

interface CliArgs {
  configPath: string;
  variantName: string;
  checkOnly: boolean;
}

interface ManagedChild {
  name: ChildName;
  command: string;
  args: string[];
  quietPatterns: RegExp[];
  process?: ManagedProcess;
  status: ChildStatus;
  pid?: number;
  restarts: number;
  startedAt?: number;
  exitCode?: number | null;
  exitSignal?: NodeJS.Signals | null;
  restartTimer?: NodeJS.Timeout;
  killTimer?: NodeJS.Timeout;
  lastLines: string[];
}

const DEFAULT_CONFIG = 'config.mx.json';
const DEFAULT_VARIANT = 'live';
const CHILD_NAMES: ChildName[] = ['clock', 'bridge', 'sequencer'];

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    configPath: DEFAULT_CONFIG,
    variantName: DEFAULT_VARIANT,
    checkOnly: false,
  };

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--check') {
      args.checkOnly = true;
      continue;
    }

    if (arg === '--variant') {
      args.variantName = readValue(argv, index, arg);
      index += 1;
      continue;
    }

    if (arg === '--config') {
      args.configPath = readValue(argv, index, arg);
      index += 1;
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      printUsageAndExit(0);
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return args;
}

function readValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function printUsageAndExit(code: number): never {
  console.log('Usage: tsx scripts/mx-supervisor.ts [--variant live|dry] [--config config.mx.json] [--check]');
  process.exit(code);
}

function packageRoot(): string {
  const starts = [
    process.cwd(),
    __dirname,
    path.resolve(__dirname, '..'),
    path.resolve(__dirname, '..', '..'),
  ];

  for (const start of starts) {
    let current = start;
    while (current !== path.dirname(current)) {
      const packageJsonPath = path.join(current, 'package.json');
      if (fs.existsSync(path.join(current, DEFAULT_CONFIG))) {
        return current;
      }
      if (fs.existsSync(packageJsonPath)) {
        const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as { name?: string };
        if (packageJson.name === 'poly-dmx-bridge') {
          return current;
        }
      }
      current = path.dirname(current);
    }
  }

  return process.cwd();
}

function loadConfig(root: string, configPath: string): SupervisorConfig {
  const resolvedPath = path.resolve(root, configPath);
  const parsed = JSON.parse(fs.readFileSync(resolvedPath, 'utf8')) as SupervisorConfig;
  if (!parsed || typeof parsed !== 'object' || !parsed.variants) {
    throw new Error(`Invalid MX config: ${resolvedPath}`);
  }
  return parsed;
}

function assertFiniteNumber(value: number, label: string) {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
}

function assertUnitRange(value: number, label: string) {
  assertFiniteNumber(value, label);
  if (value < 0 || value > 1) {
    throw new Error(`${label} must be between 0 and 1`);
  }
}

function assertPositiveInteger(value: number, label: string) {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
}

function validateStepList(values: number[] | undefined, maxStep: number, label: string) {
  if (!values) {
    return;
  }
  for (const value of values) {
    assertPositiveInteger(value, label);
    if (value > maxStep) {
      throw new Error(`${label} contains step ${value}, but sequencer.steps is ${maxStep}`);
    }
  }
}

function validatePositiveIntegerList(values: number[] | undefined, label: string) {
  if (!values) {
    return;
  }
  for (const value of values) {
    assertPositiveInteger(value, label);
  }
}

function validateVariant(config: SupervisorConfig, variantName: string, variant: MxVariantConfig) {
  assertPositiveInteger(variant.clock.port, 'clock.port');
  assertPositiveInteger(variant.clock.steps, 'clock.steps');
  assertFiniteNumber(variant.clock.bpm, 'clock.bpm');
  if (variant.clock.mode !== 'link' && variant.clock.mode !== 'internal') {
    throw new Error('clock.mode must be "link" or "internal"');
  }

  assertPositiveInteger(variant.bridge.oscPort, 'bridge.oscPort');
  assertPositiveInteger(variant.bridge.fps, 'bridge.fps');
  const maxFps = config.safety?.maxFps ?? 30;
  if (variant.bridge.fps > maxFps) {
    throw new Error(`bridge.fps=${variant.bridge.fps} exceeds safety.maxFps=${maxFps}`);
  }

  assertPositiveInteger(variant.sequencer.listenPort, 'sequencer.listenPort');
  assertPositiveInteger(variant.sequencer.dmxPort, 'sequencer.dmxPort');
  assertPositiveInteger(variant.sequencer.base, 'sequencer.base');
  assertPositiveInteger(variant.sequencer.steps, 'sequencer.steps');
  assertUnitRange(variant.sequencer.intensity, 'sequencer.intensity');
  assertPositiveInteger(variant.sequencer.minSaturation, 'sequencer.minSaturation');
  assertFiniteNumber(variant.sequencer.seed, 'sequencer.seed');

  const maxHsiIntensity = config.safety?.maxHsiIntensity ?? 0.1;
  assertUnitRange(maxHsiIntensity, 'safety.maxHsiIntensity');
  if (variant.sequencer.intensity > maxHsiIntensity) {
    throw new Error(`sequencer.intensity=${variant.sequencer.intensity} exceeds safety.maxHsiIntensity=${maxHsiIntensity}`);
  }

  const mode6Intensity = variant.sequencer.mode6Intensity ?? 0;
  const maxMode6Intensity = config.safety?.maxMode6Intensity ?? 0.1;
  assertUnitRange(mode6Intensity, 'sequencer.mode6Intensity');
  assertUnitRange(maxMode6Intensity, 'safety.maxMode6Intensity');
  if (mode6Intensity > maxMode6Intensity) {
    throw new Error(`sequencer.mode6Intensity=${mode6Intensity} exceeds safety.maxMode6Intensity=${maxMode6Intensity}`);
  }
  assertUnitRange(variant.sequencer.kickMemoryRate ?? 0, 'sequencer.kickMemoryRate');
  if ((variant.sequencer.kickSilenceMs ?? 0) < 0) {
    throw new Error('sequencer.kickSilenceMs must be greater than or equal to 0');
  }
  if ((variant.sequencer.percussionSilenceMs ?? 0) < 0) {
    throw new Error('sequencer.percussionSilenceMs must be greater than or equal to 0');
  }
  assertUnitRange(variant.sequencer.percussionAccentAmount ?? 0, 'sequencer.percussionAccentAmount');
  assertUnitRange(variant.sequencer.percussionAccentDecay ?? 0.55, 'sequencer.percussionAccentDecay');
  assertUnitRange(variant.sequencer.percussionStepOneHueLockAmount ?? 0, 'sequencer.percussionStepOneHueLockAmount');
  assertUnitRange(variant.sequencer.parameterLockMemoryRate ?? variant.sequencer.kickMemoryRate ?? 0, 'sequencer.parameterLockMemoryRate');
  if ((variant.sequencer.intensitySourceSwitchBeats ?? 1) <= 0) {
    throw new Error('sequencer.intensitySourceSwitchBeats must be greater than 0');
  }
  assertUnitRange(variant.sequencer.intensitySourceBlendRate ?? 0.5, 'sequencer.intensitySourceBlendRate');
  assertUnitRange(variant.sequencer.lfoHueAmount ?? 0, 'sequencer.lfoHueAmount');
  assertUnitRange(variant.sequencer.lfoHueMemoryRate ?? variant.sequencer.kickMemoryRate ?? 0, 'sequencer.lfoHueMemoryRate');
  if ((variant.sequencer.lfoSilenceMs ?? 0) < 0) {
    throw new Error('sequencer.lfoSilenceMs must be greater than or equal to 0');
  }

  if (variant.clock.port !== variant.sequencer.listenPort) {
    throw new Error(`clock.port=${variant.clock.port} must match sequencer.listenPort=${variant.sequencer.listenPort}`);
  }
  if (variant.bridge.oscPort !== variant.sequencer.dmxPort) {
    throw new Error(`bridge.oscPort=${variant.bridge.oscPort} must match sequencer.dmxPort=${variant.sequencer.dmxPort}`);
  }
  validateStepList(variant.sequencer.blackSteps, variant.sequencer.steps, 'sequencer.blackSteps');
  validateStepList(variant.sequencer.mode6ActiveSteps, variant.sequencer.steps, 'sequencer.mode6ActiveSteps');
  validatePositiveIntegerList(variant.sequencer.mode6Bases, 'sequencer.mode6Bases');

  if (variantName === 'live' && variant.bridge.driver === 'open-dmx-ftdi' && !variant.bridge.serial) {
    throw new Error('live open-dmx-ftdi bridge requires bridge.serial');
  }
}

function numberList(values: number[] | undefined): string | undefined {
  return values && values.length > 0 ? values.join(',') : undefined;
}

function pushFlag(args: string[], flag: string, value: string | number | undefined) {
  if (value !== undefined && value !== '') {
    args.push(flag, String(value));
  }
}

function buildClockArgs(clock: ClockConfig): string[] {
  const args = [
    'exec',
    'tsx',
    'watch',
    'scripts/link-clock-to-osc.ts',
    clock.host,
    String(clock.port),
    String(clock.bpm),
    String(clock.steps),
  ];
  if (clock.mode === 'internal') {
    args.push('internal');
  }
  return args;
}

function buildBridgeArgs(bridge: BridgeRuntimeConfig): string[] {
  const args = [
    'exec',
    'tsx',
    'watch',
    'src/index.ts',
    '--driver',
    bridge.driver,
    '--config',
    bridge.config,
    '--fps',
    String(bridge.fps),
    '--osc-host',
    bridge.oscHost,
    '--osc-port',
    String(bridge.oscPort),
    '--no-ui',
  ];
  pushFlag(args, '--serial', bridge.serial);
  pushFlag(args, '--device', bridge.device);
  return args;
}

function buildSequencerArgs(sequencer: SequencerConfig): string[] {
  const args = [
    'exec',
    'tsx',
    'watch',
    'scripts/clocked-hsi-sequencer.ts',
    sequencer.listenHost,
    String(sequencer.listenPort),
    sequencer.dmxHost,
    String(sequencer.dmxPort),
    String(sequencer.base),
    String(sequencer.steps),
    String(sequencer.intensity),
    String(sequencer.minSaturation),
    String(sequencer.seed),
  ];

  pushFlag(args, '--transition-frames', sequencer.transitionFrames);
  pushFlag(args, '--transition-interval-ms', sequencer.transitionIntervalMs);
  pushFlag(args, '--diagnostic', sequencer.diagnostic);
  pushFlag(args, '--black-steps', numberList(sequencer.blackSteps));
  pushFlag(args, '--mode6-bases', numberList(sequencer.mode6Bases));
  pushFlag(args, '--mode6-active-steps', numberList(sequencer.mode6ActiveSteps));
  pushFlag(args, '--mode6-intensity', sequencer.mode6Intensity);
  pushFlag(args, '--kick-address', sequencer.kickAddress);
  pushFlag(args, '--kick-memory-rate', sequencer.kickMemoryRate);
  pushFlag(args, '--kick-silence-ms', sequencer.kickSilenceMs);
  pushFlag(args, '--percussion-address', sequencer.percussionAddress);
  pushFlag(args, '--percussion-silence-ms', sequencer.percussionSilenceMs);
  pushFlag(args, '--percussion-accent-amount', sequencer.percussionAccentAmount);
  pushFlag(args, '--percussion-accent-decay', sequencer.percussionAccentDecay);
  pushFlag(args, '--percussion-step-one-hue-lock-amount', sequencer.percussionStepOneHueLockAmount);
  pushFlag(args, '--parameter-lock-memory-rate', sequencer.parameterLockMemoryRate);
  pushFlag(args, '--intensity-source-switch-beats', sequencer.intensitySourceSwitchBeats);
  pushFlag(args, '--intensity-source-blend-rate', sequencer.intensitySourceBlendRate);
  pushFlag(args, '--lfo-address', sequencer.lfoAddress);
  pushFlag(args, '--lfo-hue-amount', sequencer.lfoHueAmount);
  pushFlag(args, '--lfo-hue-memory-rate', sequencer.lfoHueMemoryRate);
  pushFlag(args, '--lfo-silence-ms', sequencer.lfoSilenceMs);
  if (sequencer.ignorePlay) {
    args.push('--ignore-play');
  }

  return args;
}

function createManagedChildren(variant: MxVariantConfig): ManagedChild[] {
  return [
    createChild('clock', buildClockArgs(variant.clock), []),
    createChild('bridge', buildBridgeArgs(variant.bridge), []),
    createChild('sequencer', buildSequencerArgs(variant.sequencer), variant.sequencer.quietPatterns ?? []),
  ];
}

function createChild(name: ChildName, args: string[], quietPatterns: string[]): ManagedChild {
  return {
    name,
    command: 'pnpm',
    args,
    quietPatterns: quietPatterns.map((pattern) => new RegExp(pattern)),
    status: 'stopped',
    restarts: 0,
    lastLines: [],
  };
}

class Supervisor {
  private readonly root: string;
  private readonly config: SupervisorConfig;
  private readonly variantName: string;
  private readonly variant: MxVariantConfig;
  private readonly children: ManagedChild[];
  private readonly restartDelayMs: number;
  private readonly maxRestarts: number;
  private readonly shutdownGraceMs: number;
  private readonly statusIntervalMs: number;
  private statusTimer?: NodeJS.Timeout;
  private stopping = false;

  constructor(root: string, config: SupervisorConfig, variantName: string, variant: MxVariantConfig) {
    this.root = root;
    this.config = config;
    this.variantName = variantName;
    this.variant = variant;
    this.children = createManagedChildren(variant);
    this.restartDelayMs = config.restart?.delayMs ?? 1500;
    this.maxRestarts = config.restart?.maxRestarts ?? 8;
    this.shutdownGraceMs = config.shutdown?.graceMs ?? 3500;
    this.statusIntervalMs = (config.statusIntervalSeconds ?? 15) * 1000;
  }

  start() {
    this.printHeader();
    for (const child of this.children) {
      this.startChild(child);
    }

    this.statusTimer = setInterval(() => this.printStatus(), this.statusIntervalMs);
    this.setupSignals();
    this.setupInput();
  }

  private printHeader() {
    console.log(`MX supervisor (${this.variantName})`);
    if (this.variant.description) {
      console.log(this.variant.description);
    }
    console.log(`Bridge OSC ${this.variant.bridge.oscHost}:${this.variant.bridge.oscPort} driver=${this.variant.bridge.driver} fps=${this.variant.bridge.fps} serial=${this.variant.bridge.serial ?? 'n/a'}`);
    console.log(`Clock ${this.variant.clock.mode} -> ${this.variant.clock.host}:${this.variant.clock.port} bpm=${this.variant.clock.bpm} steps=${this.variant.clock.steps}`);
    console.log(`Sequencer ${this.variant.sequencer.listenHost}:${this.variant.sequencer.listenPort} -> ${this.variant.sequencer.dmxHost}:${this.variant.sequencer.dmxPort} base=${this.variant.sequencer.base} hsi<=${this.config.safety?.maxHsiIntensity ?? 0.1} mode6<=${this.config.safety?.maxMode6Intensity ?? 0.1}`);
    console.log('Commands: s=status, h=help, q=quit');
  }

  private startChild(child: ManagedChild) {
    child.status = 'starting';
    child.exitCode = undefined;
    child.exitSignal = undefined;
    child.startedAt = Date.now();
    console.log(`[supervisor] starting ${child.name}: ${child.command} ${child.args.join(' ')}`);

    const childProcess = spawn(child.command, child.args, {
      cwd: this.root,
      env: process.env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.process = childProcess;
    child.pid = childProcess.pid;
    child.status = 'running';

    childProcess.stdout.on('data', (chunk: Buffer) => this.handleOutput(child, chunk, false));
    childProcess.stderr.on('data', (chunk: Buffer) => this.handleOutput(child, chunk, true));
    childProcess.on('error', (error) => {
      this.recordLine(child, `spawn error: ${error.message}`);
      console.error(`[${child.name}] spawn error: ${error.message}`);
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
      if (child.quietPatterns.some((pattern) => pattern.test(trimmedLine))) {
        continue;
      }
      const output = `[${child.name}] ${trimmedLine}`;
      if (isError) {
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

    const detail = `code=${code ?? 'null'} signal=${signal ?? 'none'}`;
    if (this.stopping) {
      child.status = 'exited';
      console.log(`[supervisor] ${child.name} stopped (${detail})`);
      return;
    }

    child.status = 'restarting';
    console.error(`[supervisor] ${child.name} exited unexpectedly (${detail})`);
    if (child.lastLines.length > 0) {
      console.error(`[supervisor] ${child.name} last logs: ${child.lastLines.join(' | ')}`);
    }

    if (child.restarts >= this.maxRestarts) {
      child.status = 'exited';
      console.error(`[supervisor] ${child.name} reached max restarts (${this.maxRestarts}); leaving it stopped`);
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
          console.log('Commands: s=status, h=help, q=quit. SIGINT/SIGTERM cleanly stop all supervised children.');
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

  private shutdown(reason: string) {
    if (this.stopping) {
      return;
    }
    this.stopping = true;
    console.log(`[supervisor] shutting down (${reason})`);
    if (this.statusTimer) {
      clearInterval(this.statusTimer);
    }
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
      return;
    }

    console.log(`[supervisor] stopping ${child.name} pid=${child.pid}`);
    this.signalChild(child, 'SIGTERM');
    child.killTimer = setTimeout(() => {
      if (child.process && child.pid) {
        console.error(`[supervisor] ${child.name} did not stop within ${this.shutdownGraceMs}ms; sending SIGKILL to pid=${child.pid}`);
        this.signalChild(child, 'SIGKILL');
      }
    }, this.shutdownGraceMs);
  }

  private signalChild(child: ManagedChild, signal: NodeJS.Signals) {
    if (!child.pid) {
      return;
    }
    try {
      if (process.platform !== 'win32') {
        process.kill(-child.pid, signal);
      } else {
        child.process?.kill(signal);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[supervisor] failed to signal ${child.name}: ${message}`);
    }
  }
}

function main() {
  const root = packageRoot();
  const args = parseArgs(process.argv);
  const config = loadConfig(root, args.configPath);
  const variant = config.variants[args.variantName];
  if (!variant) {
    throw new Error(`Unknown MX variant "${args.variantName}". Available variants: ${Object.keys(config.variants).join(', ')}`);
  }

  validateVariant(config, args.variantName, variant);

  if (args.checkOnly) {
    console.log(`MX config OK: ${args.configPath} variant=${args.variantName}`);
    return;
  }

  new Supervisor(root, config, args.variantName, variant).start();
}

main();
