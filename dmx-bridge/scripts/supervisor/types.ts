import type { ChildProcessByStdio } from 'child_process';
import type { Readable } from 'stream';
import type { RawSequencerConfig } from '../sequencer/raw-config';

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
  sequencer: SequencerVariantConfig;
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

export type SequencerVariantConfig = RawSequencerConfig & {
  listenHost: string;
  listenPort: number;
  dmxHost: string;
  dmxPort: number;
};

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
