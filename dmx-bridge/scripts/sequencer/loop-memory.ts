import { clampUnit, interpolateHue, lerp } from './math';
import type { EnvelopeSignal, LfoSignal } from './signals';
import type { HsiStep, ParameterLock, SequencerConfig } from './types';

function normalizeSample(value: number, maxValue: number) {
  return maxValue > 0 ? clampUnit(value / maxValue) : 0;
}

export interface LoopMemoryInputs {
  config: SequencerConfig;
  steps: HsiStep[];
  baseHues: number[];
  mode6Memory: number[];
  parameterLocks: ParameterLock[];
  kick: EnvelopeSignal;
  percussion: EnvelopeSignal;
  lfo: LfoSignal;
}

export interface LoopMemoryLogger {
  info(message: string): void;
}

export class LoopMemory {
  private readonly config: SequencerConfig;
  private steps: HsiStep[];
  private baseHues: number[];
  private mode6Memory: number[];
  private readonly kick: EnvelopeSignal;
  private readonly percussion: EnvelopeSignal;
  private readonly lfo: LfoSignal;
  private readonly parameterLocks: ParameterLock[];

  readonly kickLoopSamples: number[];
  readonly percussionLoopSamples: number[];
  readonly lfoLoopSamples: number[];

  private intensitySourceBlend = 0;
  private readonly logger: LoopMemoryLogger;

  constructor(inputs: LoopMemoryInputs, logger: LoopMemoryLogger = console) {
    this.config = inputs.config;
    this.steps = inputs.steps;
    this.baseHues = inputs.baseHues;
    this.mode6Memory = inputs.mode6Memory;
    this.kick = inputs.kick;
    this.percussion = inputs.percussion;
    this.lfo = inputs.lfo;
    this.parameterLocks = inputs.parameterLocks;
    this.kickLoopSamples = new Array<number>(this.steps.length).fill(0);
    this.percussionLoopSamples = new Array<number>(this.steps.length).fill(0);
    this.lfoLoopSamples = new Array<number>(this.steps.length).fill(0.5);
    this.logger = logger;
  }

  setSequence(steps: HsiStep[], baseHues: number[], mode6Memory: number[]) {
    if (steps.length !== this.kickLoopSamples.length || baseHues.length !== this.kickLoopSamples.length || mode6Memory.length !== this.kickLoopSamples.length) {
      throw new Error('Cannot switch to a sequence with a different step count');
    }
    this.steps = steps;
    this.baseHues = baseHues;
    this.mode6Memory = mode6Memory;
  }

  recordSample(sequencePosition: number) {
    this.kickLoopSamples[sequencePosition] = this.kick.sampleAndReset(this.config.kickSampleMode, this.config.kickSilenceMs);
    this.percussionLoopSamples[sequencePosition] = this.percussion.sampleAndReset(this.config.percussionSampleMode, this.config.percussionSilenceMs);
    this.lfoLoopSamples[sequencePosition] = this.lfo.sample(this.config.lfoSilenceMs);
  }

  applyLoop(beat: number) {
    this.applyIntensity(beat);
    this.applyLfoHue();
    this.applyParameterLocks();
    this.applyMode6();
  }

  private applyIntensity(beat: number) {
    if (this.config.kickMemoryRate <= 0) {
      return;
    }

    const targetBlend = Math.floor(beat / this.config.intensitySourceSwitchBeats) % 2 === 0 ? 0 : 1;
    this.intensitySourceBlend = lerp(this.intensitySourceBlend, targetBlend, this.config.intensitySourceBlendRate);
    const kickMax = Math.max(...this.kickLoopSamples);
    const percussionMax = Math.max(...this.percussionLoopSamples);

    for (const step of this.steps) {
      if (this.config.blackStepNumbers.has(step.index + 1)) {
        continue;
      }

      const sampledKick = clampUnit(this.kickLoopSamples[step.index] ?? 0);
      const sampledPercussion = clampUnit(this.percussionLoopSamples[step.index] ?? 0);
      const effectiveKick = this.config.intensityNormalize ? normalizeSample(sampledKick, kickMax) : sampledKick;
      const effectivePercussion = this.config.intensityNormalize ? normalizeSample(sampledPercussion, percussionMax) : sampledPercussion;
      const sampledEnvelope = lerp(effectiveKick, effectivePercussion, this.intensitySourceBlend);
      const targetIntensity = this.config.stepIntensity * sampledEnvelope;
      step.intensity = lerp(step.intensity, targetIntensity, this.config.kickMemoryRate);
    }

    const memoryState = this.steps.map((step) => `${step.index + 1}:${Math.round(step.intensity * 255)}`).join(' ');
    this.logger.info(`Intensity memory learned loop source=${sourceLabel(this.intensitySourceBlend)} blend=${this.intensitySourceBlend.toFixed(2)} target=${sourceLabel(targetBlend)} kickMax=${kickMax.toFixed(2)} percussionMax=${percussionMax.toFixed(2)} kickMsgs=${this.kick.consumeLoopMessageCount()} percussionMsgs=${this.percussion.consumeLoopMessageCount()} -> ${memoryState}`);
  }

