import { spawn, type ChildProcessByStdio } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { Readable, Writable } from 'stream';
import type { DmxChannels, DmxDriver } from '../common/dmx';
import type { Logger } from '../common/logger';

export interface OpenDmxFtdiOptions {
  serial: string;
  binary?: string;
  fps?: number;
  channels?: number;
  logger?: Logger;
}

type HelperProcess = ChildProcessByStdio<Writable, Readable, Readable>;

export class OpenDmxFtdiDriver implements DmxDriver {
  readonly name = 'open-dmx-ftdi';
  private readonly child: HelperProcess;
  private readonly logger?: Logger;
  private closing = false;
  private helperExited = false;

  constructor(options: OpenDmxFtdiOptions) {
    if (!options.serial) {
      throw new Error('Open DMX FTDI driver requires a serial number');
    }
    this.logger = options.logger;
    const binary = options.binary ?? resolveNativeBinary();

    this.child = spawn(binary, [
      '--serial', options.serial,
      '--stdin',
      '--fps', String(options.fps ?? 30),
      '--channels', String(options.channels ?? 512),
    ], { stdio: ['pipe', 'pipe', 'pipe'] });

    this.child.stdout.on('data', (data: Buffer) => {
      for (const line of data.toString().split('\n')) {
        if (!line || line.startsWith('set ') || line.startsWith('setmany ') || line.startsWith('range ')) {
          continue;
        }
        this.logger?.info(`[open-dmx-ftdi] ${line}`);
      }
    });

    this.child.stderr.on('data', (data: Buffer) => {
      for (const line of data.toString().split('\n')) {
        if (line) {
          this.logger?.error(`[open-dmx-ftdi] ${line}`);
        }
      }
    });

    this.child.on('exit', (code, signal) => {
      this.helperExited = true;
      this.logger?.error(`open-dmx-ftdi exited code=${code} signal=${signal}`);
      if (!this.closing) {
        this.logger?.error('open-dmx-ftdi helper died unexpectedly; exiting bridge so the supervisor can restart it');
        process.exitCode = 1;
        setImmediate(() => process.exit(1));
      }
    });

    this.child.on('error', (error: NodeJS.ErrnoException) => {
      this.logger?.error(`open-dmx-ftdi failed to start: ${error.code || error.name}: ${error.message}`);
      if (!this.closing) {
        process.exitCode = 1;
        setImmediate(() => process.exit(1));
      }
    });
  }

  update(channels: DmxChannels) {
    if (this.helperExited) {
      this.logger?.error('open-dmx-ftdi helper is not running; dropping DMX update');
      return;
    }
    const pairs: Array<string | number> = [];
    for (const [channel, value] of Object.entries(channels)) {
      pairs.push(channel, value);
    }
    const ok = this.child.stdin.write(`setmany ${pairs.join(' ')}\n`);
    if (!ok) {
      this.logger?.warn('open-dmx-ftdi stdin backpressure; DMX commands produced faster than helper can consume');
    }
  }

  close() {
    this.closing = true;
    if (!this.child.killed) {
      this.child.kill('SIGTERM');
    }
  }
}

function resolveNativeBinary(): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'native', 'open-dmx-ftdi'),
    path.resolve(__dirname, '..', '..', '..', 'native', 'open-dmx-ftdi'),
  ];
  const binary = candidates.find((candidate) => fs.existsSync(candidate));
  if (!binary) {
    throw new Error(`Unable to find native/open-dmx-ftdi. Tried: ${candidates.join(', ')}`);
  }
  return binary;
}
