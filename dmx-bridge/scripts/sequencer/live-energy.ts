import { clampUnit, lerp } from './math';
import type { LiveEnergyState, SequenceEnergy } from './types';

function energyForScore(score: number): SequenceEnergy {
  if (score < 0.18) {
    return 'low';
  }
  if (score < 0.38) {
    return 'medium';
  }
  if (score < 0.62) {
    return 'high';
  }
  return 'peak';
}

export class LiveEnergyTracker {
  private kickPeak = 0;
  private kickSum = 0;
  private kickCount = 0;
  private percussionPeak = 0;
  private percussionSum = 0;
  private percussionCount = 0;
  private lastLfo: number | null = null;
  private lfoMotionSum = 0;
  private lfoMotionCount = 0;
  private state: LiveEnergyState = {
    score: 0,
    targetEnergy: 'low',
    kick: 0,
    percussion: 0,
    lfoMotion: 0,
  };

  recordEnvelope(source: 'kick' | 'percussion', value: number) {
    const clamped = clampUnit(value);
    if (source === 'kick') {
      this.kickPeak = Math.max(this.kickPeak, clamped);
      this.kickSum += clamped;
      this.kickCount += 1;
      return;
    }

    this.percussionPeak = Math.max(this.percussionPeak, clamped);
    this.percussionSum += clamped;
    this.percussionCount += 1;
  }

  recordLfo(value: number) {
    const clamped = clampUnit(value);
    if (this.lastLfo !== null) {
      this.lfoMotionSum += Math.min(1, Math.abs(clamped - this.lastLfo) * 2);
      this.lfoMotionCount += 1;
    }
    this.lastLfo = clamped;
  }

  sampleStep(): LiveEnergyState {
    const kickAverage = this.kickCount > 0 ? this.kickSum / this.kickCount : 0;
    const percussionAverage = this.percussionCount > 0 ? this.percussionSum / this.percussionCount : 0;
    const kickDensity = clampUnit(this.kickCount / 2);
    const percussionDensity = clampUnit(this.percussionCount / 3);
    const lfoMotion = this.lfoMotionCount > 0 ? this.lfoMotionSum / this.lfoMotionCount : 0;

    const instantScore = clampUnit(
      (this.kickPeak * 0.24)
      + (kickAverage * 0.12)
      + (kickDensity * 0.14)
      + (this.percussionPeak * 0.18)
      + (percussionAverage * 0.1)
      + (percussionDensity * 0.16)
      + (lfoMotion * 0.06),
    );
    const smoothing = instantScore >= this.state.score ? 0.34 : 0.12;
    const score = lerp(this.state.score, instantScore, smoothing);

    this.state = {
      score,
      targetEnergy: energyForScore(score),
      kick: Math.max(this.kickPeak, kickAverage),
      percussion: Math.max(this.percussionPeak, percussionAverage),
      lfoMotion,
    };
    this.resetStep();
    return this.state;
  }

  get current(): LiveEnergyState {
    return this.state;
  }

  private resetStep() {
    this.kickPeak = 0;
    this.kickSum = 0;
    this.kickCount = 0;
    this.percussionPeak = 0;
    this.percussionSum = 0;
    this.percussionCount = 0;
    this.lfoMotionSum = 0;
    this.lfoMotionCount = 0;
  }
}
