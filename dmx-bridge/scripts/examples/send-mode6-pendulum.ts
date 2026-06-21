const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const stepMs = Number(process.argv[4] || 1000);
const cycles = Number(process.argv[5] || 8);
const highIntensity = Number(process.argv[6] || 0.20);
const lowIntensity = Number(process.argv[7] || 0.05);

const fixtures = [
  { base: 1, name: 'PT2c 1' },
  { base: 8, name: 'PT2c 2' },
];

const colors = {
  amber: { hue: 24, saturation: 255 },
  blue: { hue: 170, saturation: 255 },
  magenta: { hue: 213, saturation: 255 },
};

function clampByte(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(255, Math.round(value)));
}

function dmxIntensity(value) {
  return clampByte(value * 255);
}

function pushPulsing(values, fixture, color, intensity, runValue) {
  values.push(
    fixture.base, dmxIntensity(intensity),
    fixture.base + 1, runValue,
    fixture.base + 2, 55,
    fixture.base + 3, 10,
    fixture.base + 4, color.hue,
    fixture.base + 5, color.saturation,
    fixture.base + 6, 60,
  );
}

function valuesForStep(index, runValue) {
  const values: number[] = [];
  const leftHigh = index % 2 === 0;
  pushPulsing(values, fixtures[0], colors.amber, leftHigh ? highIntensity : lowIntensity, runValue);
  pushPulsing(values, fixtures[1], colors.blue, leftHigh ? lowIntensity : highIntensity, runValue);
  return values;
}

function readyValues(runValue) {
  const values: number[] = [];
  for (const fixture of fixtures) {
    pushPulsing(values, fixture, colors.amber, 0.01, runValue);
  }
  return values;
}

const client = new osc.Client(host, port);

function sendSetMany(values) {
  return new Promise((resolve) => {
    client.send('/dmx/setmany', ...values, resolve);
  });
}

async function retrigger(valuesBuilder) {
  await sendSetMany(valuesBuilder(255));
  await new Promise((resolve) => setTimeout(resolve, 150));
  await sendSetMany(valuesBuilder(0));
}

async function run() {
  for (let index = 0; index < cycles; index += 1) {
    const side = index % 2 === 0 ? 'left amber high / right blue low' : 'left amber low / right blue high';
    console.log(`Pendulum step ${index + 1}/${cycles}: ${side}`);
    await retrigger((runValue) => valuesForStep(index, runValue));
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }

  await retrigger(readyValues);
  console.log('Completed pendulum test; returned to pulsing white at 1% intensity');
  client.close();
}

run().catch((error) => {
  console.error(error);
  client.close();
  process.exit(1);
});

export {};
