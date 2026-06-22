import { Client, Server, type OscArgument } from 'node-osc';
import type { DmxChannels, DmxOutput } from './common/dmx';
import { createLogger, type Logger } from './common/logger';
import { parseBridgeArgs, loadBridgeConfig, type BridgeArgs } from './bridge/args';
import { TerminalDashboard } from './bridge/terminal-dashboard';
import { createDmxOutput } from './bridge/dmx-output';
import { DmxStateStore } from './bridge/dmx-state';
import { buildBlackoutChannels, buildMode6BlackoutChannels, buildStartupCueChannels } from './bridge/cues';
import { buildHandlers, resolveMapping } from './bridge/handlers';
import { shouldLogMessage, summarizeChannels, summarizeFixtures } from './bridge/formatter';
import type { BridgeConfig, MappingConfig } from './bridge/types';

const READY_FLASH_MS = 150;

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class BridgeRuntime {
  private readonly handlers: ReturnType<typeof buildHandlers>;
  private readonly dmxState: DmxStateStore;
  private readonly forwardClients = new Map<string, Client>();
  private readonly oscHost: string;
  private readonly oscPort: number;
  private dmxOutput: DmxOutput;
  private server?: Server;
  private shuttingDown = false;

  constructor(
    private readonly args: BridgeArgs,
    private readonly config: BridgeConfig,
    private readonly dashboard: TerminalDashboard,
    private readonly logger: Logger,
  ) {
    this.handlers = buildHandlers(config);
    this.oscHost = String(args.oscHost ?? config.osc.host ?? '127.0.0.1');
    this.oscPort = Number(args.oscPort ?? config.osc.port ?? 9000);
    this.dmxState = new DmxStateStore(Number(args.channels ?? config.dmx.channels ?? 512));
    this.dmxOutput = createDmxOutput(config, args, logger);
  }

  async start() {
    this.dashboard.start({
      startedAt: Date.now(),
      oscHost: this.oscHost,
      oscPort: this.oscPort,
      universeName: this.dmxOutput.universeName,
      driver: this.dmxOutput.driver,
      device: this.args.device || this.config.dmx.device,
      serial: this.args.serial || this.config.dmx.serial,
      fps: this.args.fps ?? this.config.dmx.fps,
      channels: this.args.channels ?? this.config.dmx.channels,
      status: 'starting',
    }, (command) => this.handleDashboardCommand(command));

    const startupCueMs = this.args.startupCueMs ?? 0;
    if (startupCueMs > 0) {
      this.applyUpdate(buildStartupCueChannels(this.config), 'startup cue: white');
      this.dashboard.log(`Startup cue: white for ${startupCueMs}ms before OSC listening`);
      await delay(startupCueMs);
    }
    if (this.shuttingDown) {
      return;
    }
    this.startOscServer();
  }

  shutdown() {
    if (this.shuttingDown) {
      return;
    }
    this.shuttingDown = true;
    this.dashboard.log('Shutting down DMX bridge');
    this.server?.close();
    for (const client of this.forwardClients.values()) {
      client.close();
    }
    this.dmxOutput.close();
    this.dashboard.stop();
    process.exit(0);
  }

  private handleDashboardCommand(command: string) {
    switch (command) {
      case 'quit': this.shutdown(); break;
      case 'restart': this.restartDmx(); break;
      case 'ready': this.setReadyState(); break;
      case 'blackout': this.applyUpdate(buildBlackoutChannels(this.dmxState.length), 'blackout'); break;
      case 'help': this.dashboard.log('Commands: i=ready, b=blackout, r=restart DMX helper, q=quit'); break;
      default: break;
    }
  }

  private applyUpdate(channels: DmxChannels, label?: string) {
    this.dmxState.apply(channels);
    this.dmxOutput.update(channels);
    this.dashboard.update({
      status: label || 'running',
      lastDMX: summarizeChannels(channels),
      fixtureLines: summarizeFixtures(this.config, this.dmxState.values),
    });
  }

  private setReadyState() {
    const blackout = buildMode6BlackoutChannels(this.config);
    this.applyUpdate(blackout, 'setting ready state');
    setTimeout(() => {
      if (!this.shuttingDown) {
        this.applyUpdate(buildMode6BlackoutChannels(this.config), 'ready: Mode 6 black');
      }
    }, READY_FLASH_MS);
  }

  private restartDmx() {
    this.dashboard.log('Restarting DMX output');
    this.dmxOutput.close();
    this.dmxOutput = createDmxOutput(this.config, this.args, this.logger);
    const channels: DmxChannels = this.dmxState.nonZeroChannels();
    if (Object.keys(channels).length) {
      this.applyUpdate(channels, 'DMX restarted; state restored');
    } else {
      this.dashboard.update({
        status: 'DMX restarted',
        fixtureLines: summarizeFixtures(this.config, this.dmxState.values),
      });
    }
  }

  private startOscServer() {
    const server = new Server(this.oscPort, this.oscHost, () => {
      this.dashboard.log(`OSC listening on ${this.oscHost}:${this.oscPort}`);
      this.dashboard.log(`DMX universe "${this.dmxOutput.universeName}" using driver "${this.dmxOutput.driver}"`);
      this.dashboard.update({ status: 'running' });
    });
    this.server = server;
    server.on('message', (message) => {
      const [address, ...args] = message;
      this.handleOscMessage(address, args);
    });
  }

  private handleOscMessage(address: string, args: OscArgument[]) {
    try {
      const mapping = this.config.mappings[address];
      if (mapping?.type === 'forward') {
        this.forwardOscMessage(mapping, address, args);
        this.dashboard.update({ status: 'running', lastAddress: address, lastArgs: JSON.stringify(args) });
        if (shouldLogMessage(address)) {
          this.dashboard.log(`${address} ${JSON.stringify(args)} -> forwarded to ${mapping.target?.address || address}`);
        }
        return;
      }
      const channels = resolveMapping(this.handlers, this.config, address, args);
      if (!channels) {
        if (shouldLogMessage(address)) {
          this.dashboard.log(`Ignoring unmapped OSC address: ${address}`);
        }
        return;
      }
      this.applyUpdate(channels, 'running');
      this.dashboard.update({ lastAddress: address, lastArgs: JSON.stringify(args) });
      if (shouldLogMessage(address)) {
        this.dashboard.log(`${address} ${JSON.stringify(args)} -> ${summarizeChannels(channels)}`);
      }
    } catch (error) {
      this.dashboard.error(`Failed to handle OSC message ${address}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private forwardOscMessage(mapping: MappingConfig, fallbackAddress: string, args: OscArgument[]) {
    const targetHost = mapping.target?.host || '127.0.0.1';
    const targetPort = Number(mapping.target?.port || 9101);
    const targetAddress = mapping.target?.address || fallbackAddress;
    const key = `${targetHost}:${targetPort}`;
    let client = this.forwardClients.get(key);
    if (!client) {
      client = new Client(targetHost, targetPort);
      this.forwardClients.set(key, client);
    }
    client.send(targetAddress, ...args);
  }
}

function main() {
  const args = parseBridgeArgs();
  const config = loadBridgeConfig(args.configPath);
  const dashboardEnabled = args.ui !== false && process.stdout.isTTY && process.stdin.isTTY;
  const dashboard = new TerminalDashboard(dashboardEnabled);
  const logger = createLogger({
    sinkInfo: (message) => dashboard.log(message),
    sinkError: (message) => dashboard.error(message),
  });
  const runtime = new BridgeRuntime(args, config, dashboard, logger);

  process.on('SIGINT', () => runtime.shutdown());
  process.on('SIGTERM', () => runtime.shutdown());

  runtime.start().catch((error) => {
    dashboard.error(`Bridge failed to start: ${error instanceof Error ? error.message : String(error)}`);
    runtime.shutdown();
  });
}

main();
