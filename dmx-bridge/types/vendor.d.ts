declare module 'dmx' {
  type DmxChannels = Record<number, number>;

  interface DmxUniverse {
    dev?: {
      on(event: 'error', listener: (error: NodeJS.ErrnoException) => void): void;
      on(event: 'close', listener: () => void): void;
    };
  }

  class DMX {
    addUniverse(name: string, driver: string, device?: string): DmxUniverse;
    update(name: string, channels: DmxChannels): void;
  }

  export = DMX;
}

declare module 'node-osc' {
  type OscArgument = string | number | boolean | null;
  type OscMessage = [string, ...OscArgument[]];

  class Client {
    constructor(host: string, port: number);
    send(address: string, ...args: [...OscArgument[], (() => void)?]): void;
    close(): void;
  }

  class Server {
    constructor(port: number, host: string, callback?: () => void);
    on(event: 'message', listener: (message: OscMessage) => void): void;
    close(): void;
  }

  export { Client, Server, OscArgument, OscMessage };
}

declare module 'abletonlink' {
  class AbletonLink {
    quantum: number;
    isLinkEnable: boolean;
    isPlayStateSync: boolean;
    enable?: () => void;
    enablePlayStateSync?: () => void;
    startUpdate(intervalMs: number, callback: (beat: number, phase: number, bpm: number, playState?: boolean) => void): void;
    stopUpdate(): void;
  }

  export = AbletonLink;
}
