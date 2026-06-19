const { SerialPort } = require('serialport');

class OpenDmxRaw {
  constructor(device, options = {}) {
    if (!device) {
      throw new Error('Open DMX Raw driver requires a serial device path');
    }

    this.device = device;
    this.frame = Buffer.alloc(513, 0);
    this.intervalMs = Math.round(1000 / Number(options.fps || 30));
    this.ready = false;
    this.writing = false;

    this.port = new SerialPort({
      path: device,
      baudRate: 250000,
      dataBits: 8,
      stopBits: 2,
      parity: 'none',
      autoOpen: false,
    });

    this.port.on('error', (error) => {
      console.error(`Open DMX serial error: ${error.code || error.name}: ${error.message}`);
    });

    this.port.on('close', () => {
      this.ready = false;
      console.error('Open DMX serial port closed');
    });
  }

  start() {
    this.port.open((error) => {
      if (error) {
        console.error(`Failed to open ${this.device}: ${error.message}`);
        return;
      }

      this.ready = true;
      this.timer = setInterval(() => this.sendFrame(), this.intervalMs);
      console.log(`Open DMX Raw serial opened on ${this.device} at ${this.intervalMs}ms/frame`);
    });
  }

  update(channels) {
    for (const [channel, value] of Object.entries(channels)) {
      const index = Number(channel);
      if (Number.isInteger(index) && index >= 1 && index <= 512) {
        this.frame[index] = value;
      }
    }
  }

  sendFrame() {
    if (!this.ready || this.writing || !this.port.writable) {
      return;
    }

    this.writing = true;
    this.port.set({ brk: true }, (breakError) => {
      if (breakError) {
        this.writing = false;
        console.error(`Failed to set DMX break: ${breakError.message}`);
        return;
      }

      setTimeout(() => {
        this.port.set({ brk: false }, (markError) => {
          if (markError) {
            this.writing = false;
            console.error(`Failed to clear DMX break: ${markError.message}`);
            return;
          }

          setTimeout(() => {
            this.port.write(this.frame, (writeError) => {
              if (writeError) {
                this.writing = false;
                console.error(`Failed to write DMX frame: ${writeError.message}`);
                return;
              }

              this.port.drain(() => {
                this.writing = false;
              });
            });
          }, 1);
        });
      }, 1);
    });
  }

  close() {
    if (this.timer) {
      clearInterval(this.timer);
    }

    if (this.port.isOpen) {
      this.port.close();
    }
  }
}

module.exports = OpenDmxRaw;
