import type { ChildProcessByStdio } from 'child_process';
import type { Readable } from 'stream';

export type ChildName = 'clock' | 'bridge' | 'sequencer';
export type ChildStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'restarting' | 'exited';
export type ClockMode = 'link' | 'internal';
export type ManagedProcess = ChildProcessByStdio<null, Readable, Readable>;

export interface SupervisorConfig {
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

export interface DMXVariantConfig {
  description?: string;
  clock: ClockConfig;
  bridge: BridgeRuntimeConfig;
  sequencer: SequencerConfig;
}

export interface ClockConfig {
  host: string;
  port: number;
  bpm: number;
  steps: number;
  mode: ClockMode;
}

export interface BridgeRuntimeConfig {
  oscHost: string;
  oscPort: number;
  driver: string;
  serial?: string;
  device?: string;
  config: string;
  fps: number;
  startupCueMs?: number;
}

export interface SequencerConfig {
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

export interface CliArgs {
  configPath: string;
  variantName: string;
  checkOnly: boolean;
}

export interface ManagedChild {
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

export const DEFAULT_CONFIG = 'config.dmx.json';
export const DEFAULT_VARIANT = 'live';
export const CHILD_NAMES: ChildName[] = ['clock', 'bridge', 'sequencer'];
