const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

type DmxChannels = Record<number, number>;

interface OpenDmxFtdiDriverOptions {
  serial: string;
  binary?: string;
  fps?: number | string;
  channels?: number | string;
  log?: (message: string) => void;
  logError?: (message: string) => void;
}

class OpenDmxFtdiDriver {
  private child: import('child_process').ChildProcessByStdio<import('stream').Writable, import('stream').Readable, import('stream').Readable>;
  private log: (message: string) => void;
  private logError: (message: string) => void;
  private closing = false;
  private helperExited = false;

  constructor(options: OpenDmxFtdiDriverOptions) {
    if (!options.serial) {
      throw new Error('Open DMX FTDI driver requires a serial number');
    }

    const binary = options.binary || resolveNativeBinary();
    this.log = options.log || ((message) => process.stdout.write(`${message}\n`));
    this.logError = options.logError || ((message) => process.stderr.write(`${message}\n`));
    this.child = spawn(binary, [
      '--serial', options.serial,
      '--stdin',
      '--fps', String(options.fps || 30),
      '--channels', String(options.channels || 512),
    ], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.child.stdout.on('data', (data) => {
      const text = data.toString();
      for (const line of text.split('\n')) {
        if (!line || line.startsWith('set ') || line.startsWith('setmany ') || line.startsWith('range ')) {
          continue;
        }
        this.log(`[open-dmx-ftdi] ${line}`);
      }
    });

    this.child.stderr.on('data', (data) => {
      for (const line of data.toString().split('\n')) {
        if (line) {
          this.logError(`[open-dmx-ftdi] ${line}`);
        }
      }
    });

    this.child.on('exit', (code, signal) => {
      this.helperExited = true;
      this.logError(`open-dmx-ftdi exited code=${code} signal=${signal}`);
      if (!this.closing) {
        this.logError('open-dmx-ftdi helper died unexpectedly; exiting bridge so the supervisor can restart it');
        process.exitCode = 1;
        setImmediate(() => process.exit(1));
      }
    });

    this.child.on('error', (error: NodeJS.ErrnoException) => {
      this.logError(`open-dmx-ftdi failed to start: ${error.code || error.name}: ${error.message}`);
      if (!this.closing) {
        process.exitCode = 1;
        setImmediate(() => process.exit(1));
      }
    });
  }

  update(channels: DmxChannels) {
    if (this.helperExited) {
      this.logError('open-dmx-ftdi helper is not running; dropping DMX update');
      return;
    }
    const pairs = Object.entries(channels).flatMap(([channel, value]) => [channel, value]);
    const ok = this.child.stdin.write(`setmany ${pairs.join(' ')}\n`);
    if (!ok) {
      this.logError('open-dmx-ftdi stdin backpressure; DMX commands are being produced faster than the helper can consume them');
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
    path.resolve(__dirname, '..', 'native', 'open-dmx-ftdi'),
    path.resolve(__dirname, '..', '..', 'native', 'open-dmx-ftdi'),
  ];
  const binary = candidates.find((candidate: string) => fs.existsSync(candidate));
  if (!binary) {
    throw new Error(`Unable to find native/open-dmx-ftdi. Tried: ${candidates.join(', ')}`);
  }
  return binary;
}

module.exports = OpenDmxFtdiDriver;

export {};
