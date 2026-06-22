import type { OscMessage } from 'node-osc';
import type { EnvelopeSource, SequencerConfig } from './types';

export type SequencerOscEvent =
  | { type: 'clockStep'; clockStep: number; beat: number; bar: number; bpm: number; isPlaying: boolean }
  | { type: 'envelope'; source: EnvelopeSource; value: number }
  | { type: 'lfo'; value: number }
  | { type: 'ignored' };

function finiteNumber(value: unknown): number | null {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : null;
}

export function parseSequencerOscEvent(message: OscMessage, config: SequencerConfig): SequencerOscEvent {
  const [address, firstArg, , beatArg, barArg, bpmArg, playArg] = message;

  const envelopeSource = envelopeSourceFor(address, config);
  if (envelopeSource) {
    const value = finiteNumber(firstArg);
    return value === null ? { type: 'ignored' } : { type: 'envelope', source: envelopeSource, value };
  }

  if (address === config.lfoAddress) {
    const value = finiteNumber(firstArg);
    return value === null ? { type: 'ignored' } : { type: 'lfo', value };
  }

  if (address !== '/clock/step') {
    return { type: 'ignored' };
  }

  return {
    type: 'clockStep',
    clockStep: Number(firstArg),
    beat: Number(beatArg),
    bar: Number(barArg),
    bpm: Number(bpmArg),
    isPlaying: playArg !== 0,
  };
}

function envelopeSourceFor(address: unknown, config: SequencerConfig): EnvelopeSource | null {
  if (address === config.kickAddress) {
    return 'kick';
  }
  if (address === config.percussionAddress) {
    return 'percussion';
  }
  if (address === config.bassAddress) {
    return 'bass';
  }
  if (address === config.leadAddress) {
    return 'lead';
  }
  if (address === config.atmospheresAddress) {
    return 'atmospheres';
  }
  if (address === config.masterLowAddress) {
    return 'masterLow';
  }
  if (address === config.masterMidAddress) {
    return 'masterMid';
  }
  if (address === config.masterHighAddress) {
    return 'masterHigh';
  }
  return null;
}
