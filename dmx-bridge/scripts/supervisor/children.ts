import fs from 'fs';
import path from 'path';
import type {
  BridgeRuntimeConfig,
  ChildName,
  ClockConfig,
  DMXVariantConfig,
  ManagedChild,
  SequencerVariantConfig,
} from './types';

const RUN_DIR = '.run';

function pushFlag(args: string[], flag: string, value: string | number | undefined) {
  if (value !== undefined && value !== '') {
    args.push(flag, String(value));
  }
}

function buildClockArgs(clock: ClockConfig): string[] {
  const args = ['exec', 'tsx', 'scripts/link-clock-to-osc.ts', clock.host, String(clock.port), String(clock.bpm), String(clock.steps)];
  if (clock.mode === 'internal') {
    args.push('internal');
  }
  return args;
}

function buildBridgeArgs(bridge: BridgeRuntimeConfig): string[] {
  const args = [
    'exec', 'tsx', 'src/index.ts',
    '--driver', bridge.driver,
    '--config', bridge.config,
    '--fps', String(bridge.fps),
    '--osc-host', bridge.oscHost,
    '--osc-port', String(bridge.oscPort),
    '--no-ui',
  ];
  pushFlag(args, '--serial', bridge.serial);
  pushFlag(args, '--device', bridge.device);
  pushFlag(args, '--startup-cue-ms', bridge.startupCueMs);
  return args;
}

export function writeSequencerConfig(root: string, variantName: string, sequencer: SequencerVariantConfig): string {
  const runDir = path.resolve(root, RUN_DIR);
  fs.mkdirSync(runDir, { recursive: true });
  const target = path.join(runDir, `sequencer-${variantName}.json`);
  fs.writeFileSync(target, `${JSON.stringify(sequencer, null, 2)}\n`, 'utf8');
  return target;
}

function buildSequencerArgs(configJsonPath: string): string[] {
  return ['exec', 'tsx', 'scripts/clocked-hsi-sequencer.ts', '--config-json', configJsonPath];
}

export interface BuildChildrenInput {
  root: string;
  variantName: string;
  variant: DMXVariantConfig;
}

export function createManagedChildren({ root, variantName, variant }: BuildChildrenInput): ManagedChild[] {
  const configPath = writeSequencerConfig(root, variantName, variant.sequencer);
  return [
    createChild('clock', buildClockArgs(variant.clock), []),
    createChild('bridge', buildBridgeArgs(variant.bridge), []),
    createChild('sequencer', buildSequencerArgs(configPath), variant.sequencer.quietPatterns ?? []),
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
