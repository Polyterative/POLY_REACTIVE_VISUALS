const osc = require('node-osc');

const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 9101);
const bpm = Number(process.argv[4] || 130);
const steps = Number(process.argv[5] || 4);
const mode = process.argv[6] || 'link';
const quantum = 4;
const startupAssumePlayMs = Number(optionValue('--startup-assume-play-ms') || 0);
const verboseSteps = process.argv.includes('--verbose-steps');

const client = new osc.Client(host, port);
let lastStep = -1;
let lastBar = -1;
let lastPlayState: boolean | null = null;
const startedAt = Date.now();

function optionValue(name: string): string | null {
  const equalsPrefix = `${name}=`;
  const inlineValue = process.argv.find((arg) => arg.startsWith(equalsPrefix));
  if (inlineValue) {
    return inlineValue.slice(equalsPrefix.length);
  }

  const index = process.argv.indexOf(name);
  if (index === -1) {
    return null;
  }
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`Missing value for ${name}`);
  }
  return value;
}

function positiveModulo(value, modulo) {
  return ((value % modulo) + modulo) % modulo;
}

function sendClock(beat, currentBpm, playState = true) {
  if (playState === false && startupAssumePlayMs > 0 && Date.now() - startedAt < startupAssumePlayMs) {
    playState = true;
  }
  const phase = positiveModulo(beat, quantum);
  const step = Math.floor((phase / quantum) * steps) % steps;
  const bar = Math.floor(beat / quantum);

  if (playState !== lastPlayState) {
    lastPlayState = playState;
    client.send('/clock/play', playState ? 1 : 0, beat, bar, currentBpm);
    console.log(`clock transport=${playState ? 'play' : 'stop'} beat=${beat.toFixed(3)} bar=${bar} bpm=${currentBpm.toFixed(2)}`);
  }

  if (step === lastStep && bar === lastBar) {
    return;
  }

  lastStep = step;
  lastBar = bar;
  client.send('/clock/step', step, steps, beat, bar, currentBpm, playState ? 1 : 0);
  if (step === 0) {
    client.send('/clock/bar', bar, beat, currentBpm, playState ? 1 : 0);
  }
  client.send('/clock/bpm', currentBpm);
  if (verboseSteps) {
    console.log(`clock step=${step + 1}/${steps} beat=${beat.toFixed(3)} bar=${bar} bpm=${currentBpm.toFixed(2)} play=${playState ? 'on' : 'off'}`);
  }
}

function startInternalClock() {
  const startedAt = Date.now();
  console.log(`Internal clock -> ${host}:${port} bpm=${bpm} steps=${steps}`);
  setInterval(() => {
    const elapsedMinutes = (Date.now() - startedAt) / 60000;
    sendClock(elapsedMinutes * bpm, bpm, true);
  }, 10);
}

function startAbletonLinkClock() {
  let AbletonLink;
  try {
    AbletonLink = require('abletonlink');
  } catch (error) {
    console.error(`Unable to load abletonlink native addon: ${error instanceof Error ? error.message : String(error)}`);
    console.error('Run `pnpm rebuild abletonlink`, or use mode `internal` for testing.');
    process.exit(1);
  }

  const link = new AbletonLink();
  link.quantum = quantum;
  if (typeof link.enable === 'function') {
    link.enable();
  } else {
    link.isLinkEnable = true;
  }
  if (typeof link.enablePlayStateSync === 'function') {
    link.enablePlayStateSync();
  } else {
    link.isPlayStateSync = true;
  }

  console.log(`Ableton Link follower -> ${host}:${port} fallbackBpm=${bpm} steps=${steps} quantum=${quantum}`);
  link.startUpdate(10, (beat, phase, currentBpm, playState) => {
    const linkBeat = Number.isFinite(beat) ? beat : phase;
    sendClock(linkBeat, Number.isFinite(currentBpm) ? currentBpm : bpm, playState !== false);
  });

  process.on('SIGINT', () => {
    link.stopUpdate();
    client.close();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    link.stopUpdate();
    client.close();
    process.exit(0);
  });
}

if (mode === 'internal') {
  startInternalClock();
} else {
  startAbletonLinkClock();
}

export {};
