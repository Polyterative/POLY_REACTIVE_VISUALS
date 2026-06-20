const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const delayMs = Number(process.argv[4] || 1000);
const intensity = Number(process.argv[5] || 0.20);
const repeats = Number(process.argv[6] || 4);
const holdMs = Number(process.argv[7] || 6000);

const client = new osc.Client(host, port);

const fixtures = [
  { base: 1, name: 'PT2c 1', hue: 24 },
  { base: 8, name: 'PT2c 2', hue: 170 },
];

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toDmxIntensity(value) {
  return clampByte(value * 255);
}

function valuesForFixture(fixture, runValue) {
  return [
    fixture.base, toDmxIntensity(intensity),
    fixture.base + 1, runValue,
    fixture.base + 2, 55,
    fixture.base + 3, 10,
    fixture.base + 4, fixture.hue,
    fixture.base + 5, 255,
    fixture.base + 6, 60,
  ];
}

function readyValues(runValue) {
  const values: number[] = [];
  for (const fixture of fixtures) {
    values.push(
      fixture.base, toDmxIntensity(0.01),
      fixture.base + 1, runValue,
      fixture.base + 2, 55,
      fixture.base + 3, 0,
      fixture.base + 4, 128,
      fixture.base + 5, 128,
      fixture.base + 6, 20,
    );
  }
  return values;
}

function sendSetMany(values) {
  return new Promise((resolve) => {
    client.send('/dmx/setmany', ...values, resolve);
  });
}

async function triggerFixture(fixture) {
  await sendSetMany(valuesForFixture(fixture, 255));
  await new Promise((resolve) => setTimeout(resolve, 150));
  await sendSetMany(valuesForFixture(fixture, 0));
}

async function run() {
  console.log(`Mode 6 stagger test: delay=${delayMs}ms intensity=${Math.round(intensity * 100)}% repeats=${repeats} hold=${holdMs}ms`);
  for (let index = 0; index < repeats; index += 1) {
    console.log(`Stagger ${index + 1}/${repeats}: trigger ${fixtures[0].name}, then ${fixtures[1].name}`);
    await triggerFixture(fixtures[0]);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    await triggerFixture(fixtures[1]);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  if (holdMs > 0) {
    console.log(`Holding staggered phase for ${holdMs}ms without retriggering`);
    await new Promise((resolve) => setTimeout(resolve, holdMs));
  }

  await sendSetMany(readyValues(255));
  await new Promise((resolve) => setTimeout(resolve, 150));
  await sendSetMany(readyValues(0));
  console.log('Completed stagger test; returned to pulsing white at 1% intensity');
  client.close();
}

run().catch((error) => {
  console.error(error);
  client.close();
  process.exit(1);
});

export {};
