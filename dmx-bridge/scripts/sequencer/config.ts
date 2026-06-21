import type { EnvelopeSampleMode, SequencerConfig } from './types';

function getNumberFlag(argv: string[], name: string, defaultValue: number) {
  const index = argv.indexOf(name);
  if (index === -1) {
    return defaultValue;
  }

  const value = Number(argv[index + 1]);
  if (!Number.isFinite(value)) {
    throw new Error(`Expected numeric value after ${name}`);
  }

  return value;
}

function getStringFlag(argv: string[], name: string, defaultValue: string) {
  const index = argv.indexOf(name);
  if (index === -1) {
    return defaultValue;
  }

  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`Expected value after ${name}`);
  }

  return value;
}

function getEnvelopeSampleModeFlag(argv: string[], name: string, defaultValue: EnvelopeSampleMode): EnvelopeSampleMode {
  const value = getStringFlag(argv, name, defaultValue);
  if (value !== 'peak' && value !== 'latest' && value !== 'average') {
    throw new Error(`${name} must be "peak", "latest", or "average"`);
  }
  return value;
}

function parsePositiveIntegerList(value: string) {
  const values: number[] = [];
  if (!value) {
    return values;
  }

  for (const segment of value.split(',')) {
    const parsedValue = Number(segment.trim());
    if (!Number.isInteger(parsedValue) || parsedValue < 1) {
      throw new Error(`Expected ${value} to be a comma-separated list of positive integers`);
    }
    values.push(parsedValue);
  }

  return values;
}

function parseByteList(value: string) {
  const values: number[] = [];
  if (!value) {
    return values;
  }

  for (const segment of value.split(',')) {
    const parsedValue = Number(segment.trim());
    if (!Number.isInteger(parsedValue) || parsedValue < 0 || parsedValue > 255) {
      throw new Error(`Expected ${value} to be a comma-separated list of 0-255 integers`);
    }
    values.push(parsedValue);
  }

  return values;
}

function parseStepNumberSet(value: string) {
  return new Set(parsePositiveIntegerList(value));
}

function parseStepChanceMap(value: string) {
  const stepChances = new Map<number, number>();
  if (!value) {
    return stepChances;
  }

  for (const segment of value.split(',')) {
    const [stepSegment, chanceSegment] = segment.split(':');
    const step = Number(stepSegment?.trim());
    const chance = Number(chanceSegment?.trim());
    if (!Number.isInteger(step) || step < 1 || !Number.isFinite(chance) || chance < 0 || chance > 1) {
      throw new Error(`Expected ${value} to be a comma-separated list like 4:0.2,5:0.2`);
    }
    stepChances.set(step, chance);
  }

  return stepChances;
}

function parseStepEffectMap(value: string) {
  const stepEffects = new Map<number, number>();
  if (!value) {
    return stepEffects;
  }

  for (const segment of value.split(',')) {
    const [stepSegment, effectSegment] = segment.split(':');
    const step = Number(stepSegment?.trim());
    const effect = Number(effectSegment?.trim());
    if (!Number.isInteger(step) || step < 1 || !Number.isFinite(effect) || effect < 0 || effect > 255) {
      throw new Error(`Expected ${value} to be a comma-separated list like 1:10,5:80`);
    }
    stepEffects.set(step, Math.round(effect));
  }

  return stepEffects;
}

function assertUnit(value: number, flag: string) {
  if (value < 0 || value > 1) {
    throw new Error(`${flag} must be between 0 and 1`);
  }
}

function assertNonNegative(value: number, flag: string) {
  if (value < 0) {
    throw new Error(`${flag} must be greater than or equal to 0`);
  }
}

