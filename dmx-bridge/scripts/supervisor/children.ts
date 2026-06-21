import type { BridgeRuntimeConfig, ChildName, ClockConfig, DMXVariantConfig, ManagedChild, SequencerConfig } from './types';

function numberList(values: number[] | undefined): string | undefined {
  return values && values.length > 0 ? values.join(',') : undefined;
}

function pushFlag(args: string[], flag: string, value: string | number | undefined) {
  if (value !== undefined && value !== '') {
    args.push(flag, String(value));
  }
}

function buildClockArgs(clock: ClockConfig): string[] {
  const args = [
    'exec',
    'tsx',
    'scripts/link-clock-to-osc.ts',
    clock.host,
    String(clock.port),
    String(clock.bpm),
    String(clock.steps),
  ];
  if (clock.mode === 'internal') {
    args.push('internal');
  }
  return args;
}

function buildBridgeArgs(bridge: BridgeRuntimeConfig): string[] {
  const args = [
    'exec',
    'tsx',
    'src/index.ts',
    '--driver',
    bridge.driver,
    '--config',
    bridge.config,
    '--fps',
    String(bridge.fps),
    '--osc-host',
    bridge.oscHost,
    '--osc-port',
    String(bridge.oscPort),
    '--no-ui',
  ];
  pushFlag(args, '--serial', bridge.serial);
  pushFlag(args, '--device', bridge.device);
  pushFlag(args, '--startup-cue-ms', bridge.startupCueMs);
  return args;
}

function buildSequencerArgs(sequencer: SequencerConfig): string[] {
  const args = [
    'exec',
    'tsx',
    'scripts/clocked-hsi-sequencer.ts',
    sequencer.listenHost,
    String(sequencer.listenPort),
    sequencer.dmxHost,
    String(sequencer.dmxPort),
    String(sequencer.base),
    String(sequencer.steps),
    String(sequencer.intensity),
    String(sequencer.minSaturation),
    String(sequencer.seed),
  ];

  pushFlag(args, '--transition-frames', sequencer.transitionFrames);
  pushFlag(args, '--transition-interval-ms', sequencer.transitionIntervalMs);
  pushFlag(args, '--startup-cue-ms', sequencer.startupCueMs);
  pushFlag(args, '--diagnostic', sequencer.diagnostic);
  pushFlag(args, '--black-steps', numberList(sequencer.blackSteps));
  pushFlag(args, '--mode6-bases', numberList(sequencer.mode6Bases));
  pushFlag(args, '--mode6-active-steps', numberList(sequencer.mode6ActiveSteps));
  pushFlag(args, '--mode6-intensity', sequencer.mode6Intensity);
  pushFlag(args, '--mode6-memory-rate', sequencer.mode6MemoryRate);
  pushFlag(args, '--mode6-floor-intensity', sequencer.mode6FloorIntensity);
  pushFlag(args, '--mode6-accent-amount', sequencer.mode6AccentAmount);
  pushFlag(args, '--mode6-pulse-min', sequencer.mode6PulseMin);
  pushFlag(args, '--mode6-pulse-max', sequencer.mode6PulseMax);
  pushFlag(args, '--mode6-retrigger-steps', numberList(sequencer.mode6RetriggerSteps));
  pushFlag(args, '--mode6-retrigger-ms', sequencer.mode6RetriggerMs);
  pushFlag(args, '--mode6-step-effects', sequencer.mode6StepEffects);
  pushFlag(args, '--mode6-random-steps', sequencer.mode6RandomSteps);
  pushFlag(args, '--mode6-random-effects', numberList(sequencer.mode6RandomEffects));
  if (sequencer.mode6SimpleFirstHalf) {
    args.push('--mode6-simple-first-half');
  }
  if (sequencer.mode6ForceBlack) {
    args.push('--mode6-force-black');
  }
  pushFlag(args, '--mode6-simple-effect', sequencer.mode6SimpleEffect);
  pushFlag(args, '--mode6-simple-intensity', sequencer.mode6SimpleIntensity);
  pushFlag(args, '--kick-address', sequencer.kickAddress);
  pushFlag(args, '--kick-memory-rate', sequencer.kickMemoryRate);
  pushFlag(args, '--kick-silence-ms', sequencer.kickSilenceMs);
  pushFlag(args, '--kick-sample-mode', sequencer.kickSampleMode);
  pushFlag(args, '--percussion-address', sequencer.percussionAddress);
  pushFlag(args, '--percussion-silence-ms', sequencer.percussionSilenceMs);
  pushFlag(args, '--percussion-sample-mode', sequencer.percussionSampleMode);
  pushFlag(args, '--percussion-accent-amount', sequencer.percussionAccentAmount);
  pushFlag(args, '--percussion-accent-decay', sequencer.percussionAccentDecay);
  pushFlag(args, '--percussion-step-one-hue-lock-amount', sequencer.percussionStepOneHueLockAmount);
  pushFlag(args, '--parameter-lock-memory-rate', sequencer.parameterLockMemoryRate);
  pushFlag(args, '--intensity-source-switch-beats', sequencer.intensitySourceSwitchBeats);
  pushFlag(args, '--intensity-source-blend-rate', sequencer.intensitySourceBlendRate);
  if (sequencer.intensityNormalize) {
    args.push('--intensity-normalize');
  }
  pushFlag(args, '--lfo-address', sequencer.lfoAddress);
  pushFlag(args, '--lfo-hue-amount', sequencer.lfoHueAmount);
  pushFlag(args, '--lfo-hue-memory-rate', sequencer.lfoHueMemoryRate);
  pushFlag(args, '--lfo-silence-ms', sequencer.lfoSilenceMs);
  pushFlag(args, '--hsi-render-fps', sequencer.hsiRenderFps);
  pushFlag(args, '--hsi-intensity-attack-ms', sequencer.hsiIntensityAttackMs);
  pushFlag(args, '--hsi-intensity-release-ms', sequencer.hsiIntensityReleaseMs);
  pushFlag(args, '--hsi-hue-slew-ms', sequencer.hsiHueSlewMs);
  pushFlag(args, '--hsi-saturation-slew-ms', sequencer.hsiSaturationSlewMs);
  pushFlag(args, '--hsi-live-accent-release-ms', sequencer.hsiLiveAccentReleaseMs);
  pushFlag(args, '--hsi-base-intensity-scale', sequencer.hsiBaseIntensityScale);
  pushFlag(args, '--hsi-live-kick-amount', sequencer.hsiLiveKickAmount);
  pushFlag(args, '--hsi-live-percussion-amount', sequencer.hsiLivePercussionAmount);
  if (sequencer.ignorePlay) {
    args.push('--ignore-play');
  }

  return args;
}

export function createManagedChildren(variant: DMXVariantConfig): ManagedChild[] {
  return [
    createChild('clock', buildClockArgs(variant.clock), []),
    createChild('bridge', buildBridgeArgs(variant.bridge), []),
    createChild('sequencer', buildSequencerArgs(variant.sequencer), variant.sequencer.quietPatterns ?? []),
  ];
}

function createChild(name: ChildName, args: string[], quietPatterns: string[]): ManagedChild {
  return {
    name,
    command: 'pnpm',
    args,
    quietPatterns: quietPatterns.map((pattern) => new RegExp(pattern)),
    status: 'stopped',
    restarts: 0,
    lastLines: [],
  };
}
