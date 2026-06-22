import type { DmxChannel, DmxChannels, DmxValue } from '../common/dmx';

export class DmxStateStore {
  private readonly state: DmxValue[];

  constructor(totalChannels: number) {
    if (!Number.isInteger(totalChannels) || totalChannels < 1) {
      throw new Error(`DMX channel count must be a positive integer, got: ${totalChannels}`);
    }
    this.state = new Array(totalChannels).fill(0);
  }

  get length() {
    return this.state.length;
  }

  get values(): readonly DmxValue[] {
    return this.state;
  }

  apply(channels: DmxChannels) {
    const entries = Object.entries(channels).map(([rawChannel, value]) => [Number(rawChannel), value] as const);
    for (const [channel, value] of entries) {
      this.assertChannel(channel);
      this.assertValue(value, channel);
    }
    for (const [channel, value] of entries) {
      this.state[channel - 1] = value;
    }
  }

  nonZeroChannels(): DmxChannels {
    const channels: DmxChannels = {};
    this.state.forEach((value, index) => {
      if (value) {
        channels[index + 1] = value;
      }
    });
    return channels;
  }

  private assertChannel(channel: DmxChannel) {
    if (!Number.isInteger(channel) || channel < 1 || channel > this.state.length) {
      throw new Error(`DMX channel ${channel} is outside configured universe size ${this.state.length}`);
    }
  }

  private assertValue(value: DmxValue, channel: DmxChannel) {
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new Error(`DMX channel ${channel} value must be a 0-255 integer, got: ${value}`);
    }
  }
}
