import { clampUnit, lerp } from './math';
import type { EnvelopeSource, LiveEnergyState, MasterSpectrumShape, SequenceEnergy } from './types';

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

function analyzeMasterSpectrum(low: number, mid: number, high: number) {
  const total = low + mid + high;
  if (total <= 0.03) {
    return {
      shape: 'balanced' as MasterSpectrumShape,
      brightness: 1,
      damping: 1,
    };
  }

  const lowShare = low / total;
  const midShare = mid / total;
  const highShare = high / total;
  const shape: MasterSpectrumShape = lowShare >= 0.50 && highShare <= 0.22
    ? 'lowpass'
    : highShare >= 0.45 && lowShare <= 0.26
      ? 'highpass'
      : midShare >= 0.48 && lowShare <= 0.38 && highShare <= 0.38
        ? 'bandpass'
        : 'balanced';
  const brightness = clampUnit((highShare * 1.25) + (midShare * 0.42) - (lowShare * 0.24));
  const damping = shape === 'lowpass'
    ? clampUnit(0.38 + (brightness * 0.52))
    : shape === 'bandpass'
      ? clampUnit(0.68 + (brightness * 0.20))
      : shape === 'highpass'
        ? clampUnit(0.78 + (brightness * 0.14))
        : 1;

  return { shape, brightness, damping };
}

export class LiveEnergyTracker {
  private readonly envelopes: Record<EnvelopeSource, { peak: number; sum: number; count: number }> = {
    kick: { peak: 0, sum: 0, count: 0 },
    percussion: { peak: 0, sum: 0, count: 0 },
    bass: { peak: 0, sum: 0, count: 0 },
    lead: { peak: 0, sum: 0, count: 0 },
    masterLow: { peak: 0, sum: 0, count: 0 },
    masterMid: { peak: 0, sum: 0, count: 0 },
    masterHigh: { peak: 0, sum: 0, count: 0 },
  };
  private lastLfo: number | null = null;
  private lfoMotionSum = 0;
  private lfoMotionCount = 0;
  private state: LiveEnergyState = {
    score: 0,
    targetEnergy: 'low',
    kick: 0,
    percussion: 0,
    bass: 0,
    lead: 0,
    masterLow: 0,
    masterMid: 0,
    masterHigh: 0,
    masterShape: 'balanced',
    masterBrightness: 1,
    masterDamping: 1,
    pulse: 0,
    density: 0,
    harmonic: 0,
    brightness: 0,
    momentum: 0,
    lfoMotion: 0,
  };

  constructor(private readonly weights: { bass: number; lead: number; master: number } = { bass: 0.75, lead: 0.55, master: 0.45 }) {}

  recordEnvelope(source: EnvelopeSource, value: number) {
    const clamped = clampUnit(value);
    const envelope = this.envelopes[source];
    envelope.peak = Math.max(envelope.peak, clamped);
    envelope.sum += clamped;
    envelope.count += 1;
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
    const kick = this.sampleEnvelope('kick', 2);
    const percussion = this.sampleEnvelope('percussion', 3);
    const bass = this.sampleEnvelope('bass', 2);
    const lead = this.sampleEnvelope('lead', 3);
    const masterLow = this.sampleEnvelope('masterLow', 2);
    const masterMid = this.sampleEnvelope('masterMid', 2);
    const masterHigh = this.sampleEnvelope('masterHigh', 2);
    const spectrum = analyzeMasterSpectrum(masterLow.value, masterMid.value, masterHigh.value);
    const lfoMotion = this.lfoMotionCount > 0 ? this.lfoMotionSum / this.lfoMotionCount : 0;
    const pulse = clampUnit(((kick.value * 0.50) + (bass.value * this.weights.bass * 0.32) + (masterLow.value * this.weights.master * 0.18)) * (0.75 + (spectrum.damping * 0.25)));
    const density = clampUnit(((percussion.value * 0.54) + (lead.density * this.weights.lead * 0.24) + (masterMid.value * this.weights.master * 0.22)) * spectrum.damping);
    const harmonic = clampUnit((bass.value * this.weights.bass * 0.38) + (lead.value * this.weights.lead * 0.42 * spectrum.damping) + (masterMid.value * this.weights.master * 0.20));
    const brightness = clampUnit(((percussion.value * 0.24) + (lead.value * this.weights.lead * 0.42) + (masterHigh.value * this.weights.master * 0.34)) * spectrum.brightness);

    const rawScore = clampUnit(
      (kick.peak * 0.20)
      + (kick.average * 0.09)
      + (kick.density * 0.10)
      + (percussion.peak * 0.15)
      + (percussion.average * 0.08)
      + (percussion.density * 0.12)
      + (bass.peak * this.weights.bass * 0.12)
      + (bass.average * this.weights.bass * 0.08)
      + (lead.peak * this.weights.lead * 0.07)
      + (lead.average * this.weights.lead * 0.05)
      + (lead.density * this.weights.lead * 0.06)
      + (masterLow.average * this.weights.master * 0.06)
      + (masterMid.average * this.weights.master * 0.06)
      + (masterHigh.average * this.weights.master * 0.06)
      + (lfoMotion * 0.04),
    );
    const instantScore = clampUnit(rawScore * spectrum.damping);
    const smoothing = instantScore >= this.state.score ? 0.34 : 0.12;
    const previousScore = this.state.score;
    const score = lerp(this.state.score, instantScore, smoothing);

    this.state = {
      score,
      targetEnergy: energyForScore(score),
      kick: kick.value,
      percussion: percussion.value,
      bass: bass.value,
      lead: lead.value,
      masterLow: masterLow.value,
      masterMid: masterMid.value,
      masterHigh: masterHigh.value,
      masterShape: spectrum.shape,
      masterBrightness: spectrum.brightness,
      masterDamping: spectrum.damping,
      pulse,
      density,
      harmonic,
      brightness,
      momentum: score - previousScore,
      lfoMotion,
    };
    this.resetStep();
    return this.state;
  }

  get current(): LiveEnergyState {
    return this.state;
  }

  private resetStep() {
    for (const envelope of Object.values(this.envelopes)) {
      envelope.peak = 0;
      envelope.sum = 0;
      envelope.count = 0;
    }
    this.lfoMotionSum = 0;
    this.lfoMotionCount = 0;
  }

  private sampleEnvelope(source: EnvelopeSource, densityDivisor: number) {
    const envelope = this.envelopes[source];
    const average = envelope.count > 0 ? envelope.sum / envelope.count : 0;
    const density = clampUnit(envelope.count / densityDivisor);
    return {
      peak: envelope.peak,
      average,
      density,
      value: Math.max(envelope.peak, average),
    };
  }
}
