export type EnvelopeSampleMode = 'peak' | 'latest' | 'average';
export type Mode6Mode = 'live' | 'forceBlack' | 'simpleFirstHalf';
export type SequenceEnergy = 'low' | 'medium' | 'high' | 'peak';
export type EnvelopeSource = 'kick' | 'percussion' | 'bass' | 'lead' | 'atmospheres' | 'masterLow' | 'masterMid' | 'masterHigh';
export type MasterSpectrumShape = 'balanced' | 'lowpass' | 'bandpass' | 'highpass';

export interface HsiStep {
  index: number;
  intensity: number;
  hue: number;
  saturation: number;
}

export interface SequenceHsiSettings {
  steps: HsiStep[];
  baseHues: number[];
  baseIntensityScale: number;
  liveKickAmount: number;
  livePercussionAmount: number;
}

export interface SequenceMode6Settings {
  activeStepNumbers: Set<number>;
  retriggerStepNumbers: Set<number>;
  stepEffects: Map<number, number>;
  randomStepChances: Map<number, number>;
  randomEffects: number[];
  intensity: number;
  accentAmount: number;
}

export interface SequenceDefinition {
  id: string;
  energy: SequenceEnergy;
  sequenceRating: number;
  phraseBeats: number;
  hsi: SequenceHsiSettings;
  mode6: SequenceMode6Settings;
}

export interface LiveEnergyState {
  score: number;
  targetEnergy: SequenceEnergy;
  kick: number;
  percussion: number;
  bass: number;
  lead: number;
  atmospheres: number;
  masterLow: number;
  masterMid: number;
  masterHigh: number;
  masterShape: MasterSpectrumShape;
  masterBrightness: number;
  masterDamping: number;
  masterTilt: number;
  masterFocus: number;
  pulse: number;
  density: number;
  harmonic: number;
  brightness: number;
  momentum: number;
  lfoMotion: number;
}

export interface ParameterLock {
  name: string;
  source: 'percussion';
  sourceWindow: 'loopMax' | 'step';
  step: number;
  parameter: 'hue';
  amount: number;
  memoryRate: number;
}

export interface SequencerConfig {
  listenHost: string;
  listenPort: number;
  dmxHost: string;
  dmxPort: number;
  base: number;
  stepCount: number;
  stepIntensity: number;
  minSaturation: number;
  seed: number;
  ignorePlayState: boolean;
  transitionFrames: number;
  transitionIntervalMs: number;
  startupCueMs: number;
  diagnosticMode: string;
  blackStepNumbers: Set<number>;
  sequenceEnabled: boolean;
  sequenceBankSize: number;
  sequencePhraseBeats: number[];
  sequenceEnergyChangeBeats: number;
  kickAddress: string;
  kickMemoryRate: number;
  kickSilenceMs: number;
  kickSampleMode: EnvelopeSampleMode;
  percussionAddress: string;
  percussionSilenceMs: number;
  percussionSampleMode: EnvelopeSampleMode;
  percussionAccentAmount: number;
  percussionAccentDecay: number;
  percussionStepOneHueLockAmount: number;
  bassAddress: string;
  bassSilenceMs: number;
  bassSampleMode: EnvelopeSampleMode;
  bassEnergyWeight: number;
  bassIntensityAmount: number;
  bassMode6Amount: number;
  leadAddress: string;
  leadSilenceMs: number;
  leadSampleMode: EnvelopeSampleMode;
  leadEnergyWeight: number;
  leadHueAmount: number;
  leadSaturationAmount: number;
  leadMode6Amount: number;
  atmospheresAddress: string;
  atmospheresSilenceMs: number;
  atmospheresSampleMode: EnvelopeSampleMode;
  hsiAtmospheresJitterAmount: number;
  masterLowAddress: string;
  masterMidAddress: string;
  masterHighAddress: string;
  masterEnergyWeight: number;
  parameterLockMemoryRate: number;
  intensitySourceSwitchBeats: number;
  intensitySourceBlendRate: number;
  intensityNormalize: boolean;
  lfoAddress: string;
  lfoHueAmount: number;
  lfoHueMemoryRate: number;
  lfoSilenceMs: number;
  hsiRenderFps: number;
  hsiIntensityAttackMs: number;
  hsiIntensityReleaseMs: number;
  hsiHueSlewMs: number;
  hsiSaturationSlewMs: number;
  hsiLiveAccentReleaseMs: number;
  hsiBaseIntensityScale: number;
  hsiLiveKickAmount: number;
  hsiLivePercussionAmount: number;
  hsiLiveBassAmount: number;
  hsiLiveLeadAmount: number;
  hsiTensionIntensityAmount: number;
  hsiTensionHueAmount: number;
  hsiTensionSaturationAmount: number;
  mode6Bases: number[];
  mode6ActiveStepNumbers: Set<number>;
  mode6Mode: Mode6Mode;
  mode6Intensity: number;
  mode6MemoryRate: number;
  mode6FloorIntensity: number;
  mode6AccentAmount: number;
  mode6PulseMin: number;
  mode6PulseMax: number;
  mode6RetriggerStepNumbers: Set<number>;
  mode6RetriggerMs: number;
  mode6StepEffects: Map<number, number>;
  mode6RandomStepChances: Map<number, number>;
  mode6RandomEffects: number[];
  mode6SimpleEffect: number;
  mode6SimpleIntensity: number;
}
