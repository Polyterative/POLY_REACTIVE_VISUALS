const osc = require('node-osc');

const listenHost = process.argv[2] || '127.0.0.1';
const listenPort = Number(process.argv[3] || 9101);
const dmxHost = process.argv[4] || '127.0.0.1';
const dmxPort = Number(process.argv[5] || 9000);
const base = Number(process.argv[6] || 15);
const stepCount = Number(process.argv[7] || 4);
const maxIntensity = Number(process.argv[8] || 0.20);
const minSaturation = Number(process.argv[9] || 200);
const seed = Number(process.argv[10] || 0);
const ignorePlayState = process.argv.includes('--ignore-play');

const dmxClient = new osc.Client(dmxHost, dmxPort);
let lastClockStep = -1;
let lastPlayState: boolean | null = null;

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

const random = mulberry32(seed);
interface HsiStep {
  index: number;
  intensity: number;
  hue: number;
  saturation: number;
}

const steps: HsiStep[] = Array.from({ length: stepCount }, (_, index) => ({
  index,
  intensity: random() * maxIntensity,
  hue: clampByte(random() * 255),
  saturation: clampByte(minSaturation + (random() * (255 - minSaturation))),
}));

function valuesFor(step: HsiStep) {
  return [
    base, toDmxIntensity(step.intensity),
    base + 1, step.hue,
    base + 2, step.saturation,
    base + 3, 0,
    base + 4, 0,
    base + 5, 0,
  ];
}

function sendDmxStep(step: HsiStep) {
  return new Promise((resolve) => {
    dmxClient.send('/dmx/setmany', ...valuesFor(step), resolve);
  });
}

console.log(`Clocked HSI sequencer listening on ${listenHost}:${listenPort}`);
console.log(`DMX target ${dmxHost}:${dmxPort} base=${base} steps=${stepCount} max=${Math.round(maxIntensity * 100)}% minSat=${minSaturation} seed=${seed}`);
console.log(`Transport gate ${ignorePlayState ? 'disabled; advancing even while stopped' : 'enabled; holding while stopped'}`);
for (const step of steps) {
  console.log(`Step ${step.index + 1}: intensity=${Math.round(step.intensity * 100)}% hue=${step.hue} saturation=${step.saturation}`);
}

const server = new osc.Server(listenPort, listenHost, () => {
  console.log('Waiting for /clock/step messages');
});

server.on('message', async (message) => {
  const [address, stepArg, stepsArg, beatArg, barArg, bpmArg, playArg] = message;
  if (address !== '/clock/step') {
    return;
  }
  const isPlaying = playArg !== 0;
  if (isPlaying !== lastPlayState) {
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

  lastClockStep = clockStep;
  const step = steps[clockStep % steps.length];
  if (!step) {
    return;
  }
  await sendDmxStep(step);
  console.log(`DMX step=${step.index + 1}/${steps.length} beat=${Number(beatArg).toFixed(3)} bar=${barArg} bpm=${Number(bpmArg).toFixed(2)}`);
});

function shutdown() {
  server.close();
  dmxClient.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export {};
