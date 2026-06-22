export type MappingType = 'direct' | 'range' | 'setmany' | 'rgb' | 'forward';

export interface FixtureConfig {
  baseChannel: number;
  profile: string;
  channels: Record<string, number>;
}

export interface ProfileConfig {
  name?: string;
  channels?: number;
  layout?: Record<string, string>;
}

export interface MappingConfig {
  type?: MappingType;
  fixture?: string;
  parameter?: string;
  input?: [number, number];
  target?: {
    host?: string;
    port?: number;
    address?: string;
  };
}

export interface BridgeConfig {
  osc: {
    host?: string;
    port?: number;
  };
  dmx: {
    universe?: string;
    driver?: string;
    device?: string;
    serial?: string;
    fps?: number;
    channels?: number;
  };
  profiles: Record<string, ProfileConfig>;
  fixtures: Record<string, FixtureConfig>;
  mappings: Record<string, MappingConfig>;
}
