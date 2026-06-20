const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const startChannel = Number(process.argv[4] || 1);
const endChannel = Number(process.argv[5] || 10);
const value = Number(process.argv[6] || 0);

const client = new osc.Client(host, port);

client.send('/dmx/range', startChannel, endChannel, value, () => {
  console.log(`Sent /dmx/range ${startChannel} ${endChannel} ${value} to ${host}:${port}`);
  client.close();
});

export {};
