import type { OscArgument } from 'node-osc';
import type { DmxChannels } from '../common/dmx';
import { assertChannel, dmxByte, fillRange, mappingFixtureChannel, requireFixture, scaleValue } from './fixtures';
import type { BridgeConfig, MappingConfig } from './types';

export type MappingHandler = (mapping: MappingConfig, args: OscArgument[]) => DmxChannels;

function direct(_mapping: MappingConfig, args: OscArgument[]): DmxChannels {
  if (args.length < 2) {
    throw new Error('Direct DMX messages require channel and value arguments');
  }
  const channel = assertChannel(args[0]);
  return { [channel]: dmxByte(args[1]) };
}

function range(_mapping: MappingConfig, args: OscArgument[]): DmxChannels {
  if (args.length < 3) {
    throw new Error('Range DMX messages require start channel, end channel, and value arguments');
  }
  const start = assertChannel(args[0], 'range start channel');
  const end = assertChannel(args[1], 'range end channel');
  if (start > end) {
    throw new Error(`DMX range must be ordered, got: ${start}-${end}`);
  }
  return fillRange(start, end, dmxByte(args[2], 'range value'));
}

function setmany(_mapping: MappingConfig, args: OscArgument[]): DmxChannels {
  if (args.length < 2 || args.length % 2 !== 0) {
    throw new Error('Set-many DMX messages require channel/value pairs');
  }
  const channels: DmxChannels = {};
  for (let index = 0; index < args.length; index += 2) {
    channels[assertChannel(args[index], 'setmany channel')] = dmxByte(args[index + 1], 'setmany value');
  }
  return channels;
}

function rgb(config: BridgeConfig, mapping: MappingConfig, args: OscArgument[]): DmxChannels {
  if (args.length < 3) {
    throw new Error('RGB messages require red, green, and blue arguments');
  }
  const fixture = requireFixture(config, mapping.fixture);
  return {
    [fixture.baseChannel + fixture.channels.cctRgbCrossfade - 1]: 255,
    [fixture.baseChannel + fixture.channels.red - 1]: scaleValue(args[0], mapping.input),
    [fixture.baseChannel + fixture.channels.green - 1]: scaleValue(args[1], mapping.input),
    [fixture.baseChannel + fixture.channels.blue - 1]: scaleValue(args[2], mapping.input),
    [fixture.baseChannel + fixture.channels.strobe - 1]: 0,
  };
}

function fixtureParameter(config: BridgeConfig, mapping: MappingConfig, args: OscArgument[]): DmxChannels {
  if (args.length < 1) {
    throw new Error('Fixture parameter message requires a value argument');
  }
  const channel = mappingFixtureChannel(config, mapping);
  return { [channel]: scaleValue(args[0], mapping.input) };
}

export function buildHandlers(config: BridgeConfig): Record<string, MappingHandler> {
  return {
    direct,
    range,
    setmany,
    rgb: (mapping, args) => rgb(config, mapping, args),
  };
}

export function resolveMapping(
  handlers: Record<string, MappingHandler>,
  config: BridgeConfig,
  address: string,
  args: OscArgument[],
): DmxChannels | null {
  const mapping = config.mappings[address];
  if (!mapping) {
    return null;
  }
  if (mapping.type === 'forward') {
    return null;
  }
  const handler = mapping.type ? handlers[mapping.type] : undefined;
  if (handler) {
    return handler(mapping, args);
  }
  return fixtureParameter(config, mapping, args);
}