function validateConfig(config: SequencerConfig) {
  assertUnit(config.kickMemoryRate, '--kick-memory-rate');
  assertNonNegative(config.kickSilenceMs, '--kick-silence-ms');
  assertNonNegative(config.startupCueMs, '--startup-cue-ms');
  assertNonNegative(config.percussionSilenceMs, '--percussion-silence-ms');
  assertUnit(config.percussionAccentAmount, '--percussion-accent-amount');
  assertUnit(config.percussionAccentDecay, '--percussion-accent-decay');
  assertUnit(config.percussionStepOneHueLockAmount, '--percussion-step-one-hue-lock-amount');
  assertUnit(config.parameterLockMemoryRate, '--parameter-lock-memory-rate');
  if (config.intensitySourceSwitchBeats <= 0) {
    throw new Error('--intensity-source-switch-beats must be greater than 0');
  }
  assertUnit(config.intensitySourceBlendRate, '--intensity-source-blend-rate');
  assertUnit(config.lfoHueAmount, '--lfo-hue-amount');
  assertUnit(config.lfoHueMemoryRate, '--lfo-hue-memory-rate');
  assertNonNegative(config.lfoSilenceMs, '--lfo-silence-ms');
  assertNonNegative(config.hsiRenderFps, '--hsi-render-fps');
  assertNonNegative(config.hsiIntensityAttackMs, '--hsi-intensity-attack-ms');
  assertNonNegative(config.hsiIntensityReleaseMs, '--hsi-intensity-release-ms');
  assertNonNegative(config.hsiHueSlewMs, '--hsi-hue-slew-ms');
  assertNonNegative(config.hsiSaturationSlewMs, '--hsi-saturation-slew-ms');
  assertNonNegative(config.hsiLiveAccentReleaseMs, '--hsi-live-accent-release-ms');
  assertUnit(config.hsiBaseIntensityScale, '--hsi-base-intensity-scale');
  assertUnit(config.hsiLiveKickAmount, '--hsi-live-kick-amount');
  assertUnit(config.hsiLivePercussionAmount, '--hsi-live-percussion-amount');
  assertUnit(config.mode6Intensity, '--mode6-intensity');
  assertUnit(config.mode6MemoryRate, '--mode6-memory-rate');
  assertUnit(config.mode6FloorIntensity, '--mode6-floor-intensity');
  if (config.mode6FloorIntensity > config.mode6Intensity) {
    throw new Error('--mode6-floor-intensity must be less than or equal to --mode6-intensity');
  }
  assertUnit(config.mode6AccentAmount, '--mode6-accent-amount');
  if (config.mode6PulseMin < 0 || config.mode6PulseMin > 255) {
    throw new Error('--mode6-pulse-min must be between 0 and 255');
  }
  if (config.mode6PulseMax < 0 || config.mode6PulseMax > 255) {
    throw new Error('--mode6-pulse-max must be between 0 and 255');
  }
  if (config.mode6PulseMin > config.mode6PulseMax) {
    throw new Error('--mode6-pulse-min must be less than or equal to --mode6-pulse-max');
  }
  assertNonNegative(config.mode6RetriggerMs, '--mode6-retrigger-ms');
  if (config.mode6SimpleEffect < 0 || config.mode6SimpleEffect > 255) {
    throw new Error('--mode6-simple-effect must be between 0 and 255');
  }
  assertUnit(config.mode6SimpleIntensity, '--mode6-simple-intensity');

  for (const step of config.mode6StepEffects.keys()) {
    if (step > config.stepCount) {
      throw new Error(`--mode6-step-effects contains step ${step}, but step count is ${config.stepCount}`);
    }
  }
  for (const step of config.mode6RandomStepChances.keys()) {
    if (step > config.stepCount) {
      throw new Error(`--mode6-random-steps contains step ${step}, but step count is ${config.stepCount}`);
    }
  }
  if (config.mode6RandomStepChances.size > 0 && config.mode6RandomEffects.length === 0) {
    throw new Error('--mode6-random-effects must include at least one effect when --mode6-random-steps is set');
  }
}

