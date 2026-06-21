const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const fixture = process.argv[4] || '1';
const scene = process.argv[5] || 'white';

const scenes = {
  white: [
    ['intensity', 1],
    ['cct', 6500],
    ['green-magenta', 0],
    ['crossfade', 0],
    ['strobe', 0],
  ],
  red: [
    ['intensity', 1],
    ['crossfade', 1],
    ['red', 1],
    ['green', 0],
    ['blue', 0],
    ['strobe', 0],
  ],
  green: [
    ['intensity', 1],
    ['crossfade', 1],
    ['red', 0],
    ['green', 1],
    ['blue', 0],
    ['strobe', 0],
  ],
  blue: [
    ['intensity', 1],
    ['crossfade', 1],
    ['red', 0],
    ['green', 0],
    ['blue', 1],
    ['strobe', 0],
  ],
  blackout: [
    ['intensity', 0],
    ['strobe', 0],
  ],
  idle: [
    ['intensity', 0.03],
    ['cct', 6500],
    ['green-magenta', 0],
    ['crossfade', 0],
    ['strobe', 0],
  ],
};

if (!scenes[scene]) {
  console.error(`Unknown scene "${scene}". Available: ${Object.keys(scenes).join(', ')}`);
  process.exit(2);
}

const client = new osc.Client(host, port);

function sendNext(index) {
  if (index >= scenes[scene].length) {
    console.log(`Sent ${scene} scene to PT2c fixture ${fixture} via ${host}:${port}`);
    client.close();
    return;
  }

  const [parameter, value] = scenes[scene][index];
  client.send(`/pt2c/${fixture}/${parameter}`, value, () => sendNext(index + 1));
}

sendNext(0);

export {};
