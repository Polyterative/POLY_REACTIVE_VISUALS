const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const profile = process.argv[4] || 'hsi';
const base = Number(process.argv[5] || 15);
const stepMs = Number(process.argv[6] || 1000);
const intensity = Number(process.argv[7] || 0.20);
const cycles = Number(process.argv[8] || 1);
const finalMode = process.argv[9] || 'blackout';

const client = new osc.Client(host, port);

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toDMXIntensity(value) {
  return clampByte(value * 255);
}

type StaticFrame = [string, number[]];

const hsiFrames: StaticFrame[] = [
  ['red', [toDMXIntensity(intensity), 0, 255, 0, 0, 0]],
  ['green', [toDMXIntensity(intensity), 85, 255, 0, 0, 0]],
  ['blue', [toDMXIntensity(intensity), 170, 255, 0, 0, 0]],
  ['magenta', [toDMXIntensity(intensity), 213, 255, 0, 0, 0]],
  ['white-low-sat', [toDMXIntensity(intensity), 0, 0, 0, 0, 0]],
];

const rgbFrames: StaticFrame[] = [
  ['red', [toDMXIntensity(intensity), 255, 0, 0, 0, 0, 0]],
  ['green', [toDMXIntensity(intensity), 0, 255, 0, 0, 0, 0]],
  ['blue', [toDMXIntensity(intensity), 0, 0, 255, 0, 0, 0]],
  ['magenta', [toDMXIntensity(intensity), 255, 0, 255, 0, 0, 0]],
  ['white', [toDMXIntensity(intensity), 255, 255, 255, 0, 0, 0]],
];

function frameToSetMany(frame: number[]) {
  const values: number[] = [];
  frame.forEach((value, index) => {
    values.push(base + index, value);
  });
  return values;
}

function sendSetMany(values: number[]) {
  return new Promise((resolve) => {
    client.send('/dmx/setmany', ...values, resolve);
  });
}

async function run() {
  const frames = profile === 'rgb' ? rgbFrames : hsiFrames;
  console.log(`Static ${profile.toUpperCase()} profile test: base=${base} step=${stepMs}ms intensity=${Math.round(intensity * 100)}% cycles=${cycles}`);
  for (let cycle = 0; cycle < cycles; cycle += 1) {
    for (const [name, frame] of frames) {
      console.log(`Static frame ${cycle + 1}/${cycles}: ${name}`);
      await sendSetMany(frameToSetMany(frame));
      await new Promise((resolve) => setTimeout(resolve, stepMs));
    }
  }

  if (finalMode === 'hold') {
    console.log('Completed static profile test; holding last frame');
  } else {
    await sendSetMany(frameToSetMany(new Array(profile === 'rgb' ? 7 : 6).fill(0)));
    console.log('Completed static profile test; third fixture block blacked out');
  }
  client.close();
}

run().catch((error) => {
  console.error(error);
  client.close();
  process.exit(1);
});

export {};
