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
  pulsing: {
    select: effects.pulsing,
    params: [10, 24, 255, 20],
  },
  fire: {
    select: effects.fire,
    params: [10, 60, 0, 40],
  },
  partyLights: {
    select: effects.partyLights,
    params: [80, 60, 120, 80],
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
  const values = [];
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
