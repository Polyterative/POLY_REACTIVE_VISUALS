const fs = require('fs');
const path = require('path');
const DMX = require('dmx');
const osc = require('node-osc');
const OpenDMXRaw = require('./open-dmx-raw');
const OpenDMXFtdiDriver = require('./open-dmx-ftdi-driver');

const PACKAGE_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_CONFIG_PATH = path.join(PACKAGE_ROOT, 'config.example.json');
const READY_PRESET = {
  name: 'pulsing-white',
  intensity: 3,
  run: 0,
  select: 55,
  params: [0, 128, 128, 20],
};
const DEFAULT_STARTUP_CUE_MS = 0;
const STARTUP_CUE_INTENSITY = 26;
const MODE_6_EFFECTS: Array<[number, string]> = [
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

type DMXChannels = Record<number, number>;
type OscValue = string | number | boolean | null;

interface CliArgs {
  config: string;
  ui?: boolean;
  driver?: string;
  device?: string;
  serial?: string;
  fps?: string;
  channels?: string;
  [key: string]: string | boolean | undefined;
}

interface FixtureConfig {
  baseChannel: number;
  profile: string;
  channels: Record<string, number>;
}

interface BridgeConfig {
  osc: {
    host?: string;
    port?: number;
  };
  dmx: {
    universe?: string;
    driver?: string;
    device?: string;
    serial?: string;
    fps?: number;
    channels?: number;
  };
  profiles: Record<string, { channels?: number }>;
  fixtures: Record<string, FixtureConfig>;
  mappings: Record<string, {
    type?: 'direct' | 'range' | 'setmany' | 'rgb' | 'forward';
    fixture?: string;
    parameter?: string;
    input?: [number, number];
    target?: {
      host?: string;
      port?: number;
      address?: string;
    };
  }>;
}

interface DashboardState {
  startedAt?: number;
  oscHost?: string;
  oscPort?: number;
  universeName?: string;
  driver?: string;
  device?: string;
  serial?: string;
  fps?: number | string;
  channels?: number | string;
  status?: string;
  fixtureLines?: string[];
  lastAddress?: string;
  lastArgs?: string;
  lastDMX?: string;
}

interface DMXOutput {
  universe?: unknown;
  universeName: string;
  driver: string;
  update(channels: DMXChannels): void;
  close?: () => void;
}

interface Logger {
  log(message: string): void;
  error(message: string): void;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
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
    if (key === 'ui') {
      args.ui = true;
      continue;
    }
    if (key === 'no-ui') {
      args.ui = false;
      continue;
    }

    const value = argv[i + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`Missing value for --${key}`);
    }

    args[key] = value;
    i += 1;
  }

  return args;
}

class TerminalDashboard {
  private enabled: boolean;
  private lines: string[];
  private state: DashboardState;
  private commandHandler: ((command: string) => void) | null;
  private renderTimer: NodeJS.Timeout | null;

  constructor(enabled: boolean) {
    this.enabled = enabled;
    this.lines = [];
    this.state = {};
    this.commandHandler = null;
    this.renderTimer = null;
    this.render = this.render.bind(this);
  }

  start(initialState: DashboardState, commandHandler: (command: string) => void) {
    this.state = { ...initialState };
    this.commandHandler = commandHandler;

    if (!this.enabled) {
      return;
    }

    process.stdin.setEncoding('utf8');
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.on('data', (data) => {
      const key = data.toString();
      if (key === '\u0003') {
        this.commandHandler?.('quit');
        return;
      }

      const commands: Record<string, string> = {
        q: 'quit',
        r: 'restart',
        i: 'ready',
        b: 'blackout',
        h: 'help',
      };
      const command = commands[key.toLowerCase()];
      if (command) {
        this.commandHandler?.(command);
      }
    });

    this.renderTimer = setInterval(this.render, 500);
    this.render();
  }

  stop() {
    if (this.renderTimer) {
      clearInterval(this.renderTimer);
    }
    if (this.enabled && process.stdin.isTTY) {
      process.stdin.setRawMode(false);
    }
    if (this.enabled) {
      process.stdout.write('\x1b[?25h\x1b[2J\x1b[H');
    }
  }

