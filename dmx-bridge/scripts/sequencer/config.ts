import { FlagReader } from '../../src/common/cli';
import {
  applyDefaults,
  loadRawSequencerConfig,
  parseByteList,
  parsePositiveIntegerList,
  validateRawSequencerConfig,
  type RawSequencerConfig,
} from './raw-config';
import type { EnvelopeSampleMode, Mode6Mode, SequencerConfig } from './types';

function parseEnvelopeMode(reader: FlagReader, flag: string, fallback: EnvelopeSampleMode) {
  return reader.enum<EnvelopeSampleMode>(flag, ['peak', 'latest', 'average'], fallback);
}

function parseMode6Mode(reader: FlagReader): Mode6Mode | undefined {
  if (reader.has('--mode6-force-black')) {
    return 'forceBlack';
  }
  if (reader.has('--mode6-simple-first-half')) {
    return 'simpleFirstHalf';
  }
  const explicit = reader.string('--mode6-mode');
  if (!explicit) {
    return undefined;
  }
  return reader.enum<Mode6Mode>('--mode6-mode', ['live', 'forceBlack', 'simpleFirstHalf'], 'live');
}

function rawConfigFromCli(argv: readonly string[]): RawSequencerConfig {
  const reader = new FlagReader(argv);
  const kickMemoryRate = reader.number('--kick-memory-rate', 0);
  const percussionAccentAmount = reader.number('--percussion-accent-amount', 0);
  // NOTE: the hsi*Ms defaults below (attack/release/slew) have no confirmed
  // rationale in code/history — see "Hardcoded timing constants" in AGENTS.md.
  const hsiIntensityReleaseMs = reader.number('--hsi-intensity-release-ms', 180);
  const mode6Intensity = reader.number('--mode6-intensity', 0.10);

  return {
    listenHost: reader.positionalAt(0, '127.0.0.1'),
    listenPort: reader.positionalNumberAt(1, 9101),
    dmxHost: reader.positionalAt(2, '127.0.0.1'),
    dmxPort: reader.positionalNumberAt(3, 9000),
    base: reader.positionalNumberAt(4, 15),
    stepCount: reader.positionalNumberAt(5, 4),
    stepIntensity: reader.positionalNumberAt(6, 0.03),
    minSaturation: reader.positionalNumberAt(7, 200),
    seed: reader.positionalNumberAt(8, 0),
    ignorePlayState: reader.has('--ignore-play'),
    transitionFrames: reader.number('--transition-frames', 6),
    transitionIntervalMs: reader.number('--transition-interval-ms', 40),
    startupCueMs: reader.number('--startup-cue-ms', 0),
    diagnosticMode: reader.string('--diagnostic', ''),
    blackSteps: parsePositiveIntegerList(reader.string('--black-steps', '')),
    kickAddress: reader.string('--kick-address', '/kick'),
    kickMemoryRate,
    kickSilenceMs: reader.number('--kick-silence-ms', 0),
    kickSampleMode: parseEnvelopeMode(reader, '--kick-sample-mode', 'peak'),
    percussionAddress: reader.string('--percussion-address', '/percussion'),
    percussionSilenceMs: reader.number('--percussion-silence-ms', 0),
    percussionSampleMode: parseEnvelopeMode(reader, '--percussion-sample-mode', 'peak'),
    percussionAccentAmount,
    percussionAccentDecay: reader.number('--percussion-accent-decay', 0.55),
    percussionStepOneHueLockAmount: reader.number('--percussion-step-one-hue-lock-amount', 0),
    bassAddress: reader.string('--bass-address', '/source/bass'),
    bassSilenceMs: reader.number('--bass-silence-ms', 0),
    bassSampleMode: parseEnvelopeMode(reader, '--bass-sample-mode', 'average'),
    bassEnergyWeight: reader.number('--bass-energy-weight', 0.75),
    bassIntensityAmount: reader.number('--bass-intensity-amount', 0.30),
    bassMode6Amount: reader.number('--bass-mode6-amount', 0.60),
    leadAddress: reader.string('--lead-address', '/source/lead'),
    leadSilenceMs: reader.number('--lead-silence-ms', 0),
    leadSampleMode: parseEnvelopeMode(reader, '--lead-sample-mode', 'average'),
    leadEnergyWeight: reader.number('--lead-energy-weight', 0.55),
    leadHueAmount: reader.number('--lead-hue-amount', 0.12),
    leadSaturationAmount: reader.number('--lead-saturation-amount', 0.12),
    leadMode6Amount: reader.number('--lead-mode6-amount', 0.35),
    atmospheresAddress: reader.string('--atmospheres-address', '/source/atmospheres'),
    atmospheresSilenceMs: reader.number('--atmospheres-silence-ms', 0),
    atmospheresSampleMode: parseEnvelopeMode(reader, '--atmospheres-sample-mode', 'latest'),
    hsiAtmospheresJitterAmount: reader.number('--hsi-atmospheres-jitter-amount', 0.10),
    masterLowAddress: reader.string('--master-low-address', '/master/low'),
    masterMidAddress: reader.string('--master-mid-address', '/master/mid'),
    masterHighAddress: reader.string('--master-high-address', '/master/high'),
    masterEnergyWeight: reader.number('--master-energy-weight', 0.45),
    parameterLockMemoryRate: reader.number('--parameter-lock-memory-rate', kickMemoryRate),
    intensitySourceSwitchBeats: reader.number('--intensity-source-switch-beats', 8),
    intensitySourceBlendRate: reader.number('--intensity-source-blend-rate', 0.5),
    intensityNormalize: reader.has('--intensity-normalize'),
    lfoAddress: reader.string('--lfo-address', '/lfo/1'),
    lfoHueAmount: reader.number('--lfo-hue-amount', 0),
    lfoHueMemoryRate: reader.number('--lfo-hue-memory-rate', kickMemoryRate),
    lfoSilenceMs: reader.number('--lfo-silence-ms', 0),
    hsiRenderFps: reader.number('--hsi-render-fps', 0),
    hsiIntensityAttackMs: reader.number('--hsi-intensity-attack-ms', 35),
    hsiIntensityReleaseMs,
    hsiHueSlewMs: reader.number('--hsi-hue-slew-ms', 180),
    hsiSaturationSlewMs: reader.number('--hsi-saturation-slew-ms', 120),
    hsiLiveAccentReleaseMs: reader.number('--hsi-live-accent-release-ms', hsiIntensityReleaseMs),
    hsiBaseIntensityScale: reader.number('--hsi-base-intensity-scale', 1),
    hsiLiveKickAmount: reader.number('--hsi-live-kick-amount', 0),
    hsiLivePercussionAmount: reader.number('--hsi-live-percussion-amount', percussionAccentAmount),
    hsiLiveBassAmount: reader.number('--hsi-live-bass-amount', 0),
    hsiLiveLeadAmount: reader.number('--hsi-live-lead-amount', 0),
    hsiTensionIntensityAmount: reader.number('--hsi-tension-intensity-amount', 0),
    hsiTensionHueAmount: reader.number('--hsi-tension-hue-amount', 0),
    hsiTensionSaturationAmount: reader.number('--hsi-tension-saturation-amount', 0),
    mode6Bases: parsePositiveIntegerList(reader.string('--mode6-bases', '')),
    mode6ActiveSteps: parsePositiveIntegerList(reader.string('--mode6-active-steps', '')),
    mode6Mode: parseMode6Mode(reader),
    mode6Intensity,
    mode6MemoryRate: reader.number('--mode6-memory-rate', kickMemoryRate),
    mode6FloorIntensity: reader.number('--mode6-floor-intensity', 0.015),
    mode6AccentAmount: reader.number('--mode6-accent-amount', 0.45),
    mode6PulseMin: reader.number('--mode6-pulse-min', 38),
    mode6PulseMax: reader.number('--mode6-pulse-max', 110),
    mode6RetriggerSteps: parsePositiveIntegerList(reader.string('--mode6-retrigger-steps', '1')),
    mode6RetriggerMs: reader.number('--mode6-retrigger-ms', 150),
    mode6StepEffects: reader.string('--mode6-step-effects', ''),
    mode6RandomSteps: reader.string('--mode6-random-steps', ''),
    mode6RandomEffects: parseByteList(reader.string('--mode6-random-effects', '0,10,20,30,40,60,70,80')),
    mode6SimpleEffect: reader.number('--mode6-simple-effect', 70),
    mode6SimpleIntensity: reader.number('--mode6-simple-intensity', mode6Intensity),
  };
}

