const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const base = Number(process.argv[4] || 15);
const bpm = Number(process.argv[5] || 130);
const cycles = Number(process.argv[6] || 8);
const stepIntensity = Number(process.argv[7] || 0.03);
const seed = Number(process.argv[8] || Date.now());
const stepCount = Number(process.argv[9] || 8);
const minSaturation = Number(process.argv[10] || 80);

const client = new osc.Client(host, port);
const stepMs = Math.round((60000 / bpm) * (4 / stepCount)); // stepCount steps per 4/4 bar.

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

function sendSetMany(values) {
  return new Promise((resolve) => {
    client.send('/dmx/setmany', ...values, resolve);
  });
}

const random = mulberry32(seed);
const steps = Array.from({ length: stepCount }, (_, index) => ({
  index: index + 1,
  intensity: stepIntensity,
  hue: clampByte(random() * 255),
  saturation: clampByte(minSaturation + (random() * (255 - minSaturation))),
}));

function valuesFor(step) {
  return [
    base, toDMXIntensity(step.intensity),
    base + 1, step.hue,
    base + 2, step.saturation,
    base + 3, 0,
    base + 4, 0,
    base + 5, 0,
  ];
}

async function run() {
  console.log(`Random HSI ${stepCount}-step sequence: base=${base} bpm=${bpm} step=${stepMs}ms cycles=${cycles} intensity=${Math.round(stepIntensity * 100)}% minSat=${minSaturation} seed=${seed}`);
  for (const step of steps) {
    console.log(`Step ${step.index}: intensity=${Math.round(step.intensity * 100)}% hue=${step.hue} saturation=${step.saturation}`);
  }

  for (let cycle = 0; cycle < cycles; cycle += 1) {
    for (const step of steps) {
      await sendSetMany(valuesFor(step));
      await new Promise((resolve) => setTimeout(resolve, stepMs));
    }
  }

  await sendSetMany([base, toDMXIntensity(stepIntensity), base + 1, 0, base + 2, 0, base + 3, 0, base + 4, 0, base + 5, 0]);
  console.log(`Completed random HSI sequence; held third fixture at white ${Math.round(stepIntensity * 100)}%`);
  client.close();
}

run().catch((error) => {
  console.error(error);
  client.close();
  process.exit(1);
});

export {};
