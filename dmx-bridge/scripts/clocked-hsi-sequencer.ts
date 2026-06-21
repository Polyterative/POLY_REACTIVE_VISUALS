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
const STARTUP_CUE_MS = 1000;
const diagnosticMode = getStringFlag('--diagnostic', '');
const blackStepNumbers = parseStepNumberSet(getStringFlag('--black-steps', ''));
const kickAddress = getStringFlag('--kick-address', '/kick');
const mode6Bases = parsePositiveIntegerList(getStringFlag('--mode6-bases', ''));
const mode6ActiveStepNumbers = parseStepNumberSet(getStringFlag('--mode6-active-steps', ''));
const mode6Intensity = getNumberFlag('--mode6-intensity', 0.10);
const MODE6_PULSING_SELECT = 50;
const MODE6_STATIC_PARAMS = [10, 0, 255, 0];

const dmxClient = new osc.Client(dmxHost, dmxPort);
let lastClockStep = -1;
let lastPlayState: boolean | null = null;
let lastSentStep: HsiStep | null = null;
let transitionId = 0;
let server;
let waitingForDownbeat = true;
let kickEnvelope = 1;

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

function toDmxIntensity(value) {
  return clampByte(value * 255);
}

function clampUnit(value: number) {
  return Math.max(0, Math.min(1, value));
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

function parseStepNumberSet(value: string) {
  return new Set(parsePositiveIntegerList(value));
}

interface HsiStep {
  index: number;
  intensity: number;
  hue: number;
  saturation: number;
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

    if (index === stepsToNormalize.length - 1) {
      return {
        ...step,
        hue: 0,
        saturation: 0,
      };
    }

    return step;
  });
}

function createSteps(): HsiStep[] {
  if (diagnosticMode === 'fixed-hue') {
    const saturations = [200, 220, 240, 255];
    return normalizeSteps(Array.from({ length: stepCount }, (_, index) => ({
      index,
      intensity: stepIntensity,
      hue: 0,
      saturation: saturations[index % saturations.length],
    })));
  }

  if (diagnosticMode === 'fixed-color') {
    return normalizeSteps(Array.from({ length: stepCount }, (_, index) => ({
      index,
      intensity: stepIntensity,
      hue: 0,
      saturation: 255,
    })));
  }

  const random = mulberry32(seed);
  return normalizeSteps(Array.from({ length: stepCount }, (_, index) => ({
    index,
    intensity: stepIntensity,
    hue: clampByte(random() * 255),
    saturation: clampByte(minSaturation + (random() * (255 - minSaturation))),
  })));
}

const steps: HsiStep[] = createSteps();

function hsiValuesFor(step: HsiStep) {
  return [
    base, toDmxIntensity(step.intensity * kickEnvelope),
    base + 1, step.hue,
    base + 2, step.saturation,
  ];
}

function mode6BlackoutValues() {
  return mode6Bases.flatMap((mode6Base) => [
    mode6Base, 0,
    mode6Base + 1, 0,
    mode6Base + 2, MODE6_PULSING_SELECT,
    mode6Base + 3, MODE6_STATIC_PARAMS[0],
    mode6Base + 4, MODE6_STATIC_PARAMS[1],
    mode6Base + 5, 0,
    mode6Base + 6, MODE6_STATIC_PARAMS[3],
  ]);
}

function mode6ValuesFor(step: HsiStep) {
  if (mode6Bases.length === 0) {
    return [];
  }

  const isActiveStep = mode6ActiveStepNumbers.size === 0 || mode6ActiveStepNumbers.has(step.index + 1);
  if (!isActiveStep) {
    return mode6BlackoutValues();
  }

  return mode6Bases.flatMap((mode6Base) => {
    return [
      mode6Base, toDmxIntensity(mode6Intensity),
      mode6Base + 1, 0,
      mode6Base + 2, MODE6_PULSING_SELECT,
      mode6Base + 3, MODE6_STATIC_PARAMS[0],
      mode6Base + 4, step.hue,
      mode6Base + 5, MODE6_STATIC_PARAMS[2],
      mode6Base + 6, MODE6_STATIC_PARAMS[3],
    ];
  });
}

