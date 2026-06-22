import { Client } from 'node-osc';
import { dmxPatchToOscArgs, type DmxPatch } from '../../src/common/dmx';

const DMX_OUT_ADDRESS = '/dmx/setmany';

export class DmxBus {
  private readonly client: Client;

  constructor(host: string, port: number) {
    this.client = new Client(host, port);
  }

  send(patch: DmxPatch): void {
    if (patch.length === 0) {
      return;
    }
    this.client.send(DMX_OUT_ADDRESS, ...dmxPatchToOscArgs(patch));
  }

  sendAndWait(patch: DmxPatch): Promise<void> {
    if (patch.length === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.client.send(DMX_OUT_ADDRESS, ...dmxPatchToOscArgs(patch), () => resolve());
    });
  }

  close(): void {
    this.client.close();
  }
}
