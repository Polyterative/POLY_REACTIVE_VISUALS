import { clampByte, mulberry32 } from './math';
import type { HsiStep, ParameterLock, SequencerConfig } from './types';

function sequenceInitialIntensity(config: SequencerConfig) {
  return config.kickMemoryRate > 0 ? 0 : config.stepIntensity;
}

function normalizeSteps(config: SequencerConfig, stepsToNormalize: HsiStep[]): HsiStep[] {
  return stepsToNormalize.map((step, index) => {
    if (config.blackStepNumbers.has(index + 1)) {
      return {
        ...step,
        intensity: 0,
        hue: 0,
        saturation: 0,
      };
    }

    return step;
  });
}

export function createStepsForSeed(config: SequencerConfig, seed: number): HsiStep[] {
  const initialIntensity = sequenceInitialIntensity(config);

  if (config.diagnosticMode === 'fixed-hue') {
    const saturations = [200, 220, 240, 255];
    return normalizeSteps(config, Array.from({ length: config.stepCount }, (_, index) => ({
      index,
      intensity: initialIntensity,
      hue: 0,
      saturation: saturations[index % saturations.length],
    })));
  }

  if (config.diagnosticMode === 'fixed-color') {
    return normalizeSteps(config, Array.from({ length: config.stepCount }, (_, index) => ({
      index,
      intensity: initialIntensity,
      hue: 0,
      saturation: 255,
    })));
  }

  if (config.diagnosticMode === 'fixed-blue') {
    return normalizeSteps(config, Array.from({ length: config.stepCount }, (_, index) => ({
      index,
      intensity: initialIntensity,
      hue: 170,
      saturation: 255,
    })));
  }

  const random = mulberry32(seed);
  return normalizeSteps(config, Array.from({ length: config.stepCount }, (_, index) => ({
    index,
    intensity: initialIntensity,
    hue: clampByte(random() * 255),
    saturation: clampByte(config.minSaturation + (random() * (255 - config.minSaturation))),
  })));
}

export function createSteps(config: SequencerConfig): HsiStep[] {
  return createStepsForSeed(config, config.seed);
}

export function createParameterLocks(config: SequencerConfig): ParameterLock[] {
  return [
    ...(config.percussionStepOneHueLockAmount > 0
      ? [{
        name: 'percussion-step-one-hue',
        source: 'percussion' as const,
        sourceWindow: 'loopMax' as const,
        step: 1,
        parameter: 'hue' as const,
        amount: config.percussionStepOneHueLockAmount,
        memoryRate: config.parameterLockMemoryRate,
      }]
      : []),
  ];
}
