const osc = require('node-osc');

const listenHost = process.argv[2] || '127.0.0.1';
const listenPort = Number(process.argv[3] || 9101);
const dmxHost = process.argv[4] || '127.0.0.1';
const dmxPort = Number(process.argv[5] || 9000);
const base = Number(process.argv[6] || 15);
const stepCount = Number(process.argv[7] || 4);
const stepIntensity = Number(process.argv[8] || 0.03);
const minSaturation = Number(process.argv[9] || 200);
const seed = Number(process.argv[10] || 0);
const ignorePlayState = process.argv.includes('--ignore-play');
const transitionFrames = getNumberFlag('--transition-frames', 6);
const transitionIntervalMs = getNumberFlag('--transition-interval-ms', 40);
const startupCueMs = getNumberFlag('--startup-cue-ms', 0);
const diagnosticMode = getStringFlag('--diagnostic', '');
const blackStepNumbers = parseStepNumberSet(getStringFlag('--black-steps', ''));
const kickAddress = getStringFlag('--kick-address', '/kick');
const kickMemoryRate = getNumberFlag('--kick-memory-rate', 0);
const kickSilenceMs = getNumberFlag('--kick-silence-ms', 0);
const kickSampleMode = getEnvelopeSampleModeFlag('--kick-sample-mode', 'peak');
const percussionAddress = getStringFlag('--percussion-address', '/percussion');
const percussionSilenceMs = getNumberFlag('--percussion-silence-ms', 0);
const percussionSampleMode = getEnvelopeSampleModeFlag('--percussion-sample-mode', 'peak');
const percussionAccentAmount = getNumberFlag('--percussion-accent-amount', 0);
const percussionAccentDecay = getNumberFlag('--percussion-accent-decay', 0.55);
const percussionStepOneHueLockAmount = getNumberFlag('--percussion-step-one-hue-lock-amount', 0);
const parameterLockMemoryRate = getNumberFlag('--parameter-lock-memory-rate', kickMemoryRate);
const intensitySourceSwitchBeats = getNumberFlag('--intensity-source-switch-beats', 8);
const intensitySourceBlendRate = getNumberFlag('--intensity-source-blend-rate', 0.5);
const intensityNormalize = process.argv.includes('--intensity-normalize');
const lfoAddress = getStringFlag('--lfo-address', '/lfo/1');
const lfoHueAmount = getNumberFlag('--lfo-hue-amount', 0);
const lfoHueMemoryRate = getNumberFlag('--lfo-hue-memory-rate', kickMemoryRate);
const lfoSilenceMs = getNumberFlag('--lfo-silence-ms', 0);
const hsiRenderFps = getNumberFlag('--hsi-render-fps', 0);
const hsiIntensityAttackMs = getNumberFlag('--hsi-intensity-attack-ms', 35);
const hsiIntensityReleaseMs = getNumberFlag('--hsi-intensity-release-ms', 180);
const hsiHueSlewMs = getNumberFlag('--hsi-hue-slew-ms', 180);
const hsiSaturationSlewMs = getNumberFlag('--hsi-saturation-slew-ms', 120);
const hsiLiveAccentReleaseMs = getNumberFlag('--hsi-live-accent-release-ms', hsiIntensityReleaseMs);
const hsiBaseIntensityScale = getNumberFlag('--hsi-base-intensity-scale', 1);
const hsiLiveKickAmount = getNumberFlag('--hsi-live-kick-amount', 0);
const hsiLivePercussionAmount = getNumberFlag('--hsi-live-percussion-amount', percussionAccentAmount);
const mode6Bases = parsePositiveIntegerList(getStringFlag('--mode6-bases', ''));
const mode6ActiveStepNumbers = parseStepNumberSet(getStringFlag('--mode6-active-steps', ''));
const mode6Intensity = getNumberFlag('--mode6-intensity', 0.10);
const mode6MemoryRate = getNumberFlag('--mode6-memory-rate', kickMemoryRate);
const mode6FloorIntensity = getNumberFlag('--mode6-floor-intensity', 0.015);
const mode6AccentAmount = getNumberFlag('--mode6-accent-amount', 0.45);
const mode6PulseMin = getNumberFlag('--mode6-pulse-min', 38);
const mode6PulseMax = getNumberFlag('--mode6-pulse-max', 110);
const mode6RetriggerStepNumbers = parseStepNumberSet(getStringFlag('--mode6-retrigger-steps', '1'));
const mode6RetriggerMs = getNumberFlag('--mode6-retrigger-ms', 150);
const mode6StepEffects = parseStepEffectMap(getStringFlag('--mode6-step-effects', ''));
const mode6RandomStepChances = parseStepChanceMap(getStringFlag('--mode6-random-steps', ''));
const mode6RandomEffects = parseByteList(getStringFlag('--mode6-random-effects', '0,10,20,30,40,60,70,80'));
const mode6SimpleFirstHalf = process.argv.includes('--mode6-simple-first-half');
const mode6ForceBlack = process.argv.includes('--mode6-force-black');
const mode6SimpleEffect = getNumberFlag('--mode6-simple-effect', 70);
const mode6SimpleIntensity = getNumberFlag('--mode6-simple-intensity', mode6Intensity);
const MODE6_PULSING_SELECT = 50;
const MODE6_STATIC_PARAMS = [10, 0, 255, 0];
const MODE6_PRESET_PARAMS: Record<number, number[]> = {
  0: [80, 0, 0, 0],
  10: [101, 0, 80, 0],
  20: [10, 110, 0, 0],
  30: [10, 60, 0, 40],
  40: [0, 128, 120, 99],
  60: [80, 0, 0, 0],
  70: [255, 60, 0, 0],
  80: [80, 0, 0, 0],
};

