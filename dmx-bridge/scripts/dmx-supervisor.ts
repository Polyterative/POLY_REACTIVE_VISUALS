import { spawn, type ChildProcessByStdio } from 'child_process';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import type { Readable } from 'stream';

type ChildName = 'clock' | 'bridge' | 'sequencer';
type ChildStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'restarting' | 'exited';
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
  watch?: {
    enabled?: boolean;
    debounceMs?: number;
    paths?: string[];
  };
  safety?: {
    maxFps?: number;
    maxHsiIntensity?: number;
    maxMode6Intensity?: number;
  };
  variants: Record<string, DMXVariantConfig>;
}

interface DMXVariantConfig {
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
  startupCueMs?: number;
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
  startupCueMs?: number;
  diagnostic?: string;
  blackSteps?: number[];
  mode6Bases?: number[];
  mode6ActiveSteps?: number[];
  mode6Intensity?: number;
  mode6MemoryRate?: number;
  mode6FloorIntensity?: number;
  mode6AccentAmount?: number;
  mode6PulseMin?: number;
  mode6PulseMax?: number;
  mode6RetriggerSteps?: number[];
  mode6RetriggerMs?: number;
  mode6StepEffects?: string;
  mode6RandomSteps?: string;
  mode6RandomEffects?: number[];
  mode6SimpleFirstHalf?: boolean;
  mode6ForceBlack?: boolean;
  mode6SimpleEffect?: number;
  mode6SimpleIntensity?: number;
  kickAddress?: string;
  kickMemoryRate?: number;
  kickSilenceMs?: number;
  kickSampleMode?: string;
  percussionAddress?: string;
  percussionSilenceMs?: number;
  percussionSampleMode?: string;
  percussionAccentAmount?: number;
  percussionAccentDecay?: number;
  percussionStepOneHueLockAmount?: number;
  parameterLockMemoryRate?: number;
  intensitySourceSwitchBeats?: number;
  intensitySourceBlendRate?: number;
  intensityNormalize?: boolean;
  lfoAddress?: string;
  lfoHueAmount?: number;
  lfoHueMemoryRate?: number;
  lfoSilenceMs?: number;
  hsiRenderFps?: number;
  hsiIntensityAttackMs?: number;
  hsiIntensityReleaseMs?: number;
  hsiHueSlewMs?: number;
  hsiSaturationSlewMs?: number;
  hsiLiveAccentReleaseMs?: number;
  hsiBaseIntensityScale?: number;
  hsiLiveKickAmount?: number;
  hsiLivePercussionAmount?: number;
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
  stopResolvers?: Array<() => void>;
  lastLines: string[];
}

const DEFAULT_CONFIG = 'config.dmx.json';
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
  console.log('Usage: tsx scripts/dmx-supervisor.ts [--variant live|dry] [--config config.dmx.json] [--check]');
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
    throw new Error(`Invalid DMX config: ${resolvedPath}`);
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

function validateByteValue(value: number | undefined, label: string) {
  if (value === undefined) {
    return;
  }
  if (!Number.isFinite(value) || value < 0 || value > 255) {
    throw new Error(`${label} must be between 0 and 255`);
  }
}

function validateStepEffectMap(value: string | undefined, maxStep: number, label: string) {
  if (!value) {
    return;
  }

  for (const segment of value.split(',')) {
    const [stepSegment, effectSegment] = segment.split(':');
    const step = Number(stepSegment?.trim());
    const effect = Number(effectSegment?.trim());
    if (!Number.isInteger(step) || step < 1 || step > maxStep || !Number.isFinite(effect) || effect < 0 || effect > 255) {
      throw new Error(`${label} must be a comma-separated list like 1:10,5:80 with valid steps and 0-255 effects`);
    }
  }
}

