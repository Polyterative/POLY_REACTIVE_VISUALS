export type EnvelopeSampleMode = 'peak' | 'latest' | 'average';
export type Mode6Mode = 'live' | 'forceBlack' | 'simpleFirstHalf';

export interface HsiStep {
  index: number;
  intensity: number;
  hue: number;
  saturation: number;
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
