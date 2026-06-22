import { clampUnit, mulberry32 } from './math';
import { createStepsForSeed } from './steps';
import type { SequenceDefinition, SequenceEnergy, SequencerConfig } from './types';

const ENERGIES: SequenceEnergy[] = ['low', 'medium', 'high', 'peak'];

interface SequenceProfile {
  activeDensity: number;
  retriggerDensity: number;
  randomChance: number;
  intensityScale: number;
  accentAmount: number;
  hsiBaseIntensityScale: number;
  hsiLiveKickAmount: number;
  hsiLivePercussionAmount: number;
}

const PROFILES: Record<SequenceEnergy, SequenceProfile> = {
  low: {
    activeDensity: 0.18,
    retriggerDensity: 0.45,
    randomChance: 0.04,
    intensityScale: 0.6,
    accentAmount: 0.65,
    hsiBaseIntensityScale: 0.25,
    hsiLiveKickAmount: 0.75,
    hsiLivePercussionAmount: 0.08,
  },
  medium: {
    activeDensity: 0.3,
    retriggerDensity: 0.7,
    randomChance: 0.12,
    intensityScale: 0.8,
    accentAmount: 0.85,
    hsiBaseIntensityScale: 0.35,
    hsiLiveKickAmount: 0.9,
    hsiLivePercussionAmount: 0.12,
  },
  high: {
    activeDensity: 0.45,
    retriggerDensity: 0.85,
    randomChance: 0.22,
    intensityScale: 0.95,
    accentAmount: 1,
    hsiBaseIntensityScale: 0.45,
    hsiLiveKickAmount: 1,
    hsiLivePercussionAmount: 0.18,
  },
  peak: {
    activeDensity: 0.62,
    retriggerDensity: 1,
    randomChance: 0.34,
    intensityScale: 1,
    accentAmount: 1,
    hsiBaseIntensityScale: 0.55,
    hsiLiveKickAmount: 1,
    hsiLivePercussionAmount: 0.24,
  },
};

function energyForScore(score: number): SequenceEnergy {
  if (score < 0.22) {
    return 'low';
  }
  if (score < 0.38) {
    return 'medium';
  }
  if (score < 0.52) {
    return 'high';
  }
  return 'peak';
}

function phraseBeatsFor(energy: SequenceEnergy, phraseBeats: number[], random: () => number) {
  const sorted = [...phraseBeats].sort((a, b) => a - b);
  if (sorted.length === 0) {
    return 16;
  }
  const preferred = energy === 'low'
    ? sorted.slice(Math.max(0, sorted.length - 2))
    : energy === 'medium'
      ? sorted
      : sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
  return preferred[Math.floor(random() * preferred.length)] ?? sorted[0] ?? 16;
}

function basePhraseBeats(phraseBeats: number[]) {
  const sorted = [...phraseBeats].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 16;
}

function shuffledStepNumbers(config: SequencerConfig, random: () => number) {
  const steps = Array.from({ length: config.stepCount }, (_, index) => index + 1);
  for (let index = steps.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [steps[index], steps[swapIndex]] = [steps[swapIndex], steps[index]];
  }
  return steps;
}

function selectStepSet(config: SequencerConfig, density: number, random: () => number) {
  const count = Math.max(1, Math.min(config.stepCount, Math.round(config.stepCount * density)));
  const steps = shuffledStepNumbers(config, random).slice(0, count);
  if (!steps.includes(1)) {
    steps[0] = 1;
  }
  return new Set(steps.sort((a, b) => a - b));
}

function subsetOf(stepNumbers: Set<number>, density: number, random: () => number) {
  const values = [...stepNumbers];
  const count = Math.max(1, Math.min(values.length, Math.round(values.length * density)));
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [values[index], values[swapIndex]] = [values[swapIndex], values[index]];
  }
  return new Set(values.slice(0, count).sort((a, b) => a - b));
}

function stepEffectsFor(activeSteps: Set<number>, effects: number[], random: () => number) {
  const map = new Map<number, number>();
  for (const step of activeSteps) {
    if (step === 1 || random() > 0.45) {
      map.set(step, effects[Math.floor(random() * effects.length)] ?? 50);
    }
  }
  return map;
}