function validateStepChanceMap(value: string | undefined, maxStep: number, label: string) {
  if (!value) {
    return;
  }

  for (const segment of value.split(',')) {
    const [stepSegment, chanceSegment] = segment.split(':');
    const step = Number(stepSegment?.trim());
    const chance = Number(chanceSegment?.trim());
    if (!Number.isInteger(step) || step < 1 || step > maxStep || !Number.isFinite(chance) || chance < 0 || chance > 1) {
      throw new Error(`${label} must be a comma-separated list like 4:0.2,5:0.2 with valid steps and 0-1 probabilities`);
    }
  }
}

function validateEnvelopeSampleMode(value: string | undefined, label: string) {
  if (value === undefined) {
    return;
  }
  if (value !== 'peak' && value !== 'latest' && value !== 'average') {
    throw new Error(`${label} must be "peak", "latest", or "average"`);
  }
}

function validateVariant(config: SupervisorConfig, variantName: string, variant: DMXVariantConfig) {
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
  assertUnitRange(variant.sequencer.mode6MemoryRate ?? variant.sequencer.kickMemoryRate ?? 0, 'sequencer.mode6MemoryRate');
  assertUnitRange(variant.sequencer.mode6FloorIntensity ?? 0, 'sequencer.mode6FloorIntensity');
  assertUnitRange(variant.sequencer.mode6AccentAmount ?? 0, 'sequencer.mode6AccentAmount');
  assertUnitRange(variant.sequencer.mode6SimpleIntensity ?? mode6Intensity, 'sequencer.mode6SimpleIntensity');
  if (mode6Intensity > maxMode6Intensity) {
    throw new Error(`sequencer.mode6Intensity=${mode6Intensity} exceeds safety.maxMode6Intensity=${maxMode6Intensity}`);
  }
  if ((variant.sequencer.mode6SimpleIntensity ?? 0) > maxMode6Intensity) {
    throw new Error(`sequencer.mode6SimpleIntensity=${variant.sequencer.mode6SimpleIntensity} exceeds safety.maxMode6Intensity=${maxMode6Intensity}`);
  }
  if ((variant.sequencer.mode6FloorIntensity ?? 0) > mode6Intensity) {
    throw new Error(`sequencer.mode6FloorIntensity=${variant.sequencer.mode6FloorIntensity} exceeds sequencer.mode6Intensity=${mode6Intensity}`);
  }
  assertUnitRange(variant.sequencer.kickMemoryRate ?? 0, 'sequencer.kickMemoryRate');
  if ((variant.sequencer.kickSilenceMs ?? 0) < 0) {
    throw new Error('sequencer.kickSilenceMs must be greater than or equal to 0');
  }
  validateEnvelopeSampleMode(variant.sequencer.kickSampleMode, 'sequencer.kickSampleMode');
  if ((variant.sequencer.percussionSilenceMs ?? 0) < 0) {
    throw new Error('sequencer.percussionSilenceMs must be greater than or equal to 0');
  }
  validateEnvelopeSampleMode(variant.sequencer.percussionSampleMode, 'sequencer.percussionSampleMode');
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
  const hsiRenderFps = variant.sequencer.hsiRenderFps ?? 0;
  if (hsiRenderFps < 0 || !Number.isFinite(hsiRenderFps)) {
    throw new Error('sequencer.hsiRenderFps must be greater than or equal to 0');
  }
  if (hsiRenderFps > maxFps) {
    throw new Error(`sequencer.hsiRenderFps=${hsiRenderFps} exceeds safety.maxFps=${maxFps}`);
  }
  if ((variant.sequencer.hsiIntensityAttackMs ?? 0) < 0) {
    throw new Error('sequencer.hsiIntensityAttackMs must be greater than or equal to 0');
  }
  if ((variant.sequencer.hsiIntensityReleaseMs ?? 0) < 0) {
    throw new Error('sequencer.hsiIntensityReleaseMs must be greater than or equal to 0');
  }
  if ((variant.sequencer.hsiHueSlewMs ?? 0) < 0) {
    throw new Error('sequencer.hsiHueSlewMs must be greater than or equal to 0');
  }
  if ((variant.sequencer.hsiSaturationSlewMs ?? 0) < 0) {
    throw new Error('sequencer.hsiSaturationSlewMs must be greater than or equal to 0');
  }
  if ((variant.sequencer.hsiLiveAccentReleaseMs ?? 0) < 0) {
    throw new Error('sequencer.hsiLiveAccentReleaseMs must be greater than or equal to 0');
  }
  assertUnitRange(variant.sequencer.hsiBaseIntensityScale ?? 1, 'sequencer.hsiBaseIntensityScale');
  assertUnitRange(variant.sequencer.hsiLiveKickAmount ?? 0, 'sequencer.hsiLiveKickAmount');
  assertUnitRange(variant.sequencer.hsiLivePercussionAmount ?? variant.sequencer.percussionAccentAmount ?? 0, 'sequencer.hsiLivePercussionAmount');

  if (variant.clock.port !== variant.sequencer.listenPort) {
    throw new Error(`clock.port=${variant.clock.port} must match sequencer.listenPort=${variant.sequencer.listenPort}`);
  }
  if (variant.bridge.oscPort !== variant.sequencer.dmxPort) {
    throw new Error(`bridge.oscPort=${variant.bridge.oscPort} must match sequencer.dmxPort=${variant.sequencer.dmxPort}`);
  }
  validateStepList(variant.sequencer.blackSteps, variant.sequencer.steps, 'sequencer.blackSteps');
  validateStepList(variant.sequencer.mode6ActiveSteps, variant.sequencer.steps, 'sequencer.mode6ActiveSteps');
  validateStepList(variant.sequencer.mode6RetriggerSteps, variant.sequencer.steps, 'sequencer.mode6RetriggerSteps');
  validatePositiveIntegerList(variant.sequencer.mode6Bases, 'sequencer.mode6Bases');
  validateByteValue(variant.sequencer.mode6PulseMin, 'sequencer.mode6PulseMin');
  validateByteValue(variant.sequencer.mode6PulseMax, 'sequencer.mode6PulseMax');
  validateByteValue(variant.sequencer.mode6SimpleEffect, 'sequencer.mode6SimpleEffect');
  if ((variant.sequencer.mode6PulseMin ?? 0) > (variant.sequencer.mode6PulseMax ?? 255)) {
    throw new Error(`sequencer.mode6PulseMin=${variant.sequencer.mode6PulseMin} exceeds sequencer.mode6PulseMax=${variant.sequencer.mode6PulseMax}`);
  }
  if ((variant.sequencer.mode6RetriggerMs ?? 0) < 0) {
    throw new Error('sequencer.mode6RetriggerMs must be greater than or equal to 0');
  }
  validateStepChanceMap(variant.sequencer.mode6RandomSteps, variant.sequencer.steps, 'sequencer.mode6RandomSteps');
  for (const effect of variant.sequencer.mode6RandomEffects ?? []) {
    validateByteValue(effect, 'sequencer.mode6RandomEffects');
  }
  if ((variant.bridge.startupCueMs ?? 0) < 0) {
    throw new Error('bridge.startupCueMs must be greater than or equal to 0');
  }
  if ((variant.sequencer.startupCueMs ?? 0) < 0) {
    throw new Error('sequencer.startupCueMs must be greater than or equal to 0');
  }
  validateStepEffectMap(variant.sequencer.mode6StepEffects, variant.sequencer.steps, 'sequencer.mode6StepEffects');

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
  pushFlag(args, '--startup-cue-ms', bridge.startupCueMs);
  return args;
}