const dmxClient = new osc.Client(dmxHost, dmxPort);
const mode6Random = mulberry32((seed ^ 0xB5297A4D) >>> 0);
let lastClockStep = -1;
let lastPlayState: boolean | null = null;
let lastSentStep: HsiStep | null = null;
let transitionId = 0;
let server;
let waitingForDownbeat = true;
let kickEnvelope = 0;
let kickPeakEnvelope = 0;
let kickEnvelopeSum = 0;
let kickEnvelopeCount = 0;
let hadKickEnvelopeSinceStep = false;
let lastKickEnvelopeAt = 0;
let percussionEnvelope = 0;
let percussionPeakEnvelope = 0;
let percussionEnvelopeSum = 0;
let percussionEnvelopeCount = 0;
let percussionAccent = 0;
let hadPercussionEnvelopeSinceStep = false;
let lastPercussionEnvelopeAt = 0;
let percussionMessagesSinceLoop = 0;
let kickMessagesSinceLoop = 0;
let lfoValue = 0.5;
let lastLfoValueAt = 0;
let lastSequencePosition = -1;
let intensitySourceBlend = 0;
let mode6RetriggerId = 0;
let currentMode6Select = MODE6_PULSING_SELECT;
let mode6BlackoutLatched = false;
let hsiRenderTimer: NodeJS.Timeout | null = null;
let activeHsiStep: HsiStep | null = null;
let renderedHsiStep: HsiStep | null = null;
let lastHsiRenderAt = 0;
let lastHsiPacket = '';
let hsiLiveKickEnvelope = 0;
let hsiLivePercussionEnvelope = 0;
const activeRandomMode6Effects = new Map<number, number>();
const hsiRendererEnabled = hsiRenderFps > 0;

function mulberry32(initialSeed) {
  let value = initialSeed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toDMXIntensity(value) {
  return clampByte(value * 255);
}

function clampUnit(value: number) {
  return Math.max(0, Math.min(1, value));
}

function lerp(from: number, to: number, amount: number) {
  return from + ((to - from) * amount);
}

function smoothingAmount(deltaMs: number, timeMs: number) {
  if (timeMs <= 0) {
    return 1;
  }
  return clampUnit(1 - Math.exp(-deltaMs / timeMs));
}

function sequenceInitialIntensity() {
  return kickMemoryRate > 0 ? 0 : stepIntensity;
}

function getNumberFlag(name: string, defaultValue: number) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return defaultValue;
  }

  const value = Number(process.argv[index + 1]);
  if (!Number.isFinite(value)) {
    throw new Error(`Expected numeric value after ${name}`);
  }

  return value;
}

function getStringFlag(name: string, defaultValue: string) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return defaultValue;
  }

  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`Expected value after ${name}`);
  }

  return value;
}

type EnvelopeSampleMode = 'peak' | 'latest' | 'average';

function getEnvelopeSampleModeFlag(name: string, defaultValue: EnvelopeSampleMode): EnvelopeSampleMode {
  const value = getStringFlag(name, defaultValue);
  if (value !== 'peak' && value !== 'latest' && value !== 'average') {
    throw new Error(`${name} must be "peak", "latest", or "average"`);
  }
  return value;
}

function parsePositiveIntegerList(value: string) {
  const values: number[] = [];
  if (!value) {
    return values;
  }

  for (const segment of value.split(',')) {
    const parsedValue = Number(segment.trim());
    if (!Number.isInteger(parsedValue) || parsedValue < 1) {
      throw new Error(`Expected ${value} to be a comma-separated list of positive integers`);
    }
    values.push(parsedValue);
  }

  return values;
}

function parseByteList(value: string) {
  const values: number[] = [];
  if (!value) {
    return values;
  }

  for (const segment of value.split(',')) {
    const parsedValue = Number(segment.trim());
    if (!Number.isInteger(parsedValue) || parsedValue < 0 || parsedValue > 255) {
      throw new Error(`Expected ${value} to be a comma-separated list of 0-255 integers`);
    }
    values.push(parsedValue);
  }

  return values;
}

function parseStepNumberSet(value: string) {
  return new Set(parsePositiveIntegerList(value));
}

function parseStepChanceMap(value: string) {
  const stepChances = new Map<number, number>();
  if (!value) {
    return stepChances;
  }

  for (const segment of value.split(',')) {
    const [stepSegment, chanceSegment] = segment.split(':');
    const step = Number(stepSegment?.trim());
    const chance = Number(chanceSegment?.trim());
    if (!Number.isInteger(step) || step < 1 || !Number.isFinite(chance) || chance < 0 || chance > 1) {
      throw new Error(`Expected ${value} to be a comma-separated list like 4:0.2,5:0.2`);
    }
    stepChances.set(step, chance);
  }

  return stepChances;
}

function parseStepEffectMap(value: string) {
  const stepEffects = new Map<number, number>();
  if (!value) {
    return stepEffects;
  }

  for (const segment of value.split(',')) {
    const [stepSegment, effectSegment] = segment.split(':');
    const step = Number(stepSegment?.trim());
    const effect = Number(effectSegment?.trim());
    if (!Number.isInteger(step) || step < 1 || !Number.isFinite(effect) || effect < 0 || effect > 255) {
      throw new Error(`Expected ${value} to be a comma-separated list like 1:10,5:80`);
    }
    stepEffects.set(step, Math.round(effect));
  }

  return stepEffects;
}

interface HsiStep {
  index: number;
  intensity: number;
  hue: number;
  saturation: number;
}

interface ParameterLock {
  name: string;
  source: 'percussion';
  sourceWindow: 'loopMax' | 'step';
  step: number;
  parameter: 'hue';
  amount: number;
  memoryRate: number;
}

function normalizeSteps(stepsToNormalize: HsiStep[]): HsiStep[] {
  return stepsToNormalize.map((step, index) => {
    if (blackStepNumbers.has(index + 1)) {
      return {
        ...step,
        intensity: 0,
        hue: 0,
        saturation: 0,
      };
    }

    return step;
  });
}

function createSteps(): HsiStep[] {
  const initialIntensity = sequenceInitialIntensity();

  if (diagnosticMode === 'fixed-hue') {
    const saturations = [200, 220, 240, 255];
    return normalizeSteps(Array.from({ length: stepCount }, (_, index) => ({
      index,
      intensity: initialIntensity,
      hue: 0,
      saturation: saturations[index % saturations.length],
    })));
  }

  if (diagnosticMode === 'fixed-color') {
    return normalizeSteps(Array.from({ length: stepCount }, (_, index) => ({
      index,
      intensity: initialIntensity,
      hue: 0,
      saturation: 255,
    })));
  }

  if (diagnosticMode === 'fixed-blue') {
    return normalizeSteps(Array.from({ length: stepCount }, (_, index) => ({
      index,
      intensity: initialIntensity,
      hue: 170,
      saturation: 255,
    })));
  }

  const random = mulberry32(seed);
  return normalizeSteps(Array.from({ length: stepCount }, (_, index) => ({
    index,
    intensity: initialIntensity,
    hue: clampByte(random() * 255),
    saturation: clampByte(minSaturation + (random() * (255 - minSaturation))),
  })));
}