  update(patch: Partial<DashboardState>) {
    this.state = { ...this.state, ...patch };
    this.render();
  }

  log(message: string) {
    const timestamp = new Date().toLocaleTimeString();
    this.lines.push(`${timestamp} ${message}`);
    this.lines = this.lines.slice(-8);
    if (!this.enabled) {
      console.log(message);
      return;
    }
    this.render();
  }

  error(message: string) {
    this.log(`ERROR: ${message}`);
  }

  render() {
    if (!this.enabled) {
      return;
    }

    const uptime = Math.floor((Date.now() - (this.state.startedAt || Date.now())) / 1000);
    const fixtureLines = this.state.fixtureLines && this.state.fixtureLines.length
      ? this.state.fixtureLines
      : ['No fixture activity yet'];
    const lines = [
      'POLY OSC -> DMX bridge',
      '======================',
      `OSC:      ${this.state.oscHost}:${this.state.oscPort}`,
      `DMX:      universe "${this.state.universeName}" / driver "${this.state.driver}"`,
      `Device:   ${this.state.device || this.state.serial || 'n/a'}`,
      `FPS:      ${this.state.fps || 'n/a'}     Channels: ${this.state.channels || 'n/a'}`,
      `Status:   ${this.state.status || 'starting'}     Uptime: ${uptime}s`,
      '',
      'Fixtures:',
      ...fixtureLines,
      '',
      'Commands: [i] ready pulsing white 1%  [b] blackout  [r] restart DMX  [q] quit  [h] help',
      '',
      `Last OSC: ${this.state.lastAddress || '-'} ${this.state.lastArgs || ''}`,
      `Last DMX: ${this.state.lastDMX || '-'}`,
      '',
      'Log:',
      ...this.lines,
    ];

    process.stdout.write(`\x1b[?25l\x1b[2J\x1b[H${lines.join('\n')}\n`);
  }
}

function loadConfig(configPath: string): BridgeConfig {
  const resolvedPath = path.resolve(configPath);
  return JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
}

function clampByte(value: number) {
  if (!Number.isFinite(value)) {
    throw new Error(`DMX value must be numeric, got: ${value}`);
  }

  return Math.max(0, Math.min(255, Math.round(value)));
}

function scaleValue(value: OscValue, inputRange: [number, number] = [0, 1]) {
  const numericValue = Number(value);
  const [min, max] = inputRange;
  const normalized = (numericValue - min) / (max - min);
  return clampByte(normalized * 255);
}

