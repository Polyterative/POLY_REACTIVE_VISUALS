import { clampByte } from '../common/math';
import type { DmxChannels } from '../common/dmx';
import type { BridgeConfig, FixtureConfig, MappingConfig } from './types';

const MAX_CHANNEL = 512;

function finiteNumber(value: unknown, label: string) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    throw new Error(`${label} must be a finite number, got: ${String(value)}`);
  }
  return numericValue;
}

export function fixtureChannel(fixture: FixtureConfig, parameter: string) {
  const offset = fixture.channels[parameter];
  if (!offset) {
    throw new Error(`Unknown fixture parameter: ${parameter}`);
  }
  return fixture.baseChannel + offset - 1;
}

export function requireFixture(config: BridgeConfig, fixtureId: string | undefined) {
  if (!fixtureId) {
    throw new Error('Mapping requires a fixture');
  }
  const fixture = config.fixtures[fixtureId];
  if (!fixture) {
    throw new Error(`Unknown fixture in mapping: ${fixtureId}`);
  }
  return fixture;
}

export function assertChannel(value: unknown, label = 'DMX channel') {
  const channel = finiteNumber(value, label);
  if (!Number.isInteger(channel) || channel < 1 || channel > MAX_CHANNEL) {
    throw new Error(`Invalid ${label}: ${channel}`);
  }
  return channel;
}

export function dmxByte(value: unknown, label = 'DMX value') {
  return clampByte(finiteNumber(value, label));
}

export function scaleValue(value: unknown, inputRange: readonly [number, number] = [0, 1]) {
  const numericValue = finiteNumber(value, 'Fixture parameter value');
  const [min, max] = inputRange;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) {
    throw new Error(`Invalid input range: ${min}-${max}`);
  }
  const normalized = (numericValue - min) / (max - min);
  return clampByte(normalized * 255);
}

export function mappingFixtureChannel(config: BridgeConfig, mapping: MappingConfig) {
  if (!mapping.fixture || !mapping.parameter) {
    throw new Error('Fixture mappings require fixture and parameter');
  }
  const fixture = requireFixture(config, mapping.fixture);
  return fixtureChannel(fixture, mapping.parameter);
}

export function fillRange(start: number, end: number, value: number): DmxChannels {
  const channels: DmxChannels = {};
  for (let channel = start; channel <= end; channel += 1) {
    channels[channel] = value;
  }
  return channels;
}
