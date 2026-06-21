const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const fixture = process.argv[4] || '1';
const effect = process.argv[5] || 'pulsing';
const intensity = Number(process.argv[6] || 0.03);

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
    // HSI mode, warm-ish amber, saturated, slow frequency.
    params: [10, 24, 255, 20],
  },
  fire: {
    select: effects.fire,
    // Natural CCT range, medium speed.
    params: [10, 60, 0, 40],
  },
  partyLights: {
    select: effects.partyLights,
    // Moderate color/speed defaults; exact params are fixture-defined.
    params: [80, 60, 120, 80],
  },
};

const preset = presets[effect];
if (!preset) {
  console.error(`Unknown Mode 6 effect "${effect}". Available: ${Object.keys(presets).join(', ')}`);
  process.exit(2);
}

const client = new osc.Client(host, port);
const messages = [
  [`/pt2c/${fixture}/intensity`, intensity],
  [`/pt2c/${fixture}/fx-run`, 0],
  [`/pt2c/${fixture}/fx-select`, preset.select],
  [`/pt2c/${fixture}/fx-param-1`, preset.params[0]],
  [`/pt2c/${fixture}/fx-param-2`, preset.params[1]],
  [`/pt2c/${fixture}/fx-param-3`, preset.params[2]],
  [`/pt2c/${fixture}/fx-param-4`, preset.params[3]],
];

function sendNext(index) {
  if (index >= messages.length) {
    console.log(`Sent Mode 6 ${effect} to PT2c fixture ${fixture} at ${Math.round(intensity * 100)}% intensity`);
    client.close();
    return;
  }

  const [address, value] = messages[index];
  client.send(address, value, () => sendNext(index + 1));
}

sendNext(0);

export {};
