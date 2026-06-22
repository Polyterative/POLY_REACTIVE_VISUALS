import fs from 'fs';
import path from 'path';
import { parseSequencerConfig, validateResolved } from '../sequencer/config';
import { applyDefaults, validateRawSequencerConfig } from '../sequencer/raw-config';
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
  const starts = [process.cwd(), __dirname, path.resolve(__dirname, '..'), path.resolve(__dirname, '..', '..')];
  for (const start of starts) {
    let current = start;
    while (current !== path.dirname(current)) {
      if (fs.existsSync(path.join(current, DEFAULT_CONFIG))) {
        return current;
      }
      const packageJsonPath = path.join(current, 'package.json');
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

function assertPositiveInteger(value: number, label: string) {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
}

function assertFiniteNumber(value: number, label: string) {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
}

export function validateVariant(config: SupervisorConfig, _variantName: string, variant: DMXVariantConfig) {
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

  validateRawSequencerConfig(variant.sequencer);
  const resolved = applyDefaults(variant.sequencer);
  validateResolved(resolved);

  const maxHsiIntensity = config.safety?.maxHsiIntensity ?? 0.1;
  if (resolved.stepIntensity > maxHsiIntensity) {
    throw new Error(`sequencer.stepIntensity=${resolved.stepIntensity} exceeds safety.maxHsiIntensity=${maxHsiIntensity}`);
  }
  const maxMode6Intensity = config.safety?.maxMode6Intensity ?? 0.1;
  if (resolved.mode6Intensity > maxMode6Intensity) {
    throw new Error(`sequencer.mode6Intensity=${resolved.mode6Intensity} exceeds safety.maxMode6Intensity=${maxMode6Intensity}`);
  }
  if (resolved.mode6SimpleIntensity > maxMode6Intensity) {
    throw new Error(`sequencer.mode6SimpleIntensity=${resolved.mode6SimpleIntensity} exceeds safety.maxMode6Intensity=${maxMode6Intensity}`);
  }
  if (resolved.hsiRenderFps > maxFps) {
    throw new Error(`sequencer.hsiRenderFps=${resolved.hsiRenderFps} exceeds safety.maxFps=${maxFps}`);
  }
  for (const list of [variant.sequencer.blackSteps, variant.sequencer.mode6ActiveSteps, variant.sequencer.mode6RetriggerSteps]) {
    for (const step of list ?? []) {
      if (step > resolved.stepCount) {
        throw new Error(`sequencer step ${step} exceeds stepCount=${resolved.stepCount}`);
      }
    }
  }

  if (variant.clock.port !== variant.sequencer.listenPort) {
    throw new Error(`clock.port=${variant.clock.port} must match sequencer.listenPort=${variant.sequencer.listenPort}`);
  }
  if (variant.bridge.oscPort !== variant.sequencer.dmxPort) {
    throw new Error(`bridge.oscPort=${variant.bridge.oscPort} must match sequencer.dmxPort=${variant.sequencer.dmxPort}`);
  }

  if ((variant.bridge.startupCueMs ?? 0) < 0) {
    throw new Error('bridge.startupCueMs must be >= 0');
  }
}

// Re-export for convenience.
export { parseSequencerConfig };