function getFixtureChannel(config: BridgeConfig, mapping: BridgeConfig['mappings'][string]) {
  if (!mapping.fixture || !mapping.parameter) {
    throw new Error('Fixture mappings require fixture and parameter');
  }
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

function createDMXUniverse(config: BridgeConfig, overrides: CliArgs, logger: Logger = console): DMXOutput {
  const dmx = new DMX();
  const universeName = config.dmx.universe || 'main';
  const driver = overrides.driver || config.dmx.driver || 'null';
  const device = overrides.device || config.dmx.device;

  if (driver === 'open-dmx-raw') {
    const raw = new OpenDMXRaw(device, { fps: overrides.fps || config.dmx.fps });
    raw.start();
    return {
      universe: raw,
      universeName,
      driver,
      update(channels: DMXChannels) {
        raw.update(channels);
      },
      close() {
        raw.close();
      },
    };
  }

  if (driver === 'open-dmx-ftdi') {
    const ftdi = new OpenDMXFtdiDriver({
      serial: overrides.serial || config.dmx.serial,
      fps: overrides.fps || config.dmx.fps,
      channels: overrides.channels || config.dmx.channels,
      log: (message) => logger.log(message),
      logError: (message) => logger.error(message),
    });
    return {
      universe: ftdi,
      universeName,
      driver,
      update(channels: DMXChannels) {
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
    update(channels: DMXChannels) {
      dmx.update(universeName, channels);
    },
  };
}

function getMode6FixtureBases(config: BridgeConfig) {
  return Object.values(config.fixtures)
    .filter((fixture) => fixture.channels.fxRun && fixture.channels.fxSelect)
    .map((fixture) => fixture.baseChannel);
}

function buildMode6PresetChannels(config: BridgeConfig, preset: typeof READY_PRESET, runValue = preset.run) {
  const channels: DMXChannels = {};
  for (const base of getMode6FixtureBases(config)) {
    channels[base] = 0;
    channels[base + 1] = 0;
    channels[base + 2] = 0;
    channels[base + 3] = 0;
    channels[base + 4] = 0;
    channels[base + 5] = 0;
    channels[base + 6] = 0;
  }

  return channels;
}

function buildStartupCueChannels(config: BridgeConfig) {
  const channels: DMXChannels = {};

  for (const fixture of Object.values(config.fixtures)) {
    const base = fixture.baseChannel;
    if (fixture.channels.fxRun && fixture.channels.fxSelect) {
      channels[base] = 0;
      channels[base + 1] = 0;
      channels[base + 2] = 0;
      channels[base + 3] = 0;
      channels[base + 4] = 0;
      channels[base + 5] = 0;
      channels[base + 6] = 0;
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
    if (fixture.channels.red) {
      channels[base + fixture.channels.red - 1] = 255;
    }
    if (fixture.channels.green) {
      channels[base + fixture.channels.green - 1] = 255;
    }
    if (fixture.channels.blue) {
      channels[base + fixture.channels.blue - 1] = 255;
    }
    if (fixture.channels.strobe) {
      channels[base + fixture.channels.strobe - 1] = 0;
    }
  }

  return channels;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getMode6EffectName(value: number) {
  const match = [...MODE_6_EFFECTS].reverse().find(([start]) => value >= start);
  return match ? match[1] : `FX ${value}`;
}

function renderBar(value: number, width = 12) {
  const filled = Math.round((Math.max(0, Math.min(255, value)) / 255) * width);
  return `${'#'.repeat(filled)}${'.'.repeat(width - filled)}`;
}

function dmxHueToDegrees(value: number) {
  return Math.max(1, Math.round((Math.max(0, Math.min(255, value)) / 255) * 359) + 1);
}

function summarizeFixtures(config: BridgeConfig, dmxState: number[]) {
  return Object.entries(config.fixtures).map(([id, fixture]) => {
    const base = fixture.baseChannel;
    const profile = config.profiles[fixture.profile];
    const label = id.replace('pt2c_', 'PT2c ');
    const channelRange = profile && profile.channels
      ? `${base}-${base + profile.channels - 1}`
      : `${base}+`;

    if (fixture.channels.fxSelect && fixture.channels.fxRun) {
      const intensity = dmxState[base - 1] || 0;
      const run = dmxState[base] || 0;
      const effect = dmxState[base + 1] || 0;
      const params = [
        dmxState[base + 2] || 0,
        dmxState[base + 3] || 0,
        dmxState[base + 4] || 0,
        dmxState[base + 5] || 0,
      ];
      const percent = Math.round((intensity / 255) * 100);
      const running = run >= 128 ? 'trigger' : 'loop';
      return `${label.padEnd(7)} ch ${channelRange.padEnd(5)} ${renderBar(intensity)} ${String(percent).padStart(3)}%  ${getMode6EffectName(effect).padEnd(12)} ${running}  p:${params.join('/')}`;
    }

    const intensity = dmxState[base - 1] || 0;
    const percent = Math.round((intensity / 255) * 100);
    if (fixture.channels.hue && fixture.channels.saturation) {
      const hue = dmxState[base + fixture.channels.hue - 2] || 0;
      const saturation = dmxState[base + fixture.channels.saturation - 2] || 0;
      const saturationPercent = Math.round((saturation / 255) * 100);
      const strobe = fixture.channels.strobe
        ? dmxState[base + fixture.channels.strobe - 2] || 0
        : 0;
      const strobeText = strobe >= 20 ? `strobe:${strobe}` : 'strobe:off';
      return `${label.padEnd(7)} ch ${channelRange.padEnd(5)} ${renderBar(intensity)} ${String(percent).padStart(3)}%  HSI hue:${String(dmxHueToDegrees(hue)).padStart(3)}deg sat:${String(saturationPercent).padStart(3)}% ${strobeText}`;
    }

    return `${label.padEnd(7)} ch ${channelRange.padEnd(5)} ${renderBar(intensity)} ${String(percent).padStart(3)}%  ${fixture.profile}`;
  });
}

function handleDirectMessage(args: OscValue[]) {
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

function handleRangeMessage(args: OscValue[]) {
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
  const channels: DMXChannels = {};
  for (let channel = startChannel; channel <= endChannel; channel += 1) {
    channels[channel] = value;
  }

  return channels;
}

function handleSetManyMessage(args: OscValue[]) {
  if (args.length < 2 || args.length % 2 !== 0) {
    throw new Error('Set-many DMX messages require channel/value pairs');
  }

  const channels: DMXChannels = {};
  for (let index = 0; index < args.length; index += 2) {
    const channel = Number(args[index]);
    if (!Number.isInteger(channel) || channel < 1 || channel > 512) {
      throw new Error(`Invalid DMX channel: ${args[index]}`);
    }

    channels[channel] = clampByte(Number(args[index + 1]));
  }

  return channels;
}

function handleRgbMessage(config: BridgeConfig, mapping: BridgeConfig['mappings'][string], args: OscValue[]) {
  if (!mapping.fixture) {
    throw new Error('RGB mappings require a fixture');
  }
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

function handleMappedMessage(config: BridgeConfig, address: string, args: OscValue[]) {
  const mapping = config.mappings[address];
  if (!mapping) {
    return null;
  }

  if (mapping.type === 'direct') {
    return handleDirectMessage(args);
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

function summarizeChannels(channels: DMXChannels) {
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

function shouldLogMessage(address: string) {
  return address !== '/dmx/setmany' && address !== '/1' && address !== '/5' && !address.match(/^\/L\d+$/) && !address.match(/^\/pt2c\/\d+\/rgb$/);
}

function numericArg(args: CliArgs, key: string, defaultValue: number) {
  const rawValue = args[key];
  if (rawValue === undefined || rawValue === false || rawValue === true) {
    return defaultValue;
  }
  const value = Number(rawValue);
  if (!Number.isFinite(value)) {
    throw new Error(`Expected numeric value for --${key}`);
  }
  return value;
}

function start() {
  const args = parseArgs(process.argv);
  const config = loadConfig(args.config);
  const oscHost = String(args['osc-host'] || config.osc.host || '127.0.0.1');
  const oscPort = Number(args['osc-port'] || config.osc.port || 9000);
  const startupCueMs = numericArg(args, 'startup-cue-ms', DEFAULT_STARTUP_CUE_MS);
  if (startupCueMs < 0) {
    throw new Error('--startup-cue-ms must be greater than or equal to 0');
  }
  const dashboard = new TerminalDashboard(args.ui !== false && process.stdout.isTTY && process.stdin.isTTY);
  let dmxOutput = createDMXUniverse(config, args, dashboard);
  const dmxState = new Array(Number(args.channels || config.dmx.channels || 512)).fill(0);
  let server: import('node-osc').Server | undefined;
  const forwardClients = new Map<string, any>();
  let shuttingDown = false;

  function applyDMXUpdate(channels: DMXChannels, label?: string) {
    dmxOutput.update(channels);
    for (const [channel, value] of Object.entries(channels)) {
      dmxState[Number(channel) - 1] = value;
    }
    dashboard.update({
      status: label || 'running',
      lastDMX: summarizeChannels(channels),
      fixtureLines: summarizeFixtures(config, dmxState),
    });
  }

  function setReadyState() {
    const startChannels = buildMode6PresetChannels(config, READY_PRESET, 255);
    applyDMXUpdate(startChannels, 'setting ready state');
    setTimeout(() => {
      if (!shuttingDown) {
        applyDMXUpdate(buildMode6PresetChannels(config, READY_PRESET, 0), 'ready: Mode 6 black');
      }
    }, 150);
  }

  function blackout() {
    const channels: DMXChannels = {};
    for (let channel = 1; channel <= dmxState.length; channel += 1) {
      channels[channel] = 0;
    }
    applyDMXUpdate(channels, 'blackout');
  }

  function restartDMX() {
    dashboard.log('Restarting DMX output');
    if (typeof dmxOutput.close === 'function') {
      dmxOutput.close();
    }
    dmxOutput = createDMXUniverse(config, args, dashboard);
    const channels: DMXChannels = {};
    dmxState.forEach((value, index) => {
      if (value) {
        channels[index + 1] = value;
      }
    });
    if (Object.keys(channels).length) {
      applyDMXUpdate(channels, 'DMX restarted; state restored');
    } else {
      dashboard.update({
        status: 'DMX restarted',
        fixtureLines: summarizeFixtures(config, dmxState),
      });
    }
  }

  dashboard.start({
    startedAt: Date.now(),
    oscHost,
    oscPort,
    universeName: dmxOutput.universeName,
    driver: dmxOutput.driver,
    device: args.device || config.dmx.device,
    serial: args.serial || config.dmx.serial,
    fps: args.fps || config.dmx.fps,
    channels: args.channels || config.dmx.channels,
    status: 'starting',
  }, (command) => {
    if (command === 'quit') {
      shutdown();
    } else if (command === 'restart') {
      restartDMX();
    } else if (command === 'ready') {
      setReadyState();
    } else if (command === 'blackout') {
      blackout();
    } else if (command === 'help') {
      dashboard.log('Commands: i=ready, b=blackout, r=restart DMX helper, q=quit');
    }
  });

  function startOscServer() {
    const oscServer = new osc.Server(oscPort, oscHost, () => {
      dashboard.log(`OSC listening on ${oscHost}:${oscPort}`);
      dashboard.log(`DMX universe "${dmxOutput.universeName}" using driver "${dmxOutput.driver}"`);
      dashboard.update({ status: 'running' });
    });
    server = oscServer;

    function forwardOscMessage(mapping: BridgeConfig['mappings'][string], fallbackAddress: string, messageArgs: OscValue[]) {
      const targetHost = mapping.target?.host || '127.0.0.1';
      const targetPort = Number(mapping.target?.port || 9101);
      const targetAddress = mapping.target?.address || fallbackAddress;
      const key = `${targetHost}:${targetPort}`;
      let client = forwardClients.get(key);
      if (!client) {
        client = new osc.Client(targetHost, targetPort);
        forwardClients.set(key, client);
      }
      client.send(targetAddress, ...messageArgs);
    }

    oscServer.on('message', (message) => {
      const [address, ...messageArgs] = message;

      try {
        const mapping = config.mappings[address];
        if (mapping?.type === 'forward') {
          forwardOscMessage(mapping, address, messageArgs);
          dashboard.update({
            status: 'running',
            lastAddress: address,
            lastArgs: JSON.stringify(messageArgs),
          });
          if (shouldLogMessage(address)) {
            dashboard.log(`${address} ${JSON.stringify(messageArgs)} -> forwarded to ${mapping.target?.address || address}`);
          }
          return;
        }

        const channels = handleMappedMessage(config, address, messageArgs);
        if (!channels) {
          if (shouldLogMessage(address)) {
            dashboard.log(`Ignoring unmapped OSC address: ${address}`);
          }
          return;
        }

        applyDMXUpdate(channels, 'running');
        dashboard.update({
          lastAddress: address,
          lastArgs: JSON.stringify(messageArgs),
        });
        if (shouldLogMessage(address)) {
          dashboard.log(`${address} ${JSON.stringify(messageArgs)} -> ${summarizeChannels(channels)}`);
        }
      } catch (error) {
        dashboard.error(`Failed to handle OSC message ${address}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  async function runStartupCue() {
    applyDMXUpdate(buildStartupCueChannels(config), 'startup cue: white');
    dashboard.log(`Startup cue: white for ${startupCueMs}ms before OSC listening`);
    await delay(startupCueMs);
    if (!shuttingDown) {
      startOscServer();
    }
  }

  if (startupCueMs > 0) {
    runStartupCue().catch((error) => {
      dashboard.error(`Startup cue failed: ${error instanceof Error ? error.message : String(error)}`);
      shutdown();
    });
  } else {
    startOscServer();
  }

  function shutdown() {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    dashboard.log('Shutting down DMX bridge');
    if (server) {
      server.close();
    }
    for (const client of forwardClients.values()) {
      client.close();
    }
    if (typeof dmxOutput.close === 'function') {
      dmxOutput.close();
    }
    dashboard.stop();
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();

export {};
