const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9000);
const address = process.argv[4] || '/pt2c/1/dimmer';
const values = process.argv.slice(5);
const messageValues = values.length ? values.map(Number) : [0.75];

const client = new osc.Client(host, port);

client.send(address, ...messageValues, () => {
  console.log(`Sent ${address} ${messageValues.join(' ')} to ${host}:${port}`);
  client.close();
});

export {};
