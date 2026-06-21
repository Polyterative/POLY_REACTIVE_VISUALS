import { clampUnit } from './math';
import type { EnvelopeSampleMode } from './types';

function hasActiveSignal(lastSeenAt: number, timeoutMs: number) {
  return timeoutMs > 0 && lastSeenAt > 0 && Date.now() - lastSeenAt <= timeoutMs;
}

function sampleEnvelope(
  mode: EnvelopeSampleMode,
  hadEnvelopeSinceStep: boolean,
  latestEnvelope: number,
  peakEnvelope: number,
  envelopeSum: number,
  envelopeCount: number,
  lastEnvelopeAt: number,
  timeoutMs: number,
) {
  if (hadEnvelopeSinceStep) {
    if (mode === 'average') {
      return envelopeCount > 0 ? envelopeSum / envelopeCount : latestEnvelope;
    }
    if (mode === 'latest') {
      return latestEnvelope;
    }
    return Math.max(latestEnvelope, peakEnvelope);
  }

  return hasActiveSignal(lastEnvelopeAt, timeoutMs) ? latestEnvelope : 0;
}

export class EnvelopeSignal {
  latest = 0;
  peak = 0;
  sum = 0;
  count = 0;
  hadSinceStep = false;
  lastAt = 0;
  messagesSinceLoop = 0;

  record(rawValue: number) {
    const value = clampUnit(rawValue);
    this.latest = value;
    this.peak = Math.max(this.peak, value);
    this.sum += value;
    this.count += 1;
    this.hadSinceStep = true;
    this.messagesSinceLoop += 1;
    this.lastAt = Date.now();
    return value;
  }

  sampleAndReset(mode: EnvelopeSampleMode, timeoutMs: number) {
    const hasRecentEnvelope = hasActiveSignal(this.lastAt, timeoutMs);
    const sample = sampleEnvelope(
      mode,
      this.hadSinceStep,
      this.latest,
      this.peak,
      this.sum,
      this.count,
      this.lastAt,
      timeoutMs,
    );

    this.peak = hasRecentEnvelope ? this.latest : 0;
    this.sum = 0;
    this.count = 0;
    this.hadSinceStep = false;
    return sample;
  }

  consumeLoopMessageCount() {
    const value = this.messagesSinceLoop;
    this.messagesSinceLoop = 0;
    return value;
  }
}

export class LfoSignal {
  value = 0.5;
  lastAt = 0;

  record(rawValue: number) {
    this.value = clampUnit(rawValue);
    this.lastAt = Date.now();
    return this.value;
  }

  sample(timeoutMs: number) {
    return hasActiveSignal(this.lastAt, timeoutMs) ? this.value : 0.5;
  }
}
