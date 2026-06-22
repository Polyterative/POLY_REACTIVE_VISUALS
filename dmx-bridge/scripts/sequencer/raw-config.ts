import fs from 'fs';
import path from 'path';
import { parseByteList, parsePositiveIntegerList, parseStepNumberMap, parseStepNumberSet } from '../../src/common/cli';
import type { EnvelopeSampleMode, Mode6Mode, SequencerConfig } from './types';

export const MODE6_MODES: readonly Mode6Mode[] = ['live', 'forceBlack', 'simpleFirstHalf'];
export const ENVELOPE_SAMPLE_MODES: readonly EnvelopeSampleMode[] = ['peak', 'latest', 'average'];

export interface RawSequencerConfig {
  listenHost?: string;
  listenPort?: number;
  dmxHost?: string;
  dmxPort?: number;
  base?: number;
  stepCount?: number;
  /** @deprecated alias for `stepCount` (kept for legacy supervisor configs). */
  steps?: number;
  stepIntensity?: number;
  /** @deprecated alias for `stepIntensity`. */
  intensity?: number;
  minSaturation?: number;
  seed?: number;
  ignorePlayState?: boolean;
  /** @deprecated CLI alias for ignorePlayState. */
  ignorePlay?: boolean;
  transitionFrames?: number;
  transitionIntervalMs?: number;
  startupCueMs?: number;
  diagnosticMode?: string;
  blackSteps?: number[];
  sequenceEnabled?: boolean;
  sequenceBankSize?: number;
  sequencePhraseBeats?: number[];
  sequenceEnergyChangeBeats?: number;
  kickAddress?: string;
  kickMemoryRate?: number;
  kickSilenceMs?: number;
  kickSampleMode?: EnvelopeSampleMode;
  percussionAddress?: string;
  percussionSilenceMs?: number;
  percussionSampleMode?: EnvelopeSampleMode;
  percussionAccentAmount?: number;
  percussionAccentDecay?: number;
  percussionStepOneHueLockAmount?: number;
  bassAddress?: string;
  bassSilenceMs?: number;
  bassSampleMode?: EnvelopeSampleMode;
  bassEnergyWeight?: number;
  bassIntensityAmount?: number;
  bassMode6Amount?: number;
  leadAddress?: string;
  leadSilenceMs?: number;
  leadSampleMode?: EnvelopeSampleMode;
  leadEnergyWeight?: number;
  leadHueAmount?: number;
  leadSaturationAmount?: number;
  leadMode6Amount?: number;
  atmospheresAddress?: string;
  atmospheresSilenceMs?: number;
  atmospheresSampleMode?: EnvelopeSampleMode;
  hsiAtmospheresJitterAmount?: number;
  masterLowAddress?: string;
  masterMidAddress?: string;
  masterHighAddress?: string;
  masterEnergyWeight?: number;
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
  hsiLiveBassAmount?: number;
  hsiLiveLeadAmount?: number;
  hsiTensionIntensityAmount?: number;
  hsiTensionHueAmount?: number;
  hsiTensionSaturationAmount?: number;
  mode6Bases?: number[];
  mode6ActiveSteps?: number[];
  mode6Mode?: Mode6Mode;
  /** @deprecated set `mode6Mode: 'forceBlack'`. */
  mode6ForceBlack?: boolean;
  /** @deprecated set `mode6Mode: 'simpleFirstHalf'`. */
  mode6SimpleFirstHalf?: boolean;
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
  mode6SimpleEffect?: number;
  mode6SimpleIntensity?: number;
  quietPatterns?: string[];
}

