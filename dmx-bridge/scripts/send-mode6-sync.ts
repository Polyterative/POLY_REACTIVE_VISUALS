const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const effect = process.argv[4] || 'pulsing';
const intensity = Number(process.argv[5] || 0.01);

const effects = {
  paparazzi: 0,
  lightning: 10,
  tv: 20,
  fire: 30,
  faultyBulb: 40,
  pulsing: 50,
  copCar: 60,
  partyLights: 70,
  fireworks: 80,
};

const presets = {
  paparazzi: {
    select: effects.paparazzi,
    params: [80, 0, 0, 0],
  },
  lightning: {
    select: effects.lightning,
    params: [101, 0, 80, 0],
  },
  tv: {
    select: effects.tv,
    params: [10, 110, 0, 0],
  },
  fire: {
    select: effects.fire,
    params: [10, 60, 0, 40],
  },
  faultyBulb: {
    select: effects.faultyBulb,
    params: [0, 128, 120, 99],
  },
  pulsing: {
    select: effects.pulsing,
    params: [0, 128, 128, 20],
  },
  pulsingAmber: {
    select: effects.pulsing,
    params: [10, 24, 255, 60],
  },
  pulsingBlue: {
    select: effects.pulsing,
    params: [10, 170, 255, 60],
  },
  pulsingMagenta: {
    select: effects.pulsing,
    params: [10, 213, 255, 60],
  },
  copCar: {
    select: effects.copCar,
    params: [80, 0, 0, 0],
  },
  partyLights: {
    select: effects.partyLights,
    params: [255, 60, 0, 0],
  },
  fireworks: {
    select: effects.fireworks,
    params: [80, 0, 0, 0],
  },
};

const preset = presets[effect];
if (!preset) {
  console.error(`Unknown Mode 6 effect "${effect}". Available: ${Object.keys(presets).join(', ')}`);
  process.exit(2);
}

const client = new osc.Client(host, port);
const bases = [1, 8];
const dmxIntensity = Math.max(0, Math.min(255, Math.round(intensity * 255)));

function valuesFor(runValue) {
  const values: number[] = [];
  for (const base of bases) {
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

client.send('/dmx/setmany', ...valuesFor(255), () => {
  setTimeout(() => {
    client.send('/dmx/setmany', ...valuesFor(0), () => {
      console.log(`Sent synced Mode 6 ${effect} to PT2c fixtures 1+2 at ${Math.round(intensity * 100)}% intensity`);
      client.close();
    });
  }, 250);
});

export {};
