import type { DmxChannels } from '../common/dmx';
import type { BridgeConfig, FixtureConfig } from './types';

const MODE_6_EFFECTS: ReadonlyArray<readonly [number, string]> = [
  [0, 'Paparazzi'],
  [10, 'Lightning'],
  [20, 'TV'],
  [30, 'Fire'],
  [40, 'Faulty bulb'],
  [50, 'Pulsing'],
  [60, 'Cop car'],
  [70, 'Party lights'],
  [80, 'Fireworks'],
];

export function getMode6EffectName(value: number) {
  let result = `FX ${value}`;
  for (const [start, label] of MODE_6_EFFECTS) {
    if (value >= start) {
      result = label;
    }
  }
  return result;
}

export function renderBar(value: number, width = 12) {
  const filled = Math.round((Math.max(0, Math.min(255, value)) / 255) * width);
  return `${'#'.repeat(filled)}${'.'.repeat(width - filled)}`;
}

export function dmxHueToDegrees(value: number) {
  return Math.max(1, Math.round((Math.max(0, Math.min(255, value)) / 255) * 359) + 1);
}

export function summarizeChannels(channels: DmxChannels) {
  const entries = Object.entries(channels);
  if (entries.length <= 12) {
    return JSON.stringify(channels);
  }
  const values = new Set(entries.map(([, value]) => value));
  const firstChannel = entries[0][0];
  const lastChannel = entries[entries.length - 1][0];
  if (values.size === 1) {
    return `{${firstChannel}-${lastChannel}: ${entries[0][1]}}`;
  }
  return `{${entries.length} channels: ${JSON.stringify(Object.fromEntries(entries.slice(0, 6)))} ...}`;
}

function summarizeMode6(label: string, channelRange: string, base: number, dmxState: readonly number[]) {
  const intensity = dmxState[base - 1] || 0;
  const run = dmxState[base] || 0;
  const effect = dmxState[base + 1] || 0;
  const params = [dmxState[base + 2] || 0, dmxState[base + 3] || 0, dmxState[base + 4] || 0, dmxState[base + 5] || 0];
  const percent = Math.round((intensity / 255) * 100);
  const running = run >= 128 ? 'trigger' : 'loop';
  return `${label.padEnd(7)} ch ${channelRange.padEnd(5)} ${renderBar(intensity)} ${String(percent).padStart(3)}%  ${getMode6EffectName(effect).padEnd(12)} ${running}  p:${params.join('/')}`;
}

function summarizeHsi(label: string, channelRange: string, base: number, fixture: FixtureConfig, dmxState: readonly number[]) {
  const intensity = dmxState[base - 1] || 0;
  const percent = Math.round((intensity / 255) * 100);
  const hue = dmxState[base + fixture.channels.hue - 2] || 0;
  const saturation = dmxState[base + fixture.channels.saturation - 2] || 0;
  const saturationPercent = Math.round((saturation / 255) * 100);
  const strobe = fixture.channels.strobe ? dmxState[base + fixture.channels.strobe - 2] || 0 : 0;
  const strobeText = strobe >= 20 ? `strobe:${strobe}` : 'strobe:off';
  return `${label.padEnd(7)} ch ${channelRange.padEnd(5)} ${renderBar(intensity)} ${String(percent).padStart(3)}%  HSI hue:${String(dmxHueToDegrees(hue)).padStart(3)}deg sat:${String(saturationPercent).padStart(3)}% ${strobeText}`;
}

export function summarizeFixtures(config: BridgeConfig, dmxState: readonly number[]) {
  return Object.entries(config.fixtures).map(([id, fixture]) => {
    const base = fixture.baseChannel;
    const profile = config.profiles[fixture.profile];
    const label = id.replace('pt2c_', 'PT2c ');
    const channelRange = profile?.channels ? `${base}-${base + profile.channels - 1}` : `${base}+`;
    if (fixture.channels.fxSelect && fixture.channels.fxRun) {
      return summarizeMode6(label, channelRange, base, dmxState);
    }
    if (fixture.channels.hue && fixture.channels.saturation) {
      return summarizeHsi(label, channelRange, base, fixture, dmxState);
    }
    const intensity = dmxState[base - 1] || 0;
    const percent = Math.round((intensity / 255) * 100);
    return `${label.padEnd(7)} ch ${channelRange.padEnd(5)} ${renderBar(intensity)} ${String(percent).padStart(3)}%  ${fixture.profile}`;
  });
}

const NOISY_PATTERNS: readonly RegExp[] = [
  /^\/L\d+$/,
  /^\/pt2c\/\d+\/rgb$/,
];

const NOISY_EXACT: ReadonlySet<string> = new Set(['/dmx/setmany', '/1', '/5', '/9', '/11', '/13', '/14', '/15']);

export function shouldLogMessage(address: string) {
  if (NOISY_EXACT.has(address)) {
    return false;
  }
  return !NOISY_PATTERNS.some((pattern) => pattern.test(address));
}
