import DMX from 'dmx';
import type { DmxChannels, DmxOutput } from '../common/dmx';
import type { Logger } from '../common/logger';
import { OpenDmxFtdiDriver } from '../drivers/open-dmx-ftdi';
import { OpenDmxRawDriver } from '../drivers/open-dmx-raw';
import type { BridgeArgs } from './args';
import type { BridgeConfig } from './types';

export function createDmxOutput(config: BridgeConfig, overrides: BridgeArgs, logger: Logger): DmxOutput {
  const universeName = config.dmx.universe || 'main';
  const driver = overrides.driver || config.dmx.driver || 'null';
  const device = overrides.device || config.dmx.device;
  const serial = overrides.serial || config.dmx.serial;
  const fps = overrides.fps ?? config.dmx.fps;
  const channels = overrides.channels ?? config.dmx.channels;

  if (driver === 'open-dmx-raw') {
    const raw = new OpenDmxRawDriver({ device: device!, fps, logger });
    return wrap(universeName, driver, raw.update.bind(raw), raw.close.bind(raw));
  }

  if (driver === 'open-dmx-ftdi') {
    const ftdi = new OpenDmxFtdiDriver({ serial: serial!, fps, channels, logger });
    return wrap(universeName, driver, ftdi.update.bind(ftdi), ftdi.close.bind(ftdi));
  }

  const dmx = new DMX();
  const universe = dmx.addUniverse(universeName, driver, device);
  if (universe?.dev && typeof universe.dev.on === 'function') {
    universe.dev.on('error', (error: NodeJS.ErrnoException) => {
      logger.error(`DMX serial error: ${error.code || error.name}: ${error.message}`);
    });
    universe.dev.on('close', () => {
      logger.error('DMX serial port closed');
    });
  }
  return wrap(universeName, driver,
    (next: DmxChannels) => dmx.update(universeName, next),
    () => {/* node-dmx has no public close */ });
}

function wrap(universeName: string, driver: string, update: (next: DmxChannels) => void, close: () => void): DmxOutput {
  return {
    universeName,
    driver,
    update,
    close,
  };
}
