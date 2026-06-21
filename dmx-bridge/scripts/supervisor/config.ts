import fs from 'fs';
import path from 'path';
import { DEFAULT_CONFIG, DEFAULT_VARIANT, type CliArgs, type DMXVariantConfig, type SupervisorConfig } from './types';

export function parseArgs(argv: string[]): CliArgs {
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

export function packageRoot(): string {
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

export function loadConfig(root: string, configPath: string): SupervisorConfig {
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

export function validateVariant(config: SupervisorConfig, variantName: string, variant: DMXVariantConfig) {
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