  private applyLfoHue() {
    if (this.config.lfoHueAmount <= 0 || this.config.lfoHueMemoryRate <= 0) {
      return;
    }
    for (const step of this.steps) {
      const sampledLfo = clampUnit(this.lfoLoopSamples[step.index] ?? 0.5);
      const centeredLfo = sampledLfo - 0.5;
      const hueOffset = centeredLfo * this.config.lfoHueAmount * 255;
      const targetHue = (this.baseHues[step.index] + hueOffset + 256) % 256;
      step.hue = interpolateHue(step.hue, targetHue, this.config.lfoHueMemoryRate);
    }
    const hueState = this.steps.map((step) => `${step.index + 1}:${step.hue}`).join(' ');
    this.logger.info(`LFO hue memory learned loop -> ${hueState}`);
  }

  private applyMode6() {
    if (this.config.mode6Bases.length === 0 || this.config.mode6MemoryRate <= 0) {
      return;
    }
    for (const step of this.steps) {
      const sampledKick = clampUnit(this.kickLoopSamples[step.index] ?? 0);
      const sampledPercussion = clampUnit(this.percussionLoopSamples[step.index] ?? 0);
      const sampledEnvelope = Math.max(sampledKick, sampledPercussion);
      const targetIntensity = lerp(this.config.mode6FloorIntensity, this.config.mode6Intensity, sampledEnvelope);
      this.mode6Memory[step.index] = lerp(this.mode6Memory[step.index], targetIntensity, this.config.mode6MemoryRate);
    }
    const memoryState = this.mode6Memory.map((value, index) => `${index + 1}:${Math.round(value * 255)}`).join(' ');
    this.logger.info(`Mode 6 shared memory learned loop -> ${memoryState}`);
  }

  private applyParameterLocks() {
    if (this.parameterLocks.length === 0) {
      return;
    }
    const lockStates: string[] = [];
    for (const lock of this.parameterLocks) {
      const step = this.steps[lock.step - 1];
      if (!step) {
        continue;
      }
      const sourceValue = clampUnit(this.sourceSampleForParameterLock(lock, lock.step - 1));
      if (lock.parameter === 'hue') {
        const hueOffset = sourceValue * lock.amount * 255;
        const targetHue = (this.baseHues[step.index] + hueOffset) % 256;
        step.hue = interpolateHue(step.hue, targetHue, lock.memoryRate);
        lockStates.push(`${lock.name}:source=${sourceValue.toFixed(2)} step=${lock.step} hue=${step.hue}`);
      }
    }
    if (lockStates.length > 0) {
      this.logger.info(`Parameter locks applied -> ${lockStates.join(' | ')}`);
    }
  }

  private sourceSampleForParameterLock(lock: ParameterLock, stepIndex: number) {
    if (lock.source === 'percussion') {
      if (lock.sourceWindow === 'loopMax') {
        return Math.max(...this.percussionLoopSamples);
      }
      return this.percussionLoopSamples[stepIndex] ?? 0;
    }
    return 0;
  }
}

function sourceLabel(blend: number) {
  if (blend <= 0.05) {
    return 'kick';
  }
  if (blend >= 0.95) {
    return 'percussion';
  }
  return 'mixed';
}
