import { parseSequencerConfig } from './sequencer/config';
import { ClockedHsiSequencer } from './sequencer/runtime';

const sequencer = new ClockedHsiSequencer(parseSequencerConfig());

sequencer.start().catch((error) => {
  console.error(error);
  sequencer.shutdown();
});

process.on('SIGINT', () => sequencer.shutdown());
process.on('SIGTERM', () => sequencer.shutdown());
