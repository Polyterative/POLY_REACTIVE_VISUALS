import { SerialPort } from 'serialport';
import type { DmxChannels, DmxDriver } from '../common/dmx';
import type { Logger } from '../common/logger';

export interface OpenDmxRawOptions {
  device: string;
  fps?: number;
  logger?: Logger;
}

export class OpenDmxRawDriver implements DmxDriver {
  readonly name = 'open-dmx-raw';
  private readonly port: SerialPort;
  private readonly frame = Buffer.alloc(513, 0);
  private readonly intervalMs: number;
  private readonly device: string;
  private readonly logger?: Logger;
  private ready = false;
  private writing = false;
  private timer?: NodeJS.Timeout;

  constructor(options: OpenDmxRawOptions) {
    if (!options.device) {
      throw new Error('Open DMX Raw driver requires a serial device path');
    }
    this.device = options.device;
    this.logger = options.logger;
    this.intervalMs = Math.round(1000 / (options.fps ?? 30));

    this.port = new SerialPort({
      path: options.device,
      baudRate: 250000,
      dataBits: 8,
      stopBits: 2,
      parity: 'none',
      autoOpen: false,
    });

    this.port.on('error', (error) => {
      const serialError = error as NodeJS.ErrnoException;
      this.logger?.error(`Open DMX serial error: ${serialError.code || serialError.name}: ${serialError.message}`);
    });
    this.port.on('close', () => {
      this.ready = false;
      this.logger?.warn('Open DMX serial port closed');
    });

    this.open();
  }

  update(channels: DmxChannels) {
    for (const [channel, value] of Object.entries(channels)) {
      const index = Number(channel);
      if (Number.isInteger(index) && index >= 1 && index <= 512) {
        this.frame[index] = value;
      }
    }
  }

  close() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.port.isOpen) {
      this.port.close();
    }
  }

  private open() {
    this.port.open((error) => {
      if (error) {
        this.logger?.error(`Failed to open ${this.device}: ${error.message}`);
        return;
      }
      this.ready = true;
      this.timer = setInterval(() => this.sendFrame(), this.intervalMs);
      this.logger?.info(`Open DMX Raw serial opened on ${this.device} at ${this.intervalMs}ms/frame`);
    });
  }

  private sendFrame() {
    if (!this.ready || this.writing || !this.port.writable) {
      return;
    }
    this.writing = true;
    this.port.set({ brk: true }, (breakError) => {
      if (breakError) {
        this.writing = false;
        this.logger?.error(`Failed to set DMX break: ${breakError.message}`);
        return;
      }
      setTimeout(() => {
        this.port.set({ brk: false }, (markError) => {
          if (markError) {
            this.writing = false;
            this.logger?.error(`Failed to clear DMX break: ${markError.message}`);
            return;
          }
          setTimeout(() => {
            this.port.write(this.frame, (writeError) => {
              if (writeError) {
                this.writing = false;
                this.logger?.error(`Failed to write DMX frame: ${writeError.message}`);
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
}
