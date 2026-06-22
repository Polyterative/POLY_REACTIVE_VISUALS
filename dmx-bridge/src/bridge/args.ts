import fs from 'fs';
import path from 'path';
import { FlagReader } from '../common/cli';
import type { BridgeConfig } from './types';

export interface BridgeArgs {
  configPath: string;
  ui: boolean | undefined;
  driver?: string;
  device?: string;
  serial?: string;
  fps?: number;
  channels?: number;
  oscHost?: string;
  oscPort?: number;
  startupCueMs?: number;
}

const PACKAGE_ROOT = path.resolve(__dirname, '..', '..');
export const DEFAULT_CONFIG_PATH = path.join(PACKAGE_ROOT, 'config.example.json');

export function parseBridgeArgs(argv: readonly string[] = process.argv): BridgeArgs {
  const reader = new FlagReader(argv);
  const ui = reader.has('--ui') ? true : reader.has('--no-ui') ? false : undefined;
  return {
    configPath: reader.string('--config', DEFAULT_CONFIG_PATH)!,
    ui,
    driver: reader.string('--driver'),
    device: reader.string('--device'),
    serial: reader.string('--serial'),
    fps: reader.string('--fps') !== undefined ? reader.number('--fps', 30) : undefined,
    channels: reader.string('--channels') !== undefined ? reader.number('--channels', 512) : undefined,
    oscHost: reader.string('--osc-host'),
    oscPort: reader.string('--osc-port') !== undefined ? reader.number('--osc-port', 9000) : undefined,
    startupCueMs: reader.string('--startup-cue-ms') !== undefined ? reader.number('--startup-cue-ms', 0) : undefined,
  };
}

export function loadBridgeConfig(configPath: string): BridgeConfig {
  const resolvedPath = path.resolve(configPath);
  return JSON.parse(fs.readFileSync(resolvedPath, 'utf8')) as BridgeConfig;
}