function randomStepChancesFor(config: SequencerConfig, activeSteps: Set<number>, chance: number, random: () => number) {
  const map = new Map<number, number>();
  for (let step = 1; step <= config.stepCount; step += 1) {
    if (!activeSteps.has(step) && random() < 0.55) {
      map.set(step, clampUnit(chance * (0.65 + random() * 0.7)));
    }
  }
  return map;
}

function scoreSequence(config: SequencerConfig, sequence: Omit<SequenceDefinition, 'energy' | 'sequenceRating'>) {
  const activeDensity = sequence.mode6.activeStepNumbers.size / config.stepCount;
  const retriggerDensity = sequence.mode6.retriggerStepNumbers.size / config.stepCount;
  const randomChance = [...sequence.mode6.randomStepChances.values()].reduce((total, value) => total + value, 0) / config.stepCount;
  const intensityRatio = config.mode6Intensity > 0 ? sequence.mode6.intensity / config.mode6Intensity : 0;
  return clampUnit((activeDensity * 0.42) + (retriggerDensity * 0.23) + (randomChance * 0.2) + (intensityRatio * 0.15));
}

function baseSequence(config: SequencerConfig): SequenceDefinition {
  const steps = createStepsForSeed(config, config.seed);
  const sequence = {
    id: 'base-current',
    phraseBeats: basePhraseBeats(config.sequencePhraseBeats),
    hsi: {
      steps,
      baseHues: steps.map((step) => step.hue),
      baseIntensityScale: config.hsiBaseIntensityScale,
      liveKickAmount: config.hsiLiveKickAmount,
      livePercussionAmount: config.hsiLivePercussionAmount,
    },
    mode6: {
      activeStepNumbers: new Set(config.mode6ActiveStepNumbers),
      retriggerStepNumbers: new Set(config.mode6RetriggerStepNumbers),
      stepEffects: new Map(config.mode6StepEffects),
      randomStepChances: new Map(config.mode6RandomStepChances),
      randomEffects: [...config.mode6RandomEffects],
      intensity: config.mode6Intensity,
      accentAmount: config.mode6AccentAmount,
    },
  };
  const sequenceRating = scoreSequence(config, sequence);
  return {
    ...sequence,
    sequenceRating,
    energy: energyForScore(sequenceRating),
  };
}

export function createSequenceBank(config: SequencerConfig): SequenceDefinition[] {
  if (!config.sequenceEnabled || config.sequenceBankSize <= 0) {
    return [];
  }

  const bank: SequenceDefinition[] = [baseSequence(config)];
  for (let index = 1; index < config.sequenceBankSize; index += 1) {
    const random = mulberry32((config.seed + (index * 0x9E3779B9)) >>> 0);
    const targetEnergy = ENERGIES[index % ENERGIES.length];
    const profile = PROFILES[targetEnergy];
    const activeStepNumbers = selectStepSet(config, profile.activeDensity * (0.82 + random() * 0.36), random);
    const retriggerStepNumbers = subsetOf(activeStepNumbers, profile.retriggerDensity, random);
    const steps = createStepsForSeed(config, (config.seed ^ ((index + 1) * 0x85EBCA6B)) >>> 0);
    const sequence = {
      id: `${targetEnergy}-${String(index).padStart(2, '0')}`,
      phraseBeats: phraseBeatsFor(targetEnergy, config.sequencePhraseBeats, random),
      hsi: {
        steps,
        baseHues: steps.map((step) => step.hue),
        baseIntensityScale: clampUnit(profile.hsiBaseIntensityScale * (0.85 + random() * 0.3)),
        liveKickAmount: clampUnit(profile.hsiLiveKickAmount * (0.9 + random() * 0.2)),
        livePercussionAmount: clampUnit(profile.hsiLivePercussionAmount * (0.85 + random() * 0.35)),
      },
      mode6: {
        activeStepNumbers,
        retriggerStepNumbers,
        stepEffects: stepEffectsFor(activeStepNumbers, config.mode6RandomEffects, random),
        randomStepChances: randomStepChancesFor(config, activeStepNumbers, profile.randomChance, random),
        randomEffects: [...config.mode6RandomEffects],
        intensity: clampUnit(config.mode6Intensity * profile.intensityScale),
        accentAmount: clampUnit(config.mode6AccentAmount * profile.accentAmount),
      },
    };
    const sequenceRating = scoreSequence(config, sequence);
    bank.push({
      ...sequence,
      sequenceRating,
      energy: energyForScore(sequenceRating),
    });
  }

  return bank;
}