const steps: HsiStep[] = createSteps();
const baseHues = steps.map((step) => step.hue);
const kickLoopSamples = new Array<number>(steps.length).fill(0);
const percussionLoopSamples = new Array<number>(steps.length).fill(0);
const lfoLoopSamples = new Array<number>(steps.length).fill(0.5);
const mode6Memory = new Array<number>(steps.length).fill(mode6FloorIntensity);
const parameterLocks: ParameterLock[] = [
  ...(percussionStepOneHueLockAmount > 0
    ? [{
      name: 'percussion-step-one-hue',
      source: 'percussion' as const,
      sourceWindow: 'loopMax' as const,
      step: 1,
      parameter: 'hue' as const,
      amount: percussionStepOneHueLockAmount,
      memoryRate: parameterLockMemoryRate,
    }]
    : []),
];

if (kickMemoryRate < 0 || kickMemoryRate > 1) {
  throw new Error('--kick-memory-rate must be between 0 and 1');
}

if (kickSilenceMs < 0) {
  throw new Error('--kick-silence-ms must be greater than or equal to 0');
}

if (startupCueMs < 0) {
  throw new Error('--startup-cue-ms must be greater than or equal to 0');
}

if (percussionSilenceMs < 0) {
  throw new Error('--percussion-silence-ms must be greater than or equal to 0');
}

if (percussionAccentAmount < 0 || percussionAccentAmount > 1) {
  throw new Error('--percussion-accent-amount must be between 0 and 1');
}

if (percussionAccentDecay < 0 || percussionAccentDecay > 1) {
  throw new Error('--percussion-accent-decay must be between 0 and 1');
}

if (percussionStepOneHueLockAmount < 0 || percussionStepOneHueLockAmount > 1) {
  throw new Error('--percussion-step-one-hue-lock-amount must be between 0 and 1');
}

if (parameterLockMemoryRate < 0 || parameterLockMemoryRate > 1) {
  throw new Error('--parameter-lock-memory-rate must be between 0 and 1');
}

if (intensitySourceSwitchBeats <= 0) {
  throw new Error('--intensity-source-switch-beats must be greater than 0');
}

if (intensitySourceBlendRate < 0 || intensitySourceBlendRate > 1) {
  throw new Error('--intensity-source-blend-rate must be between 0 and 1');
}

if (lfoHueAmount < 0 || lfoHueAmount > 1) {
  throw new Error('--lfo-hue-amount must be between 0 and 1');
}

if (lfoHueMemoryRate < 0 || lfoHueMemoryRate > 1) {
  throw new Error('--lfo-hue-memory-rate must be between 0 and 1');
}

if (lfoSilenceMs < 0) {
  throw new Error('--lfo-silence-ms must be greater than or equal to 0');
}

if (hsiRenderFps < 0) {
  throw new Error('--hsi-render-fps must be greater than or equal to 0');
}

if (hsiIntensityAttackMs < 0) {
  throw new Error('--hsi-intensity-attack-ms must be greater than or equal to 0');
}

if (hsiIntensityReleaseMs < 0) {
  throw new Error('--hsi-intensity-release-ms must be greater than or equal to 0');
}

if (hsiHueSlewMs < 0) {
  throw new Error('--hsi-hue-slew-ms must be greater than or equal to 0');
}

if (hsiSaturationSlewMs < 0) {
  throw new Error('--hsi-saturation-slew-ms must be greater than or equal to 0');
}

if (hsiLiveAccentReleaseMs < 0) {
  throw new Error('--hsi-live-accent-release-ms must be greater than or equal to 0');
}

if (hsiBaseIntensityScale < 0 || hsiBaseIntensityScale > 1) {
  throw new Error('--hsi-base-intensity-scale must be between 0 and 1');
}

if (hsiLiveKickAmount < 0 || hsiLiveKickAmount > 1) {
  throw new Error('--hsi-live-kick-amount must be between 0 and 1');
}

if (hsiLivePercussionAmount < 0 || hsiLivePercussionAmount > 1) {
  throw new Error('--hsi-live-percussion-amount must be between 0 and 1');
}

if (mode6Intensity < 0 || mode6Intensity > 1) {
  throw new Error('--mode6-intensity must be between 0 and 1');
}

if (mode6MemoryRate < 0 || mode6MemoryRate > 1) {
  throw new Error('--mode6-memory-rate must be between 0 and 1');
}

if (mode6FloorIntensity < 0 || mode6FloorIntensity > 1) {
  throw new Error('--mode6-floor-intensity must be between 0 and 1');
}

if (mode6FloorIntensity > mode6Intensity) {
  throw new Error('--mode6-floor-intensity must be less than or equal to --mode6-intensity');
}

if (mode6AccentAmount < 0 || mode6AccentAmount > 1) {
  throw new Error('--mode6-accent-amount must be between 0 and 1');
}

if (mode6PulseMin < 0 || mode6PulseMin > 255) {
  throw new Error('--mode6-pulse-min must be between 0 and 255');
}

if (mode6PulseMax < 0 || mode6PulseMax > 255) {
  throw new Error('--mode6-pulse-max must be between 0 and 255');
}

if (mode6PulseMin > mode6PulseMax) {
  throw new Error('--mode6-pulse-min must be less than or equal to --mode6-pulse-max');
}

if (mode6RetriggerMs < 0) {
  throw new Error('--mode6-retrigger-ms must be greater than or equal to 0');
}

if (mode6SimpleEffect < 0 || mode6SimpleEffect > 255) {
  throw new Error('--mode6-simple-effect must be between 0 and 255');
}

if (mode6SimpleIntensity < 0 || mode6SimpleIntensity > 1) {
  throw new Error('--mode6-simple-intensity must be between 0 and 1');
}

for (const step of mode6StepEffects.keys()) {
  if (step > stepCount) {
    throw new Error(`--mode6-step-effects contains step ${step}, but step count is ${stepCount}`);
  }
}

for (const step of mode6RandomStepChances.keys()) {
  if (step > stepCount) {
    throw new Error(`--mode6-random-steps contains step ${step}, but step count is ${stepCount}`);
  }
}

if (mode6RandomStepChances.size > 0 && mode6RandomEffects.length === 0) {
  throw new Error('--mode6-random-effects must include at least one effect when --mode6-random-steps is set');
}

function canMemorizeStep(step: HsiStep) {
  return !blackStepNumbers.has(step.index + 1);
}

