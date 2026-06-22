import { mulberry32 } from './math';
import type { LiveEnergyState, SequenceDefinition } from './types';

interface ClockPosition {
  beat: number;
  bar: number;
}

export class SequenceArranger {
  private readonly random: () => number;
  private current: SequenceDefinition;
  private lastPhraseIndex: number | null = null;
  private phraseStartBar = 0;

  constructor(
    private readonly bank: SequenceDefinition[],
    seed: number,
    _energyChangeBeats: number,
  ) {
    if (bank.length === 0) {
      throw new Error('SequenceArranger requires at least one sequence');
    }
    this.current = bank[0];
    this.random = mulberry32((seed ^ 0xA511E9B3) >>> 0);
  }

  get active() {
    return this.current;
  }

  countdown(position: ClockPosition, sequencePosition: number, stepCount: number) {
    const phraseSteps = this.phraseSteps(stepCount);
    const stepProgress = this.stepProgressInPhrase(position, sequencePosition, stepCount);
    const stepsRemaining = phraseSteps - stepProgress;
    return {
      phraseSteps,
      stepsRemaining,
      beatsRemaining: stepsRemaining * (4 / stepCount),
    };
  }

  resetPhrase(position: ClockPosition) {
    this.phraseStartBar = position.bar;
    this.lastPhraseIndex = 0;
  }

  maybeSwitch(position: ClockPosition, sequencePosition: number, liveEnergy: LiveEnergyState) {
    if (sequencePosition !== 0) {
      return null;
    }
    if (!this.isPhraseBoundary(position, this.current.phraseBeats)) {
      return null;
    }

    const phraseIndex = this.phraseIndex(position, this.current.phraseBeats);
    if (phraseIndex === this.lastPhraseIndex) {
      return null;
    }
    this.lastPhraseIndex = phraseIndex;

    if (phraseIndex === 0) {
      return null;
    }

    const next = this.pickNext(liveEnergy);
    if (next.id === this.current.id) {
      return null;
    }

    const previous = this.current;
    this.current = next;
    this.phraseStartBar = position.bar;
    this.lastPhraseIndex = 0;
    return { previous, current: next, liveEnergy };
  }

  private phraseIndex(position: ClockPosition, phraseBeats: number) {
    const phraseBars = Math.max(1, phraseBeats / 4);
    return Math.floor(Math.max(0, position.bar - this.phraseStartBar) / phraseBars);
  }

  private isPhraseBoundary(position: ClockPosition, phraseBeats: number) {
    const phraseBars = Math.max(1, phraseBeats / 4);
    return Number.isInteger(position.bar) && (position.bar - this.phraseStartBar) % phraseBars === 0;
  }

  private phraseSteps(stepCount: number) {
    return Math.max(1, Math.round((this.current.phraseBeats / 4) * stepCount));
  }

  private stepProgressInPhrase(position: ClockPosition, sequencePosition: number, stepCount: number) {
    const phraseBars = Math.max(1, this.current.phraseBeats / 4);
    const barProgress = (((position.bar - this.phraseStartBar) % phraseBars) + phraseBars) % phraseBars;
    return Math.min(this.phraseSteps(stepCount) - 1, (barProgress * stepCount) + sequencePosition);
  }

  private pickNext(liveEnergy: LiveEnergyState) {
    const candidates = this.bank.filter((sequence) => sequence.energy === liveEnergy.targetEnergy && sequence.id !== this.current.id);
    const pool = candidates.length > 0 ? candidates : this.bank.filter((sequence) => sequence.id !== this.current.id);
    if (pool.length === 0) {
      return this.current;
    }
    const closest = [...pool]
      .sort((left, right) => Math.abs(left.sequenceRating - liveEnergy.score) - Math.abs(right.sequenceRating - liveEnergy.score))
      .slice(0, Math.min(3, pool.length));
    return closest[Math.floor(this.random() * closest.length)] ?? this.current;
  }
}