function buildSequencerArgs(sequencer: SequencerConfig): string[] {
  const args = [
    'exec',
    'tsx',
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
  pushFlag(args, '--startup-cue-ms', sequencer.startupCueMs);
  pushFlag(args, '--diagnostic', sequencer.diagnostic);
  pushFlag(args, '--black-steps', numberList(sequencer.blackSteps));
  pushFlag(args, '--mode6-bases', numberList(sequencer.mode6Bases));
  pushFlag(args, '--mode6-active-steps', numberList(sequencer.mode6ActiveSteps));
  pushFlag(args, '--mode6-intensity', sequencer.mode6Intensity);
  pushFlag(args, '--mode6-memory-rate', sequencer.mode6MemoryRate);
  pushFlag(args, '--mode6-floor-intensity', sequencer.mode6FloorIntensity);
  pushFlag(args, '--mode6-accent-amount', sequencer.mode6AccentAmount);
  pushFlag(args, '--mode6-pulse-min', sequencer.mode6PulseMin);
  pushFlag(args, '--mode6-pulse-max', sequencer.mode6PulseMax);
  pushFlag(args, '--mode6-retrigger-steps', numberList(sequencer.mode6RetriggerSteps));
  pushFlag(args, '--mode6-retrigger-ms', sequencer.mode6RetriggerMs);
  pushFlag(args, '--mode6-step-effects', sequencer.mode6StepEffects);
  pushFlag(args, '--mode6-random-steps', sequencer.mode6RandomSteps);
  pushFlag(args, '--mode6-random-effects', numberList(sequencer.mode6RandomEffects));
  if (sequencer.mode6SimpleFirstHalf) {
    args.push('--mode6-simple-first-half');
  }
  if (sequencer.mode6ForceBlack) {
    args.push('--mode6-force-black');
  }
  pushFlag(args, '--mode6-simple-effect', sequencer.mode6SimpleEffect);
  pushFlag(args, '--mode6-simple-intensity', sequencer.mode6SimpleIntensity);
  pushFlag(args, '--kick-address', sequencer.kickAddress);
  pushFlag(args, '--kick-memory-rate', sequencer.kickMemoryRate);
  pushFlag(args, '--kick-silence-ms', sequencer.kickSilenceMs);
  pushFlag(args, '--kick-sample-mode', sequencer.kickSampleMode);
  pushFlag(args, '--percussion-address', sequencer.percussionAddress);
  pushFlag(args, '--percussion-silence-ms', sequencer.percussionSilenceMs);
  pushFlag(args, '--percussion-sample-mode', sequencer.percussionSampleMode);
  pushFlag(args, '--percussion-accent-amount', sequencer.percussionAccentAmount);
  pushFlag(args, '--percussion-accent-decay', sequencer.percussionAccentDecay);
  pushFlag(args, '--percussion-step-one-hue-lock-amount', sequencer.percussionStepOneHueLockAmount);
  pushFlag(args, '--parameter-lock-memory-rate', sequencer.parameterLockMemoryRate);
  pushFlag(args, '--intensity-source-switch-beats', sequencer.intensitySourceSwitchBeats);
  pushFlag(args, '--intensity-source-blend-rate', sequencer.intensitySourceBlendRate);
  if (sequencer.intensityNormalize) {
    args.push('--intensity-normalize');
  }
  pushFlag(args, '--lfo-address', sequencer.lfoAddress);
  pushFlag(args, '--lfo-hue-amount', sequencer.lfoHueAmount);
  pushFlag(args, '--lfo-hue-memory-rate', sequencer.lfoHueMemoryRate);
  pushFlag(args, '--lfo-silence-ms', sequencer.lfoSilenceMs);
  pushFlag(args, '--hsi-render-fps', sequencer.hsiRenderFps);
  pushFlag(args, '--hsi-intensity-attack-ms', sequencer.hsiIntensityAttackMs);
  pushFlag(args, '--hsi-intensity-release-ms', sequencer.hsiIntensityReleaseMs);
  pushFlag(args, '--hsi-hue-slew-ms', sequencer.hsiHueSlewMs);
  pushFlag(args, '--hsi-saturation-slew-ms', sequencer.hsiSaturationSlewMs);
  pushFlag(args, '--hsi-live-accent-release-ms', sequencer.hsiLiveAccentReleaseMs);
  pushFlag(args, '--hsi-base-intensity-scale', sequencer.hsiBaseIntensityScale);
  pushFlag(args, '--hsi-live-kick-amount', sequencer.hsiLiveKickAmount);
  pushFlag(args, '--hsi-live-percussion-amount', sequencer.hsiLivePercussionAmount);
  if (sequencer.ignorePlay) {
    args.push('--ignore-play');
  }

  return args;
}

function createManagedChildren(variant: DMXVariantConfig): ManagedChild[] {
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

  constructor(root: string, configPath: string, config: SupervisorConfig, variantName: string, variant: DMXVariantConfig) {
    this.root = root;
    this.configPath = configPath;
    this.config = config;
    this.variantName = variantName;
    this.variant = variant;
    this.children = createManagedChildren(variant);
    this.restartDelayMs = config.restart?.delayMs ?? 1500;
    this.maxRestarts = config.restart?.maxRestarts ?? 8;
    this.shutdownGraceMs = config.shutdown?.graceMs ?? 3500;
    this.statusIntervalMs = Math.max(0, config.statusIntervalSeconds ?? 15) * 1000;
    this.watchDebounceMs = config.watch?.debounceMs ?? 500;
  }

  start() {
    this.printHeader();
    for (const child of this.children) {
      this.startChild(child);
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
      children: createManagedChildren(variant),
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
    console.log(`DMX supervisor (${this.variantName})`);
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
    console.log(`[supervisor] ${child.name} running pid=${child.pid ?? 'unknown'}`);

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
    if (child.stopResolvers) {
      for (const resolve of child.stopResolvers) {
        resolve();
      }
      child.stopResolvers = undefined;
    }

    const detail = `code=${code ?? 'null'} signal=${signal ?? 'none'}`;
    if (this.stopping || this.restartingAll) {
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
          console.log('Commands: s=status, h=help, q=quit. File changes trigger a debounced full-stack restart; SIGINT/SIGTERM cleanly stop all supervised children.');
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
      console.log('[supervisor] file watching disabled by config');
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
          console.error(`[supervisor] file watcher error for ${path.relative(this.root, watchedPath)}: ${error.message}`);
        });
        this.watchers.push(watcher);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[supervisor] failed to watch ${path.relative(this.root, watchedPath)}: ${message}`);
      }
    }

    console.log(`[supervisor] watching ${this.watchers.length} source/config paths for full-stack restarts`);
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
      console.log(`[supervisor] file change detected (${reason}); restarting full DMX stack after ${this.watchDebounceMs}ms debounce`);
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
      console.log(`[supervisor] restart already in progress; queued another restart (${reason})`);
      return;
    }

    let runtime: ReturnType<Supervisor['loadRuntimeConfig']>;
    try {
      runtime = this.loadRuntimeConfig();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[supervisor] config validation failed after file change; keeping current stack running: ${message}`);
      return;
    }

    this.restartingAll = true;
    console.log(`[supervisor] restarting full DMX stack (${reason})`);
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
    console.log(`[supervisor] full DMX stack running: ${this.children.map((child) => `${child.name} pid=${child.pid ?? 'unknown'}`).join(', ')}`);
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
    console.log(`[supervisor] shutting down (${reason})`);
    if (this.statusTimer) {
      clearInterval(this.statusTimer);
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

    console.log(`[supervisor] stopping ${child.name} pid=${child.pid}`);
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
        console.error(`[supervisor] ${child.name} did not stop within ${this.shutdownGraceMs}ms; sending SIGKILL to pid=${child.pid}`);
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
      console.error(`[supervisor] failed to signal ${child.name}: ${message}`);
      return false;
    }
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