function targetIntensitySourceBlend(beat: number) {
  const phase = Math.floor(beat / intensitySourceSwitchBeats) % 2;
  return phase === 0 ? 0 : 1;
}

function sourceLabel(blend: number) {
  if (blend <= 0.05) {
    return 'kick';
  }
  if (blend >= 0.95) {
    return 'percussion';
  }
  return 'mixed';
}

function normalizeSample(value: number, maxValue: number) {
  return maxValue > 0 ? clampUnit(value / maxValue) : 0;
}

function applyIntensityMemory(beat: number) {
  if (kickMemoryRate <= 0) {
    return;
  }

  const targetBlend = targetIntensitySourceBlend(beat);
  intensitySourceBlend = lerp(intensitySourceBlend, targetBlend, intensitySourceBlendRate);
  const kickMax = Math.max(...kickLoopSamples);
  const percussionMax = Math.max(...percussionLoopSamples);

  for (const step of steps) {
    if (!canMemorizeStep(step)) {
      continue;
    }

    const sampledKick = clampUnit(kickLoopSamples[step.index] ?? 0);
    const sampledPercussion = clampUnit(percussionLoopSamples[step.index] ?? 0);
    const effectiveKick = intensityNormalize ? normalizeSample(sampledKick, kickMax) : sampledKick;
    const effectivePercussion = intensityNormalize ? normalizeSample(sampledPercussion, percussionMax) : sampledPercussion;
    const sampledEnvelope = lerp(effectiveKick, effectivePercussion, intensitySourceBlend);
    const targetIntensity = stepIntensity * sampledEnvelope;
    step.intensity = lerp(step.intensity, targetIntensity, kickMemoryRate);
  }

  const memoryState = steps
    .map((step) => `${step.index + 1}:${Math.round(step.intensity * 255)}`)
    .join(' ');
  console.log(`Intensity memory learned loop source=${sourceLabel(intensitySourceBlend)} blend=${intensitySourceBlend.toFixed(2)} target=${sourceLabel(targetBlend)} kickMax=${kickMax.toFixed(2)} percussionMax=${percussionMax.toFixed(2)} kickMsgs=${kickMessagesSinceLoop} percussionMsgs=${percussionMessagesSinceLoop} -> ${memoryState}`);
  kickMessagesSinceLoop = 0;
  percussionMessagesSinceLoop = 0;
}

function applyLfoHueMemory() {
  if (lfoHueAmount <= 0 || lfoHueMemoryRate <= 0) {
    return;
  }

  for (const step of steps) {
    const sampledLfo = clampUnit(lfoLoopSamples[step.index] ?? 0.5);
    const centeredLfo = sampledLfo - 0.5;
    const hueOffset = centeredLfo * lfoHueAmount * 255;
    const targetHue = (baseHues[step.index] + hueOffset + 256) % 256;
    step.hue = interpolateHue(step.hue, targetHue, lfoHueMemoryRate);
  }

  const hueState = steps
    .map((step) => `${step.index + 1}:${step.hue}`)
    .join(' ');
  console.log(`LFO hue memory learned loop -> ${hueState}`);
}

function applyMode6Memory() {
  if (mode6Bases.length === 0 || mode6MemoryRate <= 0) {
    return;
  }

  for (const step of steps) {
    const sampledKick = clampUnit(kickLoopSamples[step.index] ?? 0);
    const sampledPercussion = clampUnit(percussionLoopSamples[step.index] ?? 0);
    const sampledEnvelope = Math.max(sampledKick, sampledPercussion);
    const targetIntensity = lerp(mode6FloorIntensity, mode6Intensity, sampledEnvelope);

    mode6Memory[step.index] = lerp(mode6Memory[step.index], targetIntensity, mode6MemoryRate);
  }

  const memoryState = mode6Memory
    .map((value, index) => `${index + 1}:${Math.round(value * 255)}`)
    .join(' ');
  console.log(`Mode 6 shared memory learned loop -> ${memoryState}`);
}

function sourceSampleForParameterLock(lock: ParameterLock, stepIndex: number) {
  if (lock.source === 'percussion') {
    if (lock.sourceWindow === 'loopMax') {
      return Math.max(...percussionLoopSamples);
    }
    return percussionLoopSamples[stepIndex] ?? 0;
  }

  return 0;
}

function applyParameterLocks() {
  if (parameterLocks.length === 0) {
    return;
  }

  const lockStates: string[] = [];
  for (const lock of parameterLocks) {
    const step = steps[lock.step - 1];
    if (!step) {
      continue;
    }

    const sourceValue = clampUnit(sourceSampleForParameterLock(lock, lock.step - 1));
    if (lock.parameter === 'hue') {
      const hueOffset = sourceValue * lock.amount * 255;
      const targetHue = (baseHues[step.index] + hueOffset) % 256;
      step.hue = interpolateHue(step.hue, targetHue, lock.memoryRate);
      lockStates.push(`${lock.name}:source=${sourceValue.toFixed(2)} step=${lock.step} hue=${step.hue}`);
    }
  }

  if (lockStates.length > 0) {
    console.log(`Parameter locks applied -> ${lockStates.join(' | ')}`);
  }
}

function hasActiveSignal(lastSeenAt: number, timeoutMs: number) {
  return timeoutMs > 0 && lastSeenAt > 0 && Date.now() - lastSeenAt <= timeoutMs;
}

function sampleEnvelope(
  mode: EnvelopeSampleMode,
  hadEnvelopeSinceStep: boolean,
  latestEnvelope: number,
  peakEnvelope: number,
  envelopeSum: number,
  envelopeCount: number,
  lastEnvelopeAt: number,
  timeoutMs: number,
) {
  if (hadEnvelopeSinceStep) {
    if (mode === 'average') {
      return envelopeCount > 0 ? envelopeSum / envelopeCount : latestEnvelope;
    }
    if (mode === 'latest') {
      return latestEnvelope;
    }
    return Math.max(latestEnvelope, peakEnvelope);
  }

  return hasActiveSignal(lastEnvelopeAt, timeoutMs) ? latestEnvelope : 0;
}

function recordKickSample(sequencePosition: number) {
  const hasRecentKickEnvelope = hasActiveSignal(lastKickEnvelopeAt, kickSilenceMs);
  kickLoopSamples[sequencePosition] = sampleEnvelope(
    kickSampleMode,
    hadKickEnvelopeSinceStep,
    kickEnvelope,
    kickPeakEnvelope,
    kickEnvelopeSum,
    kickEnvelopeCount,
    lastKickEnvelopeAt,
    kickSilenceMs,
  );
  kickPeakEnvelope = hasRecentKickEnvelope ? kickEnvelope : 0;
  kickEnvelopeSum = 0;
  kickEnvelopeCount = 0;
  hadKickEnvelopeSinceStep = false;
}

