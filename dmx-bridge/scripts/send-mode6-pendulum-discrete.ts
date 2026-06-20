const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const stepMs = Number(process.argv[4] || 1500);
const steps = Number(process.argv[5] || 8);
const highIntensity = Number(process.argv[6] || 0.20);
const lowIntensity = Number(process.argv[7] || 0.03);

const client = new osc.Client(host, port);
const fixtures = [
  { base: 1, hue: 24 },
  { base: 8, hue: 170 },
];

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toDmxIntensity(value) {
  return clampByte(value * 255);
}

function pushPulsing(values, fixture, intensity, runValue) {
  values.push(
    fixture.base, toDmxIntensity(intensity),
    fixture.base + 1, runValue,
    fixture.base + 2, 55,
    fixture.base + 3, 10,
    fixture.base + 4, fixture.hue,
    fixture.base + 5, 255,
    fixture.base + 6, 60,
  );
}

function sendSetMany(values) {
  return new Promise((resolve) => {
    client.send('/dmx/setmany', ...values, resolve);
  });
}

async function initializeFx() {
  const values: number[] = [];
  pushPulsing(values, fixtures[0], highIntensity, 255);
  pushPulsing(values, fixtures[1], lowIntensity, 255);
  await sendSetMany(values);
  await new Promise((resolve) => setTimeout(resolve, 150));

  const loopValues: number[] = [];
  pushPulsing(loopValues, fixtures[0], highIntensity, 0);
  pushPulsing(loopValues, fixtures[1], lowIntensity, 0);
  await sendSetMany(loopValues);
}

async function sendIntensityStep(leftHigh) {
  await sendSetMany([
    fixtures[0].base, toDmxIntensity(leftHigh ? highIntensity : lowIntensity),
    fixtures[1].base, toDmxIntensity(leftHigh ? lowIntensity : highIntensity),
  ]);
}

async function setReadyState() {
  const values: number[] = [];
  for (const fixture of fixtures) {
    values.push(
      fixture.base, toDmxIntensity(0.01),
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
  console.log(`Discrete pendulum: step=${stepMs}ms steps=${steps} high=${Math.round(highIntensity * 100)}% low=${Math.round(lowIntensity * 100)}%`);
  await initializeFx();

  for (let index = 0; index < steps; index += 1) {
    const leftHigh = index % 2 === 0;
    console.log(`Discrete pendulum step ${index + 1}/${steps}: ${leftHigh ? 'left high / right low' : 'left low / right high'}`);
    await sendIntensityStep(leftHigh);
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }

  await setReadyState();
  console.log('Completed discrete pendulum; returned to pulsing white at 1% intensity');
  client.close();
}

run().catch((error) => {
  console.error(error);
  client.close();
  process.exit(1);
});

export {};
