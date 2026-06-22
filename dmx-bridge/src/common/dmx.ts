export type DmxChannel = number;
export type DmxValue = number;
export type DmxChannels = Record<DmxChannel, DmxValue>;
export type DmxPatchEntry = readonly [channel: DmxChannel, value: DmxValue];
export type DmxPatch = readonly DmxPatchEntry[];

export function dmxBlock(baseChannel: DmxChannel, values: readonly DmxValue[]): DmxPatch {
  return values.map((value, offset) => [baseChannel + offset, value] as const);
}

export function mergeDmxPatches(...patches: readonly DmxPatch[]): DmxPatch {
  return patches.flat();
}

export function dmxPatchToOscArgs(patch: DmxPatch): number[] {
  return patch.flatMap(([channel, value]) => [channel, value]);
}

export function dmxPatchToChannels(patch: DmxPatch): DmxChannels {
  const channels: DmxChannels = {};
  for (const [channel, value] of patch) {
    channels[channel] = value;
  }
  return channels;
}

export function channelsToDmxPatch(channels: DmxChannels): DmxPatch {
  return Object.entries(channels).map(([channel, value]) => [Number(channel), value] as const);
}

export interface DmxDriver {
  readonly name: string;
  update(channels: DmxChannels): void;
  close?(): void;
}

export interface DmxOutput {
  readonly universeName: string;
  readonly driver: string;
  update(channels: DmxChannels): void;
  close(): void;
}
