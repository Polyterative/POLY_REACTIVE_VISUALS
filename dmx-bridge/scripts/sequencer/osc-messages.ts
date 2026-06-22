import type { OscMessage } from 'node-osc';
import type { SequencerConfig } from './types';

export type SequencerOscEvent =
  | { type: 'clockStep'; clockStep: number; beat: number; bar: number; bpm: number; isPlaying: boolean }
  | { type: 'envelope'; source: 'kick' | 'percussion'; value: number }
  | { type: 'lfo'; value: number }
  | { type: 'ignored' };

function finiteNumber(value: unknown): number | null {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : null;
}

export function parseSequencerOscEvent(message: OscMessage, config: SequencerConfig): SequencerOscEvent {
  const [address, firstArg, , beatArg, barArg, bpmArg, playArg] = message;

  if (address === config.kickAddress) {
    const value = finiteNumber(firstArg);
    return value === null ? { type: 'ignored' } : { type: 'envelope', source: 'kick', value };
  }

  if (address === config.percussionAddress) {
    const value = finiteNumber(firstArg);
    return value === null ? { type: 'ignored' } : { type: 'envelope', source: 'percussion', value };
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
