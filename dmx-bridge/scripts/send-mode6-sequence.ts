const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const stepMs = Number(process.argv[4] || 3000);
const intensity = Number(process.argv[5] || 0.03);
const idleIntensity = Number(process.argv[6] || 0.01);

const fixtures = [1, 8];
interface Mode6Preset {
  name: string;
  select: number;
  params: [number, number, number, number];
}
function toDmxIntensity(value) {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

const dmxIntensity = toDmxIntensity(intensity);

const sequence: Mode6Preset[] = [
  {
    name: 'pulsing-white',
    select: 55,
    params: [0, 128, 128, 20],
  },
  {
    name: 'fire-natural',
    select: 35,
    params: [10, 60, 0, 40],
  },
  {
    name: 'lightning-cool',
    select: 15,
    params: [101, 0, 80, 0],
  },
  {
    name: 'party-lights',
    select: 75,
    params: [80, 60, 120, 80],
  },
];

const client = new osc.Client(host, port);

function valuesFor(preset: Mode6Preset, runValue) {
  const values: number[] = [];
  for (const base of fixtures) {
    values.push(
      base, dmxIntensity,
      base + 1, runValue,
      base + 2, preset.select,
      base + 3, preset.params[0],
      base + 4, preset.params[1],
      base + 5, preset.params[2],
      base + 6, preset.params[3],
    );
  }
  return values;
}

function sendSetMany(values: number[]) {
  return new Promise((resolve) => {
    client.send('/dmx/setmany', ...values, resolve);
  });
}

async function sendPreset(preset: Mode6Preset) {
  await sendSetMany(valuesFor(preset, 255));
  await new Promise((resolve) => setTimeout(resolve, 150));
  await sendSetMany(valuesFor(preset, 0));
}

async function run() {
  for (const preset of sequence) {
    console.log(`Mode 6 sequence step: ${preset.name}`);
    await sendPreset(preset);
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }

  const idleDmxIntensity = toDmxIntensity(idleIntensity);
  const idleValues: number[] = [];
  for (const base of fixtures) {
    idleValues.push(
      base, idleDmxIntensity,
      base + 1, 255,
      base + 2, sequence[0].select,
      base + 3, sequence[0].params[0],
      base + 4, sequence[0].params[1],
      base + 5, sequence[0].params[2],
      base + 6, sequence[0].params[3],
    );
  }
  await sendSetMany(idleValues);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await sendSetMany(idleValues.map((value, index) => (index % 14 === 3 ? 0 : value)));
  console.log(`Completed Mode 6 sequence; returned to ${sequence[0].name} at ${Math.round(idleIntensity * 100)}% intensity`);
  client.close();
}

run().catch((error) => {
  console.error(error);
  client.close();
  process.exit(1);
});

export {};
