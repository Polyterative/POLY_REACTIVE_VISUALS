import type { DmxChannels } from '../common/dmx';
import type { BridgeConfig } from './types';

const STARTUP_CUE_INTENSITY = 26;

function isMode6Fixture(channels: Record<string, number>) {
  return Boolean(channels.fxRun && channels.fxSelect);
}

export function buildStartupCueChannels(config: BridgeConfig): DmxChannels {
  const channels: DmxChannels = {};
  for (const fixture of Object.values(config.fixtures)) {
    const base = fixture.baseChannel;
    if (isMode6Fixture(fixture.channels)) {
      for (let offset = 0; offset < 7; offset += 1) {
        channels[base + offset] = 0;
      }
      continue;
    }
    if (fixture.channels.intensity) {
      channels[base + fixture.channels.intensity - 1] = STARTUP_CUE_INTENSITY;
    }
    if (fixture.channels.hue && fixture.channels.saturation) {
      channels[base + fixture.channels.hue - 1] = 0;
      channels[base + fixture.channels.saturation - 1] = 0;
    }
    if (fixture.channels.cctRgbCrossfade) {
      channels[base + fixture.channels.cctRgbCrossfade - 1] = 255;
    }
    for (const key of ['red', 'green', 'blue'] as const) {
      if (fixture.channels[key]) {
        channels[base + fixture.channels[key] - 1] = 255;
      }
    }
    if (fixture.channels.strobe) {
      channels[base + fixture.channels.strobe - 1] = 0;
    }
  }
  return channels;
}

export function buildMode6BlackoutChannels(config: BridgeConfig): DmxChannels {
  const channels: DmxChannels = {};
  for (const fixture of Object.values(config.fixtures)) {
    if (!isMode6Fixture(fixture.channels)) {
      continue;
    }
    for (let offset = 0; offset < 7; offset += 1) {
      channels[fixture.baseChannel + offset] = 0;
    }
  }
  return channels;
}

export function buildBlackoutChannels(totalChannels: number): DmxChannels {
  const channels: DmxChannels = {};
  for (let channel = 1; channel <= totalChannels; channel += 1) {
    channels[channel] = 0;
  }
  return channels;
}