function recordPercussionSample(sequencePosition: number) {
  const hasRecentPercussionEnvelope = hasActiveSignal(lastPercussionEnvelopeAt, percussionSilenceMs);
  percussionLoopSamples[sequencePosition] = sampleEnvelope(
    percussionSampleMode,
    hadPercussionEnvelopeSinceStep,
    percussionEnvelope,
    percussionPeakEnvelope,
    percussionEnvelopeSum,
    percussionEnvelopeCount,
    lastPercussionEnvelopeAt,
    percussionSilenceMs,
  );
  percussionPeakEnvelope = hasRecentPercussionEnvelope ? percussionEnvelope : 0;
  percussionEnvelopeSum = 0;
  percussionEnvelopeCount = 0;
  hadPercussionEnvelopeSinceStep = false;
}

function recordLfoSample(sequencePosition: number) {
  const hasRecentLfoValue = hasActiveSignal(lastLfoValueAt, lfoSilenceMs);
  lfoLoopSamples[sequencePosition] = hasRecentLfoValue ? lfoValue : 0.5;
}

function hsiValuesFor(step: HsiStep) {
  const memoryIntensity = kickMemoryRate > 0 ? step.intensity : step.intensity * kickEnvelope;
  const outputIntensity = clampUnit(memoryIntensity + (percussionAccent * percussionAccentAmount * stepIntensity));
  return [
    base, toDMXIntensity(outputIntensity),
    base + 1, step.hue,
    base + 2, step.saturation,
  ];
}

function hsiTargetFor(step: HsiStep): HsiStep {
  const memoryIntensity = (kickMemoryRate > 0 ? step.intensity : step.intensity * kickEnvelope) * hsiBaseIntensityScale;
  const liveKickIntensity = hsiLiveKickEnvelope * hsiLiveKickAmount * stepIntensity;
  const livePercussionIntensity = hsiLivePercussionEnvelope * hsiLivePercussionAmount * stepIntensity;
  const outputIntensity = Math.min(stepIntensity, clampUnit(memoryIntensity + liveKickIntensity + livePercussionIntensity));

  return {
    index: step.index,
    intensity: outputIntensity,
    hue: step.hue,
    saturation: step.saturation,
  };
}

function hsiOnlyValuesFor(step: HsiStep) {
  return [
    base, toDMXIntensity(step.intensity),
    base + 1, step.hue,
    base + 2, step.saturation,
  ];
}

function decayHsiLiveEnvelopes(deltaMs: number) {
  const amount = smoothingAmount(deltaMs, hsiLiveAccentReleaseMs);
  hsiLiveKickEnvelope = lerp(hsiLiveKickEnvelope, 0, amount);
  hsiLivePercussionEnvelope = lerp(hsiLivePercussionEnvelope, 0, amount);
}

function mode6BlackoutValues() {
  return mode6Bases.flatMap((mode6Base) => [
    mode6Base, 0,
    mode6Base + 1, 0,
    mode6Base + 2, 0,
    mode6Base + 3, 0,
    mode6Base + 4, 0,
    mode6Base + 5, 0,
    mode6Base + 6, 0,
  ]);
}

function mode6RunValues(runValue: number) {
  return mode6Bases.flatMap((mode6Base) => [
    mode6Base + 1, runValue,
  ]);
}

function shouldRetriggerMode6(step: HsiStep) {
  if (mode6ForceBlack) {
    return false;
  }

  if (mode6SimpleFirstHalf) {
    return mode6Bases.length > 0 && step.index === 0;
  }

  return mode6Bases.length > 0
    && mode6RetriggerMs > 0
    && (mode6RetriggerStepNumbers.has(step.index + 1)
      || mode6StepEffects.has(step.index + 1)
      || activeRandomMode6Effects.has(step.index + 1));
}

function isMode6ActiveStep(step: HsiStep) {
  return mode6ActiveStepNumbers.size === 0
    || mode6ActiveStepNumbers.has(step.index + 1)
    || activeRandomMode6Effects.has(step.index + 1);
}

function chooseMode6RandomEffect() {
  const index = Math.floor(mode6Random() * mode6RandomEffects.length);
  return mode6RandomEffects[index] ?? MODE6_PULSING_SELECT;
}

function prepareMode6RandomStep(step: HsiStep) {
  const stepNumber = step.index + 1;
  activeRandomMode6Effects.delete(stepNumber);

  const chance = mode6RandomStepChances.get(stepNumber);
  if (chance === undefined) {
    return;
  }

  const roll = mode6Random();
  if (roll >= chance) {
    console.log(`Mode 6 random step ${stepNumber}: black roll=${roll.toFixed(2)} chance=${chance}`);
    return;
  }

  const effect = chooseMode6RandomEffect();
  activeRandomMode6Effects.set(stepNumber, effect);
  console.log(`Mode 6 random step ${stepNumber}: effect=${effect} roll=${roll.toFixed(2)} chance=${chance}`);
}

function mode6SelectForStep(step: HsiStep) {
  const stepEffect = mode6StepEffects.get(step.index + 1);
  if (stepEffect !== undefined) {
    currentMode6Select = stepEffect;
    return currentMode6Select;
  }

  const randomEffect = activeRandomMode6Effects.get(step.index + 1);
  if (randomEffect !== undefined) {
    currentMode6Select = randomEffect;
  }
  return currentMode6Select;
}

function mode6ParamsFor(select: number, pulseShape: number, hue: number): number[] {
  if (select === MODE6_PULSING_SELECT) {
    return [pulseShape, hue, MODE6_STATIC_PARAMS[2], MODE6_STATIC_PARAMS[3]];
  }

  return MODE6_PRESET_PARAMS[select] ?? [pulseShape, hue, MODE6_STATIC_PARAMS[2], MODE6_STATIC_PARAMS[3]];
}