function valuesFor(step: HsiStep) {
  return [
    ...hsiValuesFor(step),
    ...mode6ValuesFor(step),
  ];
}

function fixtureInitValues(step: HsiStep) {
  return [
    ...hsiValuesFor(step),
    base + 5, 0,
    ...mode6BlackoutValues(),
  ];
}

function sendDmxStep(step: HsiStep) {
  return new Promise((resolve) => {
    dmxClient.send('/dmx/setmany', ...valuesFor(step), resolve);
  });
}

function sendFixtureInit(step: HsiStep) {
  return new Promise((resolve) => {
    dmxClient.send('/dmx/setmany', ...fixtureInitValues(step), resolve);
  });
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

async function transitionToStep(step: HsiStep) {
  const currentTransitionId = ++transitionId;
  if (!lastSentStep || transitionFrames <= 1 || transitionIntervalMs <= 0) {
    await sendDmxStep(step);
    lastSentStep = step;
    return;
  }

  for (let frame = 1; frame <= transitionFrames; frame += 1) {
    if (currentTransitionId !== transitionId) {
      return;
    }

    const progress = frame / transitionFrames;
    const interpolated = interpolateStep(lastSentStep, step, progress);
    await sendDmxStep(interpolated);
    if (frame < transitionFrames) {
      await new Promise((resolve) => setTimeout(resolve, transitionIntervalMs));
    }
  }

  lastSentStep = step;
}

console.log(`Clocked HSI sequencer listening on ${listenHost}:${listenPort}`);
console.log(`DMX target ${dmxHost}:${dmxPort} base=${base} steps=${stepCount} intensity=${Math.round(stepIntensity * 100)}% minSat=${minSaturation} seed=${seed}`);
console.log(`Kick envelope ${kickAddress} scales HSI intensity`);
console.log(`Diagnostic mode ${diagnosticMode || 'off'}`);
console.log(`Transport gate ${ignorePlayState ? 'disabled; advancing even while stopped' : 'enabled; holding while stopped'}`);
console.log(`Color slew ${transitionFrames} frames every ${transitionIntervalMs}ms`);
console.log(`Startup cue: white for ${STARTUP_CUE_MS}ms before clock listening`);
console.log(`Black steps ${blackStepNumbers.size > 0 ? Array.from(blackStepNumbers).sort((a, b) => a - b).join(',') : 'none'}`);
console.log(`Mode 6 bases ${mode6Bases.length > 0 ? mode6Bases.join(',') : 'none'} intensity=${Math.round(mode6Intensity * 100)}%`);
for (const step of steps) {
  console.log(`Step ${step.index + 1}: intensity=${Math.round(step.intensity * 100)}% hue=${step.hue} saturation=${step.saturation}`);
}

async function startListening() {
  await sendStartupCue();
  await delay(STARTUP_CUE_MS);

  server = new osc.Server(listenPort, listenHost, () => {
    console.log('Waiting for /clock/step messages');
  });

  server.on('message', async (message) => {
    const [address, stepArg, stepsArg, beatArg, barArg, bpmArg, playArg] = message;
    if (address === kickAddress) {
      const nextEnvelope = Number(stepArg);
      if (Number.isFinite(nextEnvelope)) {
        kickEnvelope = clampUnit(nextEnvelope);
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
        console.log('Clock transport play; waiting for step 1 downbeat');
      }
      if (!isPlaying) {
        waitingForDownbeat = true;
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
    const step = steps[clockStep % steps.length];
    if (!step) {
      return;
    }
    await transitionToStep(step);
    console.log(`DMX step=${step.index + 1}/${steps.length} beat=${Number(beatArg).toFixed(3)} bar=${barArg} bpm=${Number(bpmArg).toFixed(2)}`);
  });
}

startListening().catch((error) => {
  console.error(error);
  shutdown();
});

function shutdown() {
  if (server) {
    server.close();
  }
  dmxClient.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export {};
