const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const effectSelect = Number(process.argv[4]);
const intensity = Number(process.argv[5] || 0.20);
const params = process.argv.slice(6, 10).map(Number);

if (!Number.isFinite(effectSelect)) {
  console.error('Usage: node scripts/examples/send-mode6-raw.js <host> <port> <effect-select> [intensity] [param1] [param2] [param3] [param4]');
  process.exit(2);
}

while (params.length < 4) {
  params.push(0);
}

function clampByte(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(255, Math.round(value)));
}

const client = new osc.Client(host, port);
const bases = [1, 8];
const dmxIntensity = clampByte(intensity * 255);

function valuesFor(runValue) {
  const values: number[] = [];
  for (const base of bases) {
    values.push(
      base, dmxIntensity,
      base + 1, runValue,
      base + 2, clampByte(effectSelect),
      base + 3, clampByte(params[0]),
      base + 4, clampByte(params[1]),
      base + 5, clampByte(params[2]),
      base + 6, clampByte(params[3]),
    );
  }
  return values;
}

client.send('/dmx/setmany', ...valuesFor(255), () => {
  setTimeout(() => {
    client.send('/dmx/setmany', ...valuesFor(0), () => {
      console.log(`Sent raw Mode 6 effect=${effectSelect} intensity=${Math.round(intensity * 100)}% params=${params.join('/')}`);
      client.close();
    });
  }, 250);
});

export {};
