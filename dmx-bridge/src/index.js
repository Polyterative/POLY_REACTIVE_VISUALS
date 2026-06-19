const fs = require('fs');
const path = require('path');
const DMX = require('dmx');
const osc = require('node-osc');
const OpenDmxRaw = require('./open-dmx-raw');
const OpenDmxFtdiDriver = require('./open-dmx-ftdi-driver');

const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', 'config.example.json');

function parseArgs(argv) {
  const args = {
    config: DEFAULT_CONFIG_PATH,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      continue;
    }

    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected argument: ${arg}`);
    }

    const key = arg.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`Missing value for --${key}`);
    }

    args[key] = value;
    i += 1;
  }

  return args;
}

function loadConfig(configPath) {
  const resolvedPath = path.resolve(configPath);
  return JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
}

function clampByte(value) {
  if (!Number.isFinite(value)) {
    throw new Error(`DMX value must be numeric, got: ${value}`);
  }

  return Math.max(0, Math.min(255, Math.round(value)));
}

function scaleValue(value, inputRange = [0, 1]) {
  const numericValue = Number(value);
  const [min, max] = inputRange;
  const normalized = (numericValue - min) / (max - min);
  return clampByte(normalized * 255);
}

function getFixtureChannel(config, mapping) {
  const fixture = config.fixtures[mapping.fixture];
  if (!fixture) {
    throw new Error(`Unknown fixture in mapping: ${mapping.fixture}`);
  }

  const offset = fixture.channels[mapping.parameter];
  if (!offset) {
    throw new Error(`Unknown fixture parameter: ${mapping.fixture}.${mapping.parameter}`);
  }

  return fixture.baseChannel + offset - 1;
}

function createDmxUniverse(config, overrides) {
  const dmx = new DMX();
  const universeName = config.dmx.universe || 'main';
  const driver = overrides.driver || config.dmx.driver || 'null';
  const device = overrides.device || config.dmx.device;

  if (driver === 'open-dmx-raw') {
    const raw = new OpenDmxRaw(device, { fps: overrides.fps || config.dmx.fps });
    raw.start();
    return {
      universe: raw,
      universeName,
      driver,
      update(channels) {
        raw.update(channels);
      },
      close() {
        raw.close();
      },
    };
  }

  if (driver === 'open-dmx-ftdi') {
    const ftdi = new OpenDmxFtdiDriver({
      serial: overrides.serial || config.dmx.serial,
      fps: overrides.fps || config.dmx.fps,
      channels: overrides.channels || config.dmx.channels,
    });
    return {
      universe: ftdi,
      universeName,
      driver,
      update(channels) {
        ftdi.update(channels);
      },
      close() {
        ftdi.close();
      },
    };
  }

  const universe = dmx.addUniverse(universeName, driver, device);
  if (universe && universe.dev && typeof universe.dev.on === 'function') {
    universe.dev.on('error', (error) => {
      console.error(`DMX serial error: ${error.code || error.name}: ${error.message}`);
    });
    universe.dev.on('close', () => {
      console.error('DMX serial port closed');
    });
  }

  return {
    universe,
    universeName,
    driver,
    update(channels) {
      dmx.update(universeName, channels);
    },
  };
}

function handleDirectMessage(dmxOutput, args) {
  if (args.length < 2) {
    throw new Error('Direct DMX messages require channel and value arguments');
  }

  const channel = Number(args[0]);
  if (!Number.isInteger(channel) || channel < 1 || channel > 512) {
    throw new Error(`Invalid DMX channel: ${args[0]}`);
  }

  return {
    [channel]: clampByte(Number(args[1])),
  };
}

function handleRangeMessage(args) {
  if (args.length < 3) {
    throw new Error('Range DMX messages require start channel, end channel, and value arguments');
  }

  const startChannel = Number(args[0]);
  const endChannel = Number(args[1]);
  if (!Number.isInteger(startChannel) || !Number.isInteger(endChannel)) {
    throw new Error(`Invalid DMX range: ${args[0]}-${args[1]}`);
  }

  if (startChannel < 1 || endChannel > 512 || startChannel > endChannel) {
    throw new Error(`DMX range must be within 1-512 and ordered, got: ${startChannel}-${endChannel}`);
  }

  const value = clampByte(Number(args[2]));
  const channels = {};
  for (let channel = startChannel; channel <= endChannel; channel += 1) {
    channels[channel] = value;
  }

  return channels;
}

function handleSetManyMessage(args) {
  if (args.length < 2 || args.length % 2 !== 0) {
    throw new Error('Set-many DMX messages require channel/value pairs');
  }

  const channels = {};
  for (let index = 0; index < args.length; index += 2) {
    const channel = Number(args[index]);
    if (!Number.isInteger(channel) || channel < 1 || channel > 512) {
      throw new Error(`Invalid DMX channel: ${args[index]}`);
    }

    channels[channel] = clampByte(Number(args[index + 1]));
  }

  return channels;
}

function handleRgbMessage(config, mapping, args) {
  if (args.length < 3) {
    throw new Error('RGB messages require red, green, and blue arguments');
  }

  const fixture = config.fixtures[mapping.fixture];
  if (!fixture) {
    throw new Error(`Unknown fixture in mapping: ${mapping.fixture}`);
  }

  return {
    [fixture.baseChannel + fixture.channels.cctRgbCrossfade - 1]: 255,
    [fixture.baseChannel + fixture.channels.red - 1]: scaleValue(args[0], mapping.input),
    [fixture.baseChannel + fixture.channels.green - 1]: scaleValue(args[1], mapping.input),
    [fixture.baseChannel + fixture.channels.blue - 1]: scaleValue(args[2], mapping.input),
    [fixture.baseChannel + fixture.channels.strobe - 1]: 0,
  };
}

function handleMappedMessage(config, address, args) {
  const mapping = config.mappings[address];
  if (!mapping) {
    return null;
  }

  if (mapping.type === 'direct') {
    return handleDirectMessage(null, args);
  }

  if (mapping.type === 'range') {
    return handleRangeMessage(args);
  }

  if (mapping.type === 'setmany') {
    return handleSetManyMessage(args);
  }

  if (mapping.type === 'rgb') {
    return handleRgbMessage(config, mapping, args);
  }

  if (args.length < 1) {
    throw new Error(`OSC message ${address} requires a value argument`);
  }

  const channel = getFixtureChannel(config, mapping);
  const value = scaleValue(args[0], mapping.input);

  return {
    [channel]: value,
  };
}

function summarizeChannels(channels) {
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

function shouldLogMessage(address) {
  return !address.match(/^\/pt2c\/\d+\/rgb$/);
}

function start() {
  const args = parseArgs(process.argv);
  const config = loadConfig(args.config);
  const dmxOutput = createDmxUniverse(config, args);
  const oscHost = args['osc-host'] || config.osc.host || '127.0.0.1';
  const oscPort = Number(args['osc-port'] || config.osc.port || 9000);

  const server = new osc.Server(oscPort, oscHost, () => {
    console.log(`OSC listening on ${oscHost}:${oscPort}`);
    console.log(`DMX universe "${dmxOutput.universeName}" using driver "${dmxOutput.driver}"`);
  });

  server.on('message', (message) => {
    const [address, ...messageArgs] = message;

    try {
      const channels = handleMappedMessage(config, address, messageArgs);
      if (!channels) {
        console.warn(`Ignoring unmapped OSC address: ${address}`);
        return;
      }

      dmxOutput.update(channels);
      if (shouldLogMessage(address)) {
        console.log(`${address} ${JSON.stringify(messageArgs)} -> ${summarizeChannels(channels)}`);
      }
    } catch (error) {
      console.error(`Failed to handle OSC message ${address}: ${error.message}`);
    }
  });

  function shutdown() {
    console.log('Shutting down DMX bridge');
    server.close();
    if (typeof dmxOutput.close === 'function') {
      dmxOutput.close();
    }
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