function mode6SimpleFirstHalfValuesFor(step: HsiStep, runValue = 0) {
  const firstBase = mode6Bases[0];
  if (!firstBase) {
    return [];
  }

  const active = step.index < Math.ceil(steps.length / 2);
  const activeParams = mode6ParamsFor(mode6SimpleEffect, mode6PulseMax, 0);
  const values = [
    firstBase, active ? toDMXIntensity(mode6SimpleIntensity) : 0,
    firstBase + 1, active ? runValue : 0,
    firstBase + 2, mode6SimpleEffect,
    firstBase + 3, activeParams[0],
    firstBase + 4, activeParams[1],
    firstBase + 5, activeParams[2],
    firstBase + 6, activeParams[3],
  ];

  for (const mode6Base of mode6Bases.slice(1)) {
    values.push(
      mode6Base, 0,
      mode6Base + 1, 0,
      mode6Base + 2, mode6SimpleEffect,
      mode6Base + 3, activeParams[0],
      mode6Base + 4, activeParams[1],
      mode6Base + 5, activeParams[2],
      mode6Base + 6, activeParams[3],
    );
  }

  return values;
}

function mode6ValuesFor(step: HsiStep, runValue = 0) {
  if (mode6Bases.length === 0) {
    return [];
  }

  if (mode6ForceBlack) {
    return mode6BlackoutValues();
  }

  if (mode6SimpleFirstHalf) {
    return mode6SimpleFirstHalfValuesFor(step, runValue);
  }

  const isActiveStep = isMode6ActiveStep(step);
  if (!isActiveStep) {
    // PT2c Mode 6 FX latch internally; intensity/run zero alone can leave the previous FX engine moving.
    return mode6BlackoutLatched ? [] : mode6BlackoutValues();
  }

  const learnedIntensity = mode6MemoryRate > 0 ? mode6Memory[step.index] : mode6Intensity;
  const liveAccent = Math.max(kickEnvelope, percussionAccent) * mode6AccentAmount;
  const outputMode6Intensity = isActiveStep
    ? clampUnit(Math.max(mode6FloorIntensity, learnedIntensity) + (liveAccent * mode6Intensity))
    : mode6FloorIntensity;
  const lfoOffset = Math.round((lfoValue - 0.5) * 32);
  const mode6Hue = clampByte((step.hue + lfoOffset + 256) % 256);
  const pulseAmount = mode6Intensity > 0 ? clampUnit(outputMode6Intensity / mode6Intensity) : 0;
  const pulseShape = clampByte(lerp(mode6PulseMin, mode6PulseMax, pulseAmount));
  const mode6Select = mode6SelectForStep(step);
  const mode6Params = mode6ParamsFor(mode6Select, pulseShape, mode6Hue);

  return mode6Bases.flatMap((mode6Base) => {
    return [
      mode6Base, toDMXIntensity(outputMode6Intensity),
      mode6Base + 1, runValue,
      mode6Base + 2, mode6Select,
      mode6Base + 3, mode6Params[0],
      mode6Base + 4, mode6Params[1],
      mode6Base + 5, mode6Params[2],
      mode6Base + 6, mode6Params[3],
    ];
  });
}

function valuesFor(step: HsiStep, mode6RunValue = 0) {
  return [
    ...(hsiRendererEnabled ? [] : hsiValuesFor(step)),
    ...mode6ValuesFor(step, mode6RunValue),
  ];
}

function fixtureInitValues(step: HsiStep) {
  return [
    ...hsiValuesFor(step),
    base + 5, 0,
    ...mode6BlackoutValues(),
  ];
}

function sendDMXStep(step: HsiStep, mode6RunValue = 0) {
  const values = valuesFor(step, mode6RunValue);
  if (values.length === 0) {
    if (mode6Bases.length > 0 && !mode6ForceBlack && !mode6SimpleFirstHalf) {
      mode6BlackoutLatched = !isMode6ActiveStep(step);
    }
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    dmxClient.send('/dmx/setmany', ...values, () => {
      if (mode6Bases.length > 0 && !mode6ForceBlack && !mode6SimpleFirstHalf) {
        mode6BlackoutLatched = !isMode6ActiveStep(step);
      }
      resolve(undefined);
    });
  });
}

function sendFixtureInit(step: HsiStep) {
  return new Promise((resolve) => {
    dmxClient.send('/dmx/setmany', ...fixtureInitValues(step), resolve);
  });
}

function sendMode6RunValue(runValue: number) {
  return new Promise((resolve) => {
    dmxClient.send('/dmx/setmany', ...mode6RunValues(runValue), resolve);
  });
}

function sendMode6Blackout() {
  if (mode6Bases.length === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    dmxClient.send('/dmx/setmany', ...mode6BlackoutValues(), () => {
      mode6BlackoutLatched = true;
      resolve(undefined);
    });
  });
}

function sendRenderedHsi(step: HsiStep) {
  const values = hsiOnlyValuesFor(step);
  const packet = values.join(',');
  if (packet === lastHsiPacket) {
    return;
  }
  lastHsiPacket = packet;
  dmxClient.send('/dmx/setmany', ...values);
}

function sendHsiBlackout() {
  hsiLiveKickEnvelope = 0;
  hsiLivePercussionEnvelope = 0;
  renderedHsiStep = {
    index: activeHsiStep?.index ?? 0,
    intensity: 0,
    hue: 0,
    saturation: 0,
  };
  sendRenderedHsi(renderedHsiStep);
}

function isHsiRendererTransportHeld() {
  return !ignorePlayState && (lastPlayState === false || waitingForDownbeat);
}

function canApplyHsiLiveEnvelope() {
  return hsiRendererEnabled && Boolean(activeHsiStep) && !isHsiRendererTransportHeld();
}

function renderHsiFrame() {
  const now = Date.now();
  const deltaMs = lastHsiRenderAt > 0 ? Math.max(1, now - lastHsiRenderAt) : 1000 / hsiRenderFps;
  lastHsiRenderAt = now;

  if (!activeHsiStep || isHsiRendererTransportHeld()) {
    decayHsiLiveEnvelopes(deltaMs);
    return;
  }

  const target = hsiTargetFor(activeHsiStep);
  if (!renderedHsiStep) {
    renderedHsiStep = target;
    sendRenderedHsi(renderedHsiStep);
    decayHsiLiveEnvelopes(deltaMs);
    return;
  }

  const intensitySlewMs = target.intensity >= renderedHsiStep.intensity
    ? hsiIntensityAttackMs
    : hsiIntensityReleaseMs;
  renderedHsiStep = {
    index: target.index,
    intensity: lerp(renderedHsiStep.intensity, target.intensity, smoothingAmount(deltaMs, intensitySlewMs)),
    hue: interpolateHue(renderedHsiStep.hue, target.hue, smoothingAmount(deltaMs, hsiHueSlewMs)),
    saturation: clampByte(lerp(renderedHsiStep.saturation, target.saturation, smoothingAmount(deltaMs, hsiSaturationSlewMs))),
  };
  sendRenderedHsi(renderedHsiStep);
  decayHsiLiveEnvelopes(deltaMs);
}

