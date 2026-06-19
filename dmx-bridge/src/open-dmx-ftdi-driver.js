const { spawn } = require('child_process');
const path = require('path');

class OpenDmxFtdiDriver {
  constructor(options = {}) {
    if (!options.serial) {
      throw new Error('Open DMX FTDI driver requires a serial number');
    }

    const binary = options.binary || path.join(__dirname, '..', 'native', 'open-dmx-ftdi');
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
        process.stdout.write(`[open-dmx-ftdi] ${line}\n`);
      }
    });

    this.child.stderr.on('data', (data) => {
      process.stderr.write(`[open-dmx-ftdi] ${data}`);
    });

    this.child.on('exit', (code, signal) => {
      console.error(`open-dmx-ftdi exited code=${code} signal=${signal}`);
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