function pick<T>(...values: Array<T | undefined>): T | undefined {
  for (const value of values) {
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

function resolveMode6Mode(raw: RawSequencerConfig): Mode6Mode {
  if (raw.mode6Mode) {
    return raw.mode6Mode;
  }
  if (raw.mode6ForceBlack) {
    return 'forceBlack';
  }
  if (raw.mode6SimpleFirstHalf) {
    return 'simpleFirstHalf';
  }
  return 'live';
}

function parseStepEffectMap(value: string | undefined) {
  return parseStepNumberMap(value, (segment) => {
    const effect = Number(segment);
    if (!Number.isInteger(effect) || effect < 0 || effect > 255) {
      throw new Error('mode6StepEffects entries must be 0-255 integers');
    }
    return effect;
  }, 'mode6StepEffects must look like 1:10,5:80');
}

function parseStepChanceMap(value: string | undefined) {
  return parseStepNumberMap(value, (segment) => {
    const chance = Number(segment);
    if (!Number.isFinite(chance) || chance < 0 || chance > 1) {
      throw new Error('mode6RandomSteps probabilities must be between 0 and 1');
    }
    return chance;
  }, 'mode6RandomSteps must look like 4:0.2,5:0.2');
}

export function applyDefaults(raw: RawSequencerConfig): SequencerConfig {
  const kickMemoryRate = raw.kickMemoryRate ?? 0;
  const mode6Intensity = raw.mode6Intensity ?? 0.10;
  const hsiIntensityReleaseMs = raw.hsiIntensityReleaseMs ?? 180;
  const percussionAccentAmount = raw.percussionAccentAmount ?? 0;
  const stepIntensity = pick(raw.stepIntensity, raw.intensity) ?? 0.03;
  const stepCount = pick(raw.stepCount, raw.steps) ?? 4;
  const ignorePlayState = pick(raw.ignorePlayState, raw.ignorePlay) ?? false;

  return {
    listenHost: raw.listenHost ?? '127.0.0.1',
    listenPort: raw.listenPort ?? 9101,
    dmxHost: raw.dmxHost ?? '127.0.0.1',
    dmxPort: raw.dmxPort ?? 9000,
    base: raw.base ?? 15,
    stepCount,
    stepIntensity,
    minSaturation: raw.minSaturation ?? 200,
    seed: raw.seed ?? 0,
    ignorePlayState,
    transitionFrames: raw.transitionFrames ?? 6,
    transitionIntervalMs: raw.transitionIntervalMs ?? 40,
    startupCueMs: raw.startupCueMs ?? 0,
    diagnosticMode: raw.diagnosticMode ?? '',
    blackStepNumbers: new Set(raw.blackSteps ?? []),
    sequenceEnabled: raw.sequenceEnabled ?? false,
    sequenceBankSize: raw.sequenceBankSize ?? 0,
    sequencePhraseBeats: raw.sequencePhraseBeats ?? [8, 16, 32],
    sequenceEnergyChangeBeats: raw.sequenceEnergyChangeBeats ?? 32,
    kickAddress: raw.kickAddress ?? '/kick',
    kickMemoryRate,
    kickSilenceMs: raw.kickSilenceMs ?? 0,
    kickSampleMode: raw.kickSampleMode ?? 'peak',
    percussionAddress: raw.percussionAddress ?? '/percussion',
    percussionSilenceMs: raw.percussionSilenceMs ?? 0,
    percussionSampleMode: raw.percussionSampleMode ?? 'peak',
    percussionAccentAmount,
    percussionAccentDecay: raw.percussionAccentDecay ?? 0.55,
    percussionStepOneHueLockAmount: raw.percussionStepOneHueLockAmount ?? 0,
    bassAddress: raw.bassAddress ?? '/source/bass',
    bassSilenceMs: raw.bassSilenceMs ?? 0,
    bassSampleMode: raw.bassSampleMode ?? 'average',
    bassEnergyWeight: raw.bassEnergyWeight ?? 0.75,
    bassIntensityAmount: raw.bassIntensityAmount ?? 0.30,
    bassMode6Amount: raw.bassMode6Amount ?? 0.60,
    leadAddress: raw.leadAddress ?? '/source/lead',
    leadSilenceMs: raw.leadSilenceMs ?? 0,
    leadSampleMode: raw.leadSampleMode ?? 'average',
    leadEnergyWeight: raw.leadEnergyWeight ?? 0.55,
    leadHueAmount: raw.leadHueAmount ?? 0.12,
    leadSaturationAmount: raw.leadSaturationAmount ?? 0.12,
    leadMode6Amount: raw.leadMode6Amount ?? 0.35,
    atmospheresAddress: raw.atmospheresAddress ?? '/source/atmospheres',
    atmospheresSilenceMs: raw.atmospheresSilenceMs ?? 0,
    atmospheresSampleMode: raw.atmospheresSampleMode ?? 'latest',
    hsiAtmospheresJitterAmount: raw.hsiAtmospheresJitterAmount ?? 0.10,
    masterLowAddress: raw.masterLowAddress ?? '/master/low',
    masterMidAddress: raw.masterMidAddress ?? '/master/mid',
    masterHighAddress: raw.masterHighAddress ?? '/master/high',
    masterEnergyWeight: raw.masterEnergyWeight ?? 0.45,
    parameterLockMemoryRate: raw.parameterLockMemoryRate ?? kickMemoryRate,
    intensitySourceSwitchBeats: raw.intensitySourceSwitchBeats ?? 8,
    intensitySourceBlendRate: raw.intensitySourceBlendRate ?? 0.5,
    intensityNormalize: raw.intensityNormalize ?? false,
    lfoAddress: raw.lfoAddress ?? '/lfo/1',
    lfoHueAmount: raw.lfoHueAmount ?? 0,
    lfoHueMemoryRate: raw.lfoHueMemoryRate ?? kickMemoryRate,
    lfoSilenceMs: raw.lfoSilenceMs ?? 0,
    hsiRenderFps: raw.hsiRenderFps ?? 0,
    hsiIntensityAttackMs: raw.hsiIntensityAttackMs ?? 35,
    hsiIntensityReleaseMs,
    hsiHueSlewMs: raw.hsiHueSlewMs ?? 180,
    hsiSaturationSlewMs: raw.hsiSaturationSlewMs ?? 120,
    hsiLiveAccentReleaseMs: raw.hsiLiveAccentReleaseMs ?? hsiIntensityReleaseMs,
    hsiBaseIntensityScale: raw.hsiBaseIntensityScale ?? 1,
    hsiLiveKickAmount: raw.hsiLiveKickAmount ?? 0,
    hsiLivePercussionAmount: raw.hsiLivePercussionAmount ?? percussionAccentAmount,
    hsiLiveBassAmount: raw.hsiLiveBassAmount ?? 0,
    hsiLiveLeadAmount: raw.hsiLiveLeadAmount ?? 0,
    hsiTensionIntensityAmount: raw.hsiTensionIntensityAmount ?? 0,
    hsiTensionHueAmount: raw.hsiTensionHueAmount ?? 0,
    hsiTensionSaturationAmount: raw.hsiTensionSaturationAmount ?? 0,
    mode6Bases: raw.mode6Bases ?? [],
    mode6ActiveStepNumbers: new Set(raw.mode6ActiveSteps ?? []),
    mode6Mode: resolveMode6Mode(raw),
    mode6Intensity,
    mode6MemoryRate: raw.mode6MemoryRate ?? kickMemoryRate,
    mode6FloorIntensity: raw.mode6FloorIntensity ?? 0.015,
    mode6AccentAmount: raw.mode6AccentAmount ?? 0.45,
    mode6PulseMin: raw.mode6PulseMin ?? 38,
    mode6PulseMax: raw.mode6PulseMax ?? 110,
    mode6RetriggerStepNumbers: new Set(raw.mode6RetriggerSteps ?? [1]),
    mode6RetriggerMs: raw.mode6RetriggerMs ?? 150,
    mode6StepEffects: parseStepEffectMap(raw.mode6StepEffects),
    mode6RandomStepChances: parseStepChanceMap(raw.mode6RandomSteps),
    mode6RandomEffects: raw.mode6RandomEffects ?? [0, 10, 20, 30, 40, 60, 70, 80],
    mode6SimpleEffect: raw.mode6SimpleEffect ?? 70,
    mode6SimpleIntensity: raw.mode6SimpleIntensity ?? mode6Intensity,
  };
}

export function loadRawSequencerConfig(filePath: string): RawSequencerConfig {
  const resolvedPath = path.resolve(filePath);
  const parsed: unknown = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid sequencer config: ${resolvedPath}`);
  }
  return parsed as RawSequencerConfig;
}

export function validateRawSequencerConfig(raw: RawSequencerConfig): void {
  if (raw.mode6Mode && !MODE6_MODES.includes(raw.mode6Mode)) {
    throw new Error(`mode6Mode must be one of: ${MODE6_MODES.join(', ')}`);
  }
  if (raw.kickSampleMode && !ENVELOPE_SAMPLE_MODES.includes(raw.kickSampleMode)) {
    throw new Error(`kickSampleMode must be one of: ${ENVELOPE_SAMPLE_MODES.join(', ')}`);
  }
  if (raw.percussionSampleMode && !ENVELOPE_SAMPLE_MODES.includes(raw.percussionSampleMode)) {
    throw new Error(`percussionSampleMode must be one of: ${ENVELOPE_SAMPLE_MODES.join(', ')}`);
  }
  if (raw.bassSampleMode && !ENVELOPE_SAMPLE_MODES.includes(raw.bassSampleMode)) {
    throw new Error(`bassSampleMode must be one of: ${ENVELOPE_SAMPLE_MODES.join(', ')}`);
  }
  if (raw.leadSampleMode && !ENVELOPE_SAMPLE_MODES.includes(raw.leadSampleMode)) {
    throw new Error(`leadSampleMode must be one of: ${ENVELOPE_SAMPLE_MODES.join(', ')}`);
  }
}

export { parseByteList, parsePositiveIntegerList, parseStepNumberSet };