export function validateResolved(config: SequencerConfig): void {
  assertUnit(config.kickMemoryRate, 'kickMemoryRate');
  assertNonNegative(config.kickSilenceMs, 'kickSilenceMs');
  assertNonNegative(config.startupCueMs, 'startupCueMs');
  assertNonNegative(config.sequenceBankSize, 'sequenceBankSize');
  assertNonNegative(config.sequenceEnergyChangeBeats, 'sequenceEnergyChangeBeats');
  if (config.sequenceEnabled && config.sequenceBankSize < 1) {
    throw new Error('sequenceBankSize must be >= 1 when sequenceEnabled is true');
  }
  for (const phraseBeats of config.sequencePhraseBeats) {
    if (!Number.isInteger(phraseBeats) || phraseBeats < 4 || phraseBeats % 4 !== 0) {
      throw new Error('sequencePhraseBeats entries must be multiples of 4 and at least 4');
    }
  }
  assertNonNegative(config.percussionSilenceMs, 'percussionSilenceMs');
  assertUnit(config.percussionAccentAmount, 'percussionAccentAmount');
  assertUnit(config.percussionAccentDecay, 'percussionAccentDecay');
  assertUnit(config.percussionStepOneHueLockAmount, 'percussionStepOneHueLockAmount');
  assertNonNegative(config.bassSilenceMs, 'bassSilenceMs');
  assertUnit(config.bassEnergyWeight, 'bassEnergyWeight');
  assertUnit(config.bassIntensityAmount, 'bassIntensityAmount');
  assertUnit(config.bassMode6Amount, 'bassMode6Amount');
  assertNonNegative(config.leadSilenceMs, 'leadSilenceMs');
  assertUnit(config.leadEnergyWeight, 'leadEnergyWeight');
  assertUnit(config.leadHueAmount, 'leadHueAmount');
  assertUnit(config.leadSaturationAmount, 'leadSaturationAmount');
  assertUnit(config.leadMode6Amount, 'leadMode6Amount');
  assertUnit(config.masterEnergyWeight, 'masterEnergyWeight');
  assertUnit(config.parameterLockMemoryRate, 'parameterLockMemoryRate');
  if (config.intensitySourceSwitchBeats <= 0) {
    throw new Error('intensitySourceSwitchBeats must be greater than 0');
  }
  assertUnit(config.intensitySourceBlendRate, 'intensitySourceBlendRate');
  assertUnit(config.lfoHueAmount, 'lfoHueAmount');
  assertUnit(config.lfoHueMemoryRate, 'lfoHueMemoryRate');
  assertNonNegative(config.lfoSilenceMs, 'lfoSilenceMs');
  assertNonNegative(config.hsiRenderFps, 'hsiRenderFps');
  assertNonNegative(config.hsiIntensityAttackMs, 'hsiIntensityAttackMs');
  assertNonNegative(config.hsiIntensityReleaseMs, 'hsiIntensityReleaseMs');
  assertNonNegative(config.hsiHueSlewMs, 'hsiHueSlewMs');
  assertNonNegative(config.hsiSaturationSlewMs, 'hsiSaturationSlewMs');
  assertNonNegative(config.hsiLiveAccentReleaseMs, 'hsiLiveAccentReleaseMs');
  assertUnit(config.hsiBaseIntensityScale, 'hsiBaseIntensityScale');
  assertUnit(config.hsiLiveKickAmount, 'hsiLiveKickAmount');
  assertUnit(config.hsiLivePercussionAmount, 'hsiLivePercussionAmount');
  assertUnit(config.hsiLiveBassAmount, 'hsiLiveBassAmount');
  assertUnit(config.hsiLiveLeadAmount, 'hsiLiveLeadAmount');
  assertUnit(config.hsiTensionIntensityAmount, 'hsiTensionIntensityAmount');
  assertUnit(config.hsiTensionHueAmount, 'hsiTensionHueAmount');
  assertUnit(config.hsiTensionSaturationAmount, 'hsiTensionSaturationAmount');
  assertUnit(config.mode6Intensity, 'mode6Intensity');
  assertUnit(config.mode6MemoryRate, 'mode6MemoryRate');
  assertUnit(config.mode6FloorIntensity, 'mode6FloorIntensity');
  if (config.mode6FloorIntensity > config.mode6Intensity) {
    throw new Error('mode6FloorIntensity must be <= mode6Intensity');
  }
  assertUnit(config.mode6AccentAmount, 'mode6AccentAmount');
  assertByte(config.mode6PulseMin, 'mode6PulseMin');
  assertByte(config.mode6PulseMax, 'mode6PulseMax');
  if (config.mode6PulseMin > config.mode6PulseMax) {
    throw new Error('mode6PulseMin must be <= mode6PulseMax');
  }
  assertNonNegative(config.mode6RetriggerMs, 'mode6RetriggerMs');
  assertByte(config.mode6SimpleEffect, 'mode6SimpleEffect');
  assertUnit(config.mode6SimpleIntensity, 'mode6SimpleIntensity');

  for (const step of config.mode6StepEffects.keys()) {
    if (step > config.stepCount) {
      throw new Error(`mode6StepEffects has step ${step}, but stepCount is ${config.stepCount}`);
    }
  }
  for (const step of config.mode6RandomStepChances.keys()) {
    if (step > config.stepCount) {
      throw new Error(`mode6RandomSteps has step ${step}, but stepCount is ${config.stepCount}`);
    }
  }
  if (config.mode6RandomStepChances.size > 0 && config.mode6RandomEffects.length === 0) {
    throw new Error('mode6RandomEffects must include at least one effect when mode6RandomSteps is set');
  }
}

function assertUnit(value: number, name: string) {
  if (value < 0 || value > 1) {
    throw new Error(`${name} must be between 0 and 1`);
  }
}

function assertNonNegative(value: number, name: string) {
  if (value < 0) {
    throw new Error(`${name} must be >= 0`);
  }
}

function assertByte(value: number, name: string) {
  if (value < 0 || value > 255) {
    throw new Error(`${name} must be between 0 and 255`);
  }
}

export function parseSequencerConfig(argv: readonly string[] = process.argv): SequencerConfig {
  const reader = new FlagReader(argv);
  const configJsonPath = reader.string('--config-json');
  const raw = configJsonPath ? loadRawSequencerConfig(configJsonPath) : rawConfigFromCli(argv);
  validateRawSequencerConfig(raw);
  const config = applyDefaults(raw);
  validateResolved(config);
  return config;
}

export type { RawSequencerConfig };
