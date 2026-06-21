const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const fixture = process.argv[4] || '1';
const from = process.argv[5] || 'red';
const to = process.argv[6] || 'green';
const durationMs = Number(process.argv[7] || 3000);
const fps = Number(process.argv[8] || 30);
const model = process.argv[9] || 'hsv';
const finalState = process.argv[10] || 'idle';

const colors = {
  red: [1, 0, 0],
  green: [0, 1, 0],
  blue: [0, 0, 1],
  cyan: [0, 1, 1],
  magenta: [1, 0, 1],
  yellow: [1, 1, 0],
  white: [1, 1, 1],
  black: [0, 0, 0],
};

if (!colors[from] || !colors[to]) {
  console.error(`Unknown color. Available: ${Object.keys(colors).join(', ')}`);
  process.exit(2);
}

const client = new osc.Client(host, port);
const steps = Math.max(1, Math.round((durationMs / 1000) * fps));
const intervalMs = durationMs / steps;
let step = 0;

function lerp(a, b, t) {
  return a + ((b - a) * t);
}

function rgbToHsv([red, green, blue]) {
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let hue = 0;

  if (delta !== 0) {
    if (max === red) hue = ((green - blue) / delta) % 6;
    else if (max === green) hue = ((blue - red) / delta) + 2;
    else hue = ((red - green) / delta) + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }

  return [hue, max === 0 ? 0 : delta / max, max];
}

function hsvToRgb([hue, saturation, value]) {
  const chroma = value * saturation;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = value - chroma;
  let rgb;

  if (hue < 60) rgb = [chroma, x, 0];
  else if (hue < 120) rgb = [x, chroma, 0];
  else if (hue < 180) rgb = [0, chroma, x];
  else if (hue < 240) rgb = [0, x, chroma];
  else if (hue < 300) rgb = [x, 0, chroma];
  else rgb = [chroma, 0, x];

  return rgb.map((channel) => channel + m);
}

function interpolateRgb(fromRgb, toRgb, t) {
  if (model === 'rgb') {
    return fromRgb.map((value, index) => lerp(value, toRgb[index], t));
  }

  const fromHsv = rgbToHsv(fromRgb);
  const toHsv = rgbToHsv(toRgb);
  let hueDelta = toHsv[0] - fromHsv[0];
  if (hueDelta > 180) hueDelta -= 360;
  if (hueDelta < -180) hueDelta += 360;
  const hue = (fromHsv[0] + (hueDelta * t) + 360) % 360;

  return hsvToRgb([
    hue,
    lerp(fromHsv[1], toHsv[1], t),
    lerp(fromHsv[2], toHsv[2], t),
  ]);
}

function sendStep() {
  const t = step / steps;
  const rgb = interpolateRgb(colors[from], colors[to], t);

  client.send(`/pt2c/${fixture}/rgb`, ...rgb, () => {
    step += 1;
    if (step > steps) {
      if (finalState === 'idle') {
        client.send(`/pt2c/${fixture}/intensity`, 0.03, () => {
          console.log(`Faded PT2c ${fixture} from ${from} to ${to} in ${durationMs}ms at ${fps}fps using ${model}; returned to 3% intensity`);
          client.close();
        });
      } else {
        console.log(`Faded PT2c ${fixture} from ${from} to ${to} in ${durationMs}ms at ${fps}fps using ${model}; holding final state`);
        client.close();
      }
      return;
    }

    setTimeout(sendStep, intervalMs);
  });
}

sendStep();

export {};
