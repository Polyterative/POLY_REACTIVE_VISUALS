const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const cycleMs = Number(process.argv[4] || 2000);
const cycles = Number(process.argv[5] || 4);
const highIntensity = Number(process.argv[6] || 0.20);
const lowIntensity = Number(process.argv[7] || 0.00);
const fps = Number(process.argv[8] || 30);

const client = new osc.Client(host, port);
const frameMs = Math.max(16, Math.round(1000 / fps));
const framesPerHalfCycle = Math.max(2, Math.round((cycleMs / 2) / frameMs));

const fixtures = [
  { base: 1, hue: 24 },
  { base: 8, hue: 170 },
];

function clampByte(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toDMXIntensity(value) {
  return clampByte(value * 255);
}

function smoothstep(value) {
  return value * value * (3 - (2 * value));
}

function sendSetMany(values) {
  return new Promise((resolve) => {
    client.send('/dmx/setmany', ...values, resolve);
  });
}

function pushPulsing(values, fixture, intensity, runValue) {
  values.push(
    fixture.base, toDMXIntensity(intensity),
    fixture.base + 1, runValue,
    fixture.base + 2, 55,
    fixture.base + 3, 10,
    fixture.base + 4, fixture.hue,
    fixture.base + 5, 255,
    fixture.base + 6, 60,
  );
}

async function initializeFx() {
  const startValues: number[] = [];
  pushPulsing(startValues, fixtures[0], highIntensity, 255);
  pushPulsing(startValues, fixtures[1], lowIntensity, 255);
  await sendSetMany(startValues);
  await new Promise((resolve) => setTimeout(resolve, 150));

  const loopValues: number[] = [];
  pushPulsing(loopValues, fixtures[0], highIntensity, 0);
  pushPulsing(loopValues, fixtures[1], lowIntensity, 0);
  await sendSetMany(loopValues);
}

async function sendIntensityFrame(leftIntensity, rightIntensity) {
  await sendSetMany([
    fixtures[0].base, toDMXIntensity(leftIntensity),
    fixtures[1].base, toDMXIntensity(rightIntensity),
  ]);
}

async function fadeHalfCycle(reverse) {
  for (let frame = 0; frame <= framesPerHalfCycle; frame += 1) {
    const t = smoothstep(frame / framesPerHalfCycle);
    const left = reverse
      ? lowIntensity + ((highIntensity - lowIntensity) * t)
      : highIntensity - ((highIntensity - lowIntensity) * t);
    const right = reverse
      ? highIntensity - ((highIntensity - lowIntensity) * t)
      : lowIntensity + ((highIntensity - lowIntensity) * t);
    await sendIntensityFrame(left, right);
    await new Promise((resolve) => setTimeout(resolve, frameMs));
  }
}

async function setReadyState() {
  const values: number[] = [];
  for (const fixture of fixtures) {
    values.push(
      fixture.base, toDMXIntensity(0.01),
      fixture.base + 1, 255,
      fixture.base + 2, 55,
      fixture.base + 3, 0,
      fixture.base + 4, 128,
      fixture.base + 5, 128,
      fixture.base + 6, 20,
    );
  }
  await sendSetMany(values);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await sendSetMany(values.map((value, index) => (index % 14 === 3 ? 0 : value)));
}

async function run() {
  console.log(`Pendulum fade: cycle=${cycleMs}ms cycles=${cycles} high=${Math.round(highIntensity * 100)}% low=${Math.round(lowIntensity * 100)}% fps=${fps}`);
  await initializeFx();

  for (let cycle = 0; cycle < cycles; cycle += 1) {
    console.log(`Pendulum fade cycle ${cycle + 1}/${cycles}: left down/right up`);
    await fadeHalfCycle(false);
    console.log(`Pendulum fade cycle ${cycle + 1}/${cycles}: left up/right down`);
    await fadeHalfCycle(true);
  }

  await setReadyState();
  console.log('Completed pendulum fade test; returned to pulsing white at 1% intensity');
  client.close();
}

run().catch((error) => {
  console.error(error);
  client.close();
  process.exit(1);
});

export {};