function setActiveHsiStep(step: HsiStep) {
  activeHsiStep = step;
  if (hsiRendererEnabled) {
    renderHsiFrame();
  }
}

function startHsiRenderer() {
  if (!hsiRendererEnabled || hsiRenderTimer) {
    return;
  }
  const intervalMs = Math.max(1, Math.round(1000 / hsiRenderFps));
  hsiRenderTimer = setInterval(renderHsiFrame, intervalMs);
}

function stopHsiRenderer() {
  if (!hsiRenderTimer) {
    return;
  }
  clearInterval(hsiRenderTimer);
  hsiRenderTimer = null;
}

function cancelMode6RunReset() {
  mode6RetriggerId += 1;
}

function scheduleMode6RunReset() {
  if (mode6ForceBlack || mode6SimpleFirstHalf) {
    return;
  }

  const currentRetriggerId = ++mode6RetriggerId;
  setTimeout(() => {
    if (currentRetriggerId !== mode6RetriggerId) {
      return;
    }
    void sendMode6RunValue(0);
  }, mode6RetriggerMs);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendStartupCue() {
  const cue = {
    index: 0,
    intensity: stepIntensity,
    hue: 0,
    saturation: 0,
  };
  await sendFixtureInit(cue);
  setActiveHsiStep(cue);
  lastSentStep = cue;
}

function interpolateHue(from: number, to: number, progress: number) {
  const delta = ((((to - from) % 256) + 384) % 256) - 128;
  return clampByte((from + (delta * progress) + 256) % 256);
}

function interpolateStep(from: HsiStep, to: HsiStep, progress: number): HsiStep {
  return {
    index: to.index,
    intensity: to.intensity,
    hue: interpolateHue(from.hue, to.hue, progress),
    saturation: clampByte(from.saturation + ((to.saturation - from.saturation) * progress)),
  };
}

async function transitionToStep(step: HsiStep, mode6RunValue = 0) {
  const currentTransitionId = ++transitionId;
  if (hsiRendererEnabled) {
    setActiveHsiStep(step);
    await sendDMXStep(step, mode6RunValue);
    lastSentStep = step;
    return;
  }

  if (!lastSentStep || transitionFrames <= 1 || transitionIntervalMs <= 0) {
    await sendDMXStep(step, mode6RunValue);
    lastSentStep = step;
    return;
  }

  for (let frame = 1; frame <= transitionFrames; frame += 1) {
    if (currentTransitionId !== transitionId) {
      return;
    }

    const progress = frame / transitionFrames;
    const interpolated = interpolateStep(lastSentStep, step, progress);
    await sendDMXStep(interpolated, frame === transitionFrames ? mode6RunValue : 0);
    if (frame < transitionFrames) {
      await new Promise((resolve) => setTimeout(resolve, transitionIntervalMs));
    }
  }

  lastSentStep = step;
}

console.log(`Clocked HSI sequencer listening on ${listenHost}:${listenPort}`);
console.log(`DMX target ${dmxHost}:${dmxPort} base=${base} steps=${stepCount} intensity=${Math.round(stepIntensity * 100)}% minSat=${minSaturation} seed=${seed}`);
console.log(`Kick envelope ${kickAddress} ${kickMemoryRate > 0 ? 'learns HSI intensity memory' : 'scales HSI intensity live'}`);
console.log(`Intensity memory ${kickMemoryRate > 0 ? `enabled rate=${kickMemoryRate}; live output scale disabled` : 'disabled'}`);
console.log(`Kick sample mode=${kickSampleMode} stale timeout=${kickSilenceMs > 0 ? `${kickSilenceMs}ms` : 'disabled'}`);
console.log(`Percussion envelope ${percussionAddress} sample mode=${percussionSampleMode} stale timeout=${percussionSilenceMs > 0 ? `${percussionSilenceMs}ms` : 'disabled'}`);
console.log(`Percussion live accent amount=${percussionAccentAmount} decay=${percussionAccentDecay}`);
console.log(`Parameter locks ${parameterLocks.length > 0 ? parameterLocks.map((lock) => `${lock.name} step=${lock.step} ${lock.parameter} amount=${lock.amount} rate=${lock.memoryRate}`).join('; ') : 'none'}`);
console.log(`Intensity source switch every ${intensitySourceSwitchBeats} beats blendRate=${intensitySourceBlendRate} normalize=${intensityNormalize ? 'on' : 'off'}`);
console.log(`LFO hue ${lfoHueAmount > 0 ? `enabled address=${lfoAddress} amount=${lfoHueAmount} memoryRate=${lfoHueMemoryRate}` : 'disabled'}`);
console.log(`LFO stale timeout ${lfoSilenceMs > 0 ? `${lfoSilenceMs}ms` : 'disabled'}`);
console.log(`HSI renderer ${hsiRendererEnabled ? `enabled fps=${hsiRenderFps} intensity attack/release=${hsiIntensityAttackMs}/${hsiIntensityReleaseMs}ms hue=${hsiHueSlewMs}ms sat=${hsiSaturationSlewMs}ms baseScale=${hsiBaseIntensityScale} live kick=${hsiLiveKickAmount} percussion=${hsiLivePercussionAmount} release=${hsiLiveAccentReleaseMs}ms` : 'disabled; HSI sends on clock steps'}`);
console.log(`Diagnostic mode ${diagnosticMode || 'off'}`);
console.log(`Transport gate ${ignorePlayState ? 'disabled; advancing even while stopped' : 'enabled; holding while stopped'}`);
console.log(`Color slew ${transitionFrames} frames every ${transitionIntervalMs}ms`);
console.log(`Startup cue ${startupCueMs > 0 ? `white for ${startupCueMs}ms before clock listening` : 'disabled'}`);
console.log(`Black steps ${blackStepNumbers.size > 0 ? Array.from(blackStepNumbers).sort((a, b) => a - b).join(',') : 'none'}`);
console.log(`Mode 6 bases ${mode6Bases.length > 0 ? mode6Bases.join(',') : 'none'}${mode6ForceBlack ? ' forced black' : mode6SimpleFirstHalf ? ` simple first-half effect=${mode6SimpleEffect} intensity=${Math.round(mode6SimpleIntensity * 100)}%` : ` shared intensity=${Math.round(mode6Intensity * 100)}% floor=${Math.round(mode6FloorIntensity * 100)}% memoryRate=${mode6MemoryRate} accent=${mode6AccentAmount} pulse=${mode6PulseMin}-${mode6PulseMax}`}`);
console.log(`Mode 6 retrigger ${mode6ForceBlack ? 'disabled by force-black' : mode6SimpleFirstHalf ? 'clock-step only; no timer reset' : mode6RetriggerStepNumbers.size > 0 ? `steps=${Array.from(mode6RetriggerStepNumbers).sort((a, b) => a - b).join(',')} hold=${mode6RetriggerMs}ms` : 'disabled'}`);
console.log(`Mode 6 step effects ${mode6StepEffects.size > 0 ? Array.from(mode6StepEffects.entries()).map(([step, effect]) => `${step}:${effect}`).join(',') : 'none'}`);
console.log(`Mode 6 random steps ${mode6RandomStepChances.size > 0 ? Array.from(mode6RandomStepChances.entries()).map(([step, chance]) => `${step}:${Math.round(chance * 100)}%`).join(',') : 'none'} effects=${mode6RandomEffects.join(',') || 'none'}`);
console.log('Mode 6 inactive steps send one blackout, then leave fixtures untouched until the next active step');
for (const step of steps) {
  console.log(`Step ${step.index + 1}: intensity=${Math.round(step.intensity * 100)}% hue=${step.hue} saturation=${step.saturation}`);
}

async function startListening() {
  if (startupCueMs > 0) {
    await sendStartupCue();
    await delay(startupCueMs);
  }

  server = new osc.Server(listenPort, listenHost, () => {
    console.log('Waiting for /clock/step messages');
  });
  startHsiRenderer();

  server.on('message', async (message) => {
    const [address, stepArg, stepsArg, beatArg, barArg, bpmArg, playArg] = message;
    if (address === kickAddress) {
      const nextEnvelope = Number(stepArg);
      if (Number.isFinite(nextEnvelope)) {
        kickEnvelope = clampUnit(nextEnvelope);
        kickPeakEnvelope = Math.max(kickPeakEnvelope, kickEnvelope);
        kickEnvelopeSum += kickEnvelope;
        kickEnvelopeCount += 1;
        hadKickEnvelopeSinceStep = true;
        kickMessagesSinceLoop += 1;
        lastKickEnvelopeAt = Date.now();
        if (canApplyHsiLiveEnvelope()) {
          hsiLiveKickEnvelope = Math.max(hsiLiveKickEnvelope, kickEnvelope);
        }
      }
      return;
    }

    if (address === percussionAddress) {
      const nextEnvelope = Number(stepArg);
      if (Number.isFinite(nextEnvelope)) {
        percussionEnvelope = clampUnit(nextEnvelope);
        percussionPeakEnvelope = Math.max(percussionPeakEnvelope, percussionEnvelope);
        percussionEnvelopeSum += percussionEnvelope;
        percussionEnvelopeCount += 1;
        percussionAccent = Math.max(percussionAccent, percussionEnvelope);
        hadPercussionEnvelopeSinceStep = true;
        percussionMessagesSinceLoop += 1;
        lastPercussionEnvelopeAt = Date.now();
        if (canApplyHsiLiveEnvelope()) {
          hsiLivePercussionEnvelope = Math.max(hsiLivePercussionEnvelope, percussionEnvelope);
        }
      }
      return;
    }

    if (address === lfoAddress) {
      const nextLfoValue = Number(stepArg);
      if (Number.isFinite(nextLfoValue)) {
        lfoValue = clampUnit(nextLfoValue);
        lastLfoValueAt = Date.now();
      }
      return;
    }

    if (address !== '/clock/step') {
      return;
    }
    const isPlaying = playArg !== 0;
    if (isPlaying !== lastPlayState) {
      if (isPlaying && !ignorePlayState) {
        waitingForDownbeat = true;
        lastClockStep = -1;
        lastSequencePosition = -1;
        console.log('Clock transport play; waiting for step 1 downbeat');
      }
      if (!isPlaying) {
        waitingForDownbeat = true;
        lastSequencePosition = -1;
        cancelMode6RunReset();
        await Promise.all([
          sendMode6Blackout(),
          Promise.resolve(sendHsiBlackout()),
        ]);
      }
      lastPlayState = isPlaying;
      console.log(`Clock transport ${isPlaying ? 'play' : 'stop'}`);
    }
    if (!ignorePlayState && !isPlaying) {
      return;
    }

    const clockStep = Number(stepArg);
    if (!Number.isInteger(clockStep) || clockStep === lastClockStep) {
      return;
    }
    if (!ignorePlayState && waitingForDownbeat && clockStep !== 0) {
      return;
    }

    waitingForDownbeat = false;
    lastClockStep = clockStep;
    const sequencePosition = clockStep % steps.length;
    const isNewLoop = lastSequencePosition !== -1 && sequencePosition === 0 && lastSequencePosition !== 0;
    const beat = Number(beatArg);
    if (isNewLoop) {
      applyIntensityMemory(Number.isFinite(beat) ? beat : 0);
      applyLfoHueMemory();
      applyParameterLocks();
      applyMode6Memory();
    }
    lastSequencePosition = sequencePosition;
    percussionAccent *= percussionAccentDecay;
    recordKickSample(sequencePosition);
    recordPercussionSample(sequencePosition);
    recordLfoSample(sequencePosition);

    const step = steps[sequencePosition];
    if (!step) {
      return;
    }
    prepareMode6RandomStep(step);
    const isActiveMode6Step = isMode6ActiveStep(step);
    const shouldRetrigger = shouldRetriggerMode6(step);
    if (!isActiveMode6Step) {
      cancelMode6RunReset();
    }
    await transitionToStep(step, shouldRetrigger ? 255 : 0);
    if (shouldRetrigger) {
      scheduleMode6RunReset();
    }
    console.log(`DMX step=${step.index + 1}/${steps.length} beat=${Number(beatArg).toFixed(3)} bar=${barArg} bpm=${Number(bpmArg).toFixed(2)}`);
  });
}

startListening().catch((error) => {
  console.error(error);
  shutdown();
});

function shutdown() {
  stopHsiRenderer();
  if (server) {
    server.close();
  }
  dmxClient.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export {};
