const { spawn } = require('child_process');
const path = require('path');

class OpenDmxFtdiDriver {
  constructor(options = {}) {
    if (!options.serial) {
      throw new Error('Open DMX FTDI driver requires a serial number');
    }

    const binary = options.binary || path.join(__dirname, '..', 'native', 'open-dmx-ftdi');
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
      this.logError(`open-dmx-ftdi exited code=${code} signal=${signal}`);
    });
  }

  update(channels) {
    const pairs = Object.entries(channels).flatMap(([channel, value]) => [channel, value]);
    this.child.stdin.write(`setmany ${pairs.join(' ')}\n`);
  }

  close() {
    if (!this.child.killed) {
      this.child.stdin.write('blackout\n');
      this.child.kill('SIGTERM');
    }
  }
}

module.exports = OpenDmxFtdiDriver;