export function parseSequencerConfig(argv = process.argv): SequencerConfig {
  const mode6Intensity = getNumberFlag(argv, '--mode6-intensity', 0.10);
  const kickMemoryRate = getNumberFlag(argv, '--kick-memory-rate', 0);
  const percussionAccentAmount = getNumberFlag(argv, '--percussion-accent-amount', 0);
  const hsiIntensityReleaseMs = getNumberFlag(argv, '--hsi-intensity-release-ms', 180);
  const config: SequencerConfig = {
    listenHost: argv[2] || '127.0.0.1',
    listenPort: Number(argv[3] || 9101),
    dmxHost: argv[4] || '127.0.0.1',
    dmxPort: Number(argv[5] || 9000),
    base: Number(argv[6] || 15),
    stepCount: Number(argv[7] || 4),
    stepIntensity: Number(argv[8] || 0.03),
    minSaturation: Number(argv[9] || 200),
    seed: Number(argv[10] || 0),
    ignorePlayState: argv.includes('--ignore-play'),
    transitionFrames: getNumberFlag(argv, '--transition-frames', 6),
    transitionIntervalMs: getNumberFlag(argv, '--transition-interval-ms', 40),
    startupCueMs: getNumberFlag(argv, '--startup-cue-ms', 0),
    diagnosticMode: getStringFlag(argv, '--diagnostic', ''),
    blackStepNumbers: parseStepNumberSet(getStringFlag(argv, '--black-steps', '')),
    kickAddress: getStringFlag(argv, '--kick-address', '/kick'),
    kickMemoryRate,
    kickSilenceMs: getNumberFlag(argv, '--kick-silence-ms', 0),
    kickSampleMode: getEnvelopeSampleModeFlag(argv, '--kick-sample-mode', 'peak'),
    percussionAddress: getStringFlag(argv, '--percussion-address', '/percussion'),
    percussionSilenceMs: getNumberFlag(argv, '--percussion-silence-ms', 0),
    percussionSampleMode: getEnvelopeSampleModeFlag(argv, '--percussion-sample-mode', 'peak'),
    percussionAccentAmount,
    percussionAccentDecay: getNumberFlag(argv, '--percussion-accent-decay', 0.55),
    percussionStepOneHueLockAmount: getNumberFlag(argv, '--percussion-step-one-hue-lock-amount', 0),
    parameterLockMemoryRate: getNumberFlag(argv, '--parameter-lock-memory-rate', kickMemoryRate),
    intensitySourceSwitchBeats: getNumberFlag(argv, '--intensity-source-switch-beats', 8),
    intensitySourceBlendRate: getNumberFlag(argv, '--intensity-source-blend-rate', 0.5),
    intensityNormalize: argv.includes('--intensity-normalize'),
    lfoAddress: getStringFlag(argv, '--lfo-address', '/lfo/1'),
    lfoHueAmount: getNumberFlag(argv, '--lfo-hue-amount', 0),
    lfoHueMemoryRate: getNumberFlag(argv, '--lfo-hue-memory-rate', kickMemoryRate),
    lfoSilenceMs: getNumberFlag(argv, '--lfo-silence-ms', 0),
    hsiRenderFps: getNumberFlag(argv, '--hsi-render-fps', 0),
    hsiIntensityAttackMs: getNumberFlag(argv, '--hsi-intensity-attack-ms', 35),
    hsiIntensityReleaseMs,
    hsiHueSlewMs: getNumberFlag(argv, '--hsi-hue-slew-ms', 180),
    hsiSaturationSlewMs: getNumberFlag(argv, '--hsi-saturation-slew-ms', 120),
    hsiLiveAccentReleaseMs: getNumberFlag(argv, '--hsi-live-accent-release-ms', hsiIntensityReleaseMs),
    hsiBaseIntensityScale: getNumberFlag(argv, '--hsi-base-intensity-scale', 1),
    hsiLiveKickAmount: getNumberFlag(argv, '--hsi-live-kick-amount', 0),
    hsiLivePercussionAmount: getNumberFlag(argv, '--hsi-live-percussion-amount', percussionAccentAmount),
    mode6Bases: parsePositiveIntegerList(getStringFlag(argv, '--mode6-bases', '')),
    mode6ActiveStepNumbers: parseStepNumberSet(getStringFlag(argv, '--mode6-active-steps', '')),
    mode6Intensity,
    mode6MemoryRate: getNumberFlag(argv, '--mode6-memory-rate', kickMemoryRate),
    mode6FloorIntensity: getNumberFlag(argv, '--mode6-floor-intensity', 0.015),
    mode6AccentAmount: getNumberFlag(argv, '--mode6-accent-amount', 0.45),
    mode6PulseMin: getNumberFlag(argv, '--mode6-pulse-min', 38),
    mode6PulseMax: getNumberFlag(argv, '--mode6-pulse-max', 110),
    mode6RetriggerStepNumbers: parseStepNumberSet(getStringFlag(argv, '--mode6-retrigger-steps', '1')),
    mode6RetriggerMs: getNumberFlag(argv, '--mode6-retrigger-ms', 150),
    mode6StepEffects: parseStepEffectMap(getStringFlag(argv, '--mode6-step-effects', '')),
    mode6RandomStepChances: parseStepChanceMap(getStringFlag(argv, '--mode6-random-steps', '')),
    mode6RandomEffects: parseByteList(getStringFlag(argv, '--mode6-random-effects', '0,10,20,30,40,60,70,80')),
    mode6SimpleFirstHalf: argv.includes('--mode6-simple-first-half'),
    mode6ForceBlack: argv.includes('--mode6-force-black'),
    mode6SimpleEffect: getNumberFlag(argv, '--mode6-simple-effect', 70),
    mode6SimpleIntensity: getNumberFlag(argv, '--mode6-simple-intensity', mode6Intensity),
  };

  validateConfig(config);
  return config;
}
