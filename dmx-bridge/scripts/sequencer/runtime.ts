import { Client, Server, type OscMessage } from 'node-osc';
import { hsiValuesFor, HsiRenderer } from './hsi-renderer';
import { clampByte, clampUnit, interpolateHue, lerp, mulberry32 } from './math';
import { Mode6Renderer } from './mode6-renderer';
import { EnvelopeSignal, LfoSignal } from './signals';
import { createParameterLocks, createSteps } from './steps';
import type { HsiStep, ParameterLock, SequencerConfig } from './types';

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeSample(value: number, maxValue: number) {
  return maxValue > 0 ? clampUnit(value / maxValue) : 0;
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

export class ClockedHsiSequencer {
  private readonly dmxClient: Client;
  private readonly steps: HsiStep[];
  private readonly baseHues: number[];
  private readonly kickLoopSamples: number[];
  private readonly percussionLoopSamples: number[];
  private readonly lfoLoopSamples: number[];
  private readonly mode6Memory: number[];
  private readonly parameterLocks: ParameterLock[];
  private readonly kick = new EnvelopeSignal();
  private readonly percussion = new EnvelopeSignal();
  private readonly lfo = new LfoSignal();
  private readonly mode6: Mode6Renderer;
  private readonly hsi: HsiRenderer;
  private server?: Server;
  private lastClockStep = -1;
  private lastPlayState: boolean | null = null;
  private lastSentStep: HsiStep | null = null;
  private transitionId = 0;
  private waitingForDownbeat = true;
  private lastSequencePosition = -1;
  private intensitySourceBlend = 0;
  private percussionAccent = 0;

  constructor(private readonly config: SequencerConfig) {
    this.dmxClient = new Client(config.dmxHost, config.dmxPort);
    this.steps = createSteps(config);
    this.baseHues = this.steps.map((step) => step.hue);
    this.kickLoopSamples = new Array<number>(this.steps.length).fill(0);
    this.percussionLoopSamples = new Array<number>(this.steps.length).fill(0);
    this.lfoLoopSamples = new Array<number>(this.steps.length).fill(0.5);
    this.mode6Memory = new Array<number>(this.steps.length).fill(config.mode6FloorIntensity);
    this.parameterLocks = createParameterLocks(config);
    this.mode6 = new Mode6Renderer(
      config,
      this.steps,
      this.mode6Memory,
      mulberry32((config.seed ^ 0xB5297A4D) >>> 0),
      () => ({
        kickEnvelope: this.kick.latest,
        percussionAccent: this.percussionAccent,
        lfoValue: this.lfo.value,
      }),
    );
    this.hsi = new HsiRenderer(
      config,
      (values) => this.sendValues(values),
      () => this.isHsiRendererTransportHeld(),
      () => this.kick.latest,
    );
  }

  async start() {
    this.logStartup();
    if (this.config.startupCueMs > 0) {
      await this.sendStartupCue();
      await delay(this.config.startupCueMs);
    }

    this.server = new Server(this.config.listenPort, this.config.listenHost, () => {
      console.log('Waiting for /clock/step messages');
    });
    this.hsi.start();
    this.server.on('message', (message) => {
      void this.handleMessage(message);
    });
  }

  shutdown() {
    this.hsi.stop();
    if (this.server) {
      this.server.close();
    }
    this.dmxClient.close();
    process.exit(0);
  }

  private async handleMessage(message: OscMessage) {
    const [address, stepArg, , beatArg, barArg, bpmArg, playArg] = message;
    if (address === this.config.kickAddress) {
      const nextEnvelope = Number(stepArg);
      if (Number.isFinite(nextEnvelope)) {
        const value = this.kick.record(nextEnvelope);
        if (this.hsi.canApplyLiveEnvelope()) {
          this.hsi.recordKickEnvelope(value);
        }
      }
      return;
    }

    if (address === this.config.percussionAddress) {
      const nextEnvelope = Number(stepArg);
      if (Number.isFinite(nextEnvelope)) {
        const value = this.percussion.record(nextEnvelope);
        this.percussionAccent = Math.max(this.percussionAccent, value);
        if (this.hsi.canApplyLiveEnvelope()) {
          this.hsi.recordPercussionEnvelope(value);
        }
      }
      return;
    }

    if (address === this.config.lfoAddress) {
      const nextLfoValue = Number(stepArg);
      if (Number.isFinite(nextLfoValue)) {
        this.lfo.record(nextLfoValue);
      }
      return;
    }

    if (address !== '/clock/step') {
      return;
    }

    await this.handleClockStep(stepArg, beatArg, barArg, bpmArg, playArg);
  }

  private async handleClockStep(stepArg: unknown, beatArg: unknown, barArg: unknown, bpmArg: unknown, playArg: unknown) {
    const isPlaying = playArg !== 0;
    if (isPlaying !== this.lastPlayState) {
      await this.handleTransportChange(isPlaying);
    }
    if (!this.config.ignorePlayState && !isPlaying) {
      return;
    }

    const clockStep = Number(stepArg);
    if (!Number.isInteger(clockStep) || clockStep === this.lastClockStep) {
      return;
    }
    if (!this.config.ignorePlayState && this.waitingForDownbeat && clockStep !== 0) {
      return;
    }

    this.waitingForDownbeat = false;
    this.lastClockStep = clockStep;
    const sequencePosition = clockStep % this.steps.length;
    const isNewLoop = this.lastSequencePosition !== -1 && sequencePosition === 0 && this.lastSequencePosition !== 0;
    const beat = Number(beatArg);
    if (isNewLoop) {
      this.applyLoopMemory(Number.isFinite(beat) ? beat : 0);
    }
    this.lastSequencePosition = sequencePosition;
    this.percussionAccent *= this.config.percussionAccentDecay;
    this.recordLoopSamples(sequencePosition);

    const step = this.steps[sequencePosition];
    if (!step) {
      return;
    }
    this.mode6.prepareRandomStep(step);
    const isActiveMode6Step = this.mode6.isActiveStep(step);
    const shouldRetrigger = this.mode6.shouldRetrigger(step);
    if (!isActiveMode6Step) {
      this.mode6.cancelRunReset();
    }
    await this.transitionToStep(step, shouldRetrigger ? 255 : 0);
    if (shouldRetrigger) {
      this.mode6.scheduleRunReset((runValue) => {
        void this.sendMode6RunValue(runValue);
      });
    }
    console.log(`DMX step=${step.index + 1}/${this.steps.length} beat=${Number(beatArg).toFixed(3)} bar=${barArg} bpm=${Number(bpmArg).toFixed(2)}`);
  }

  private async handleTransportChange(isPlaying: boolean) {
    if (isPlaying && !this.config.ignorePlayState) {
      this.waitingForDownbeat = true;
      this.lastClockStep = -1;
      this.lastSequencePosition = -1;
      console.log('Clock transport play; waiting for step 1 downbeat');
    }
    if (!isPlaying) {
      this.waitingForDownbeat = true;
      this.lastSequencePosition = -1;
      this.mode6.cancelRunReset();
      await Promise.all([
        this.sendMode6Blackout(),
        Promise.resolve(this.hsi.blackout()),
      ]);
    }
    this.lastPlayState = isPlaying;
    console.log(`Clock transport ${isPlaying ? 'play' : 'stop'}`);
  }

  private applyLoopMemory(beat: number) {
    this.applyIntensityMemory(beat);
    this.applyLfoHueMemory();
    this.applyParameterLocks();
    this.applyMode6Memory();
  }

  private applyIntensityMemory(beat: number) {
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

    const memoryState = this.steps
      .map((step) => `${step.index + 1}:${Math.round(step.intensity * 255)}`)
      .join(' ');
    console.log(`Intensity memory learned loop source=${sourceLabel(this.intensitySourceBlend)} blend=${this.intensitySourceBlend.toFixed(2)} target=${sourceLabel(targetBlend)} kickMax=${kickMax.toFixed(2)} percussionMax=${percussionMax.toFixed(2)} kickMsgs=${this.kick.consumeLoopMessageCount()} percussionMsgs=${this.percussion.consumeLoopMessageCount()} -> ${memoryState}`);
  }

  private applyLfoHueMemory() {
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

    const hueState = this.steps
      .map((step) => `${step.index + 1}:${step.hue}`)
      .join(' ');
    console.log(`LFO hue memory learned loop -> ${hueState}`);
  }

  private applyMode6Memory() {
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

    const memoryState = this.mode6Memory
      .map((value, index) => `${index + 1}:${Math.round(value * 255)}`)
      .join(' ');
    console.log(`Mode 6 shared memory learned loop -> ${memoryState}`);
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
      console.log(`Parameter locks applied -> ${lockStates.join(' | ')}`);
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

  private recordLoopSamples(sequencePosition: number) {
    this.kickLoopSamples[sequencePosition] = this.kick.sampleAndReset(this.config.kickSampleMode, this.config.kickSilenceMs);
    this.percussionLoopSamples[sequencePosition] = this.percussion.sampleAndReset(this.config.percussionSampleMode, this.config.percussionSilenceMs);
    this.lfoLoopSamples[sequencePosition] = this.lfo.sample(this.config.lfoSilenceMs);
  }

  private valuesFor(step: HsiStep, mode6RunValue = 0) {
    return [
      ...(this.hsi.enabled ? [] : hsiValuesFor(this.config, step, this.kick.latest, this.percussionAccent)),
      ...this.mode6.valuesFor(step, mode6RunValue),
    ];
  }

  private fixtureInitValues(step: HsiStep) {
    return [
      ...hsiValuesFor(this.config, step, this.kick.latest, this.percussionAccent),
      this.config.base + 5, 0,
      ...this.mode6.blackoutValues(),
    ];
  }

  private async sendDMXStep(step: HsiStep, mode6RunValue = 0) {
    const values = this.valuesFor(step, mode6RunValue);
    if (values.length === 0) {
      this.mode6.markStepComplete(step);
      return;
    }

    await this.sendValuesAsync(values);
    this.mode6.markStepComplete(step);
  }

  private sendFixtureInit(step: HsiStep) {
    return this.sendValuesAsync(this.fixtureInitValues(step));
  }

  private sendMode6RunValue(runValue: number) {
    return this.sendValuesAsync(this.mode6.runValues(runValue));
  }

  private async sendMode6Blackout() {
    const values = this.mode6.blackoutValues();
    if (values.length === 0) {
      return;
    }
    await this.sendValuesAsync(values);
    this.mode6.markBlackoutSent();
  }

  private sendValues(values: number[]) {
    this.dmxClient.send('/dmx/setmany', ...values);
  }

  private sendValuesAsync(values: number[]) {
    return new Promise<void>((resolve) => {
      this.dmxClient.send('/dmx/setmany', ...values, () => resolve());
    });
  }

  private isHsiRendererTransportHeld() {
    return !this.config.ignorePlayState && (this.lastPlayState === false || this.waitingForDownbeat);
  }

  private async sendStartupCue() {
    const cue = {
      index: 0,
      intensity: this.config.stepIntensity,
      hue: 0,
      saturation: 0,
    };
    await this.sendFixtureInit(cue);
    this.hsi.setActiveStep(cue);
    this.lastSentStep = cue;
  }

  private interpolateStep(from: HsiStep, to: HsiStep, progress: number): HsiStep {
    return {
      index: to.index,
      intensity: to.intensity,
      hue: interpolateHue(from.hue, to.hue, progress),
      saturation: clampByte(from.saturation + ((to.saturation - from.saturation) * progress)),
    };
  }

  private async transitionToStep(step: HsiStep, mode6RunValue = 0) {
    const currentTransitionId = ++this.transitionId;
    if (this.hsi.enabled) {
      this.hsi.setActiveStep(step);
      await this.sendDMXStep(step, mode6RunValue);
      this.lastSentStep = step;
      return;
    }

    if (!this.lastSentStep || this.config.transitionFrames <= 1 || this.config.transitionIntervalMs <= 0) {
      await this.sendDMXStep(step, mode6RunValue);
      this.lastSentStep = step;
      return;
    }

    for (let frame = 1; frame <= this.config.transitionFrames; frame += 1) {
      if (currentTransitionId !== this.transitionId) {
        return;
      }

      const progress = frame / this.config.transitionFrames;
      const interpolated = this.interpolateStep(this.lastSentStep, step, progress);
      await this.sendDMXStep(interpolated, frame === this.config.transitionFrames ? mode6RunValue : 0);
      if (frame < this.config.transitionFrames) {
        await delay(this.config.transitionIntervalMs);
      }
    }

    this.lastSentStep = step;
  }

  private logStartup() {
    console.log(`Clocked HSI sequencer listening on ${this.config.listenHost}:${this.config.listenPort}`);
    console.log(`DMX target ${this.config.dmxHost}:${this.config.dmxPort} base=${this.config.base} steps=${this.config.stepCount} intensity=${Math.round(this.config.stepIntensity * 100)}% minSat=${this.config.minSaturation} seed=${this.config.seed}`);
    console.log(`Kick envelope ${this.config.kickAddress} ${this.config.kickMemoryRate > 0 ? 'learns HSI intensity memory' : 'scales HSI intensity live'}`);
    console.log(`Intensity memory ${this.config.kickMemoryRate > 0 ? `enabled rate=${this.config.kickMemoryRate}; live output scale disabled` : 'disabled'}`);
    console.log(`Kick sample mode=${this.config.kickSampleMode} stale timeout=${this.config.kickSilenceMs > 0 ? `${this.config.kickSilenceMs}ms` : 'disabled'}`);
    console.log(`Percussion envelope ${this.config.percussionAddress} sample mode=${this.config.percussionSampleMode} stale timeout=${this.config.percussionSilenceMs > 0 ? `${this.config.percussionSilenceMs}ms` : 'disabled'}`);
    console.log(`Percussion live accent amount=${this.config.percussionAccentAmount} decay=${this.config.percussionAccentDecay}`);
    console.log(`Parameter locks ${this.parameterLocks.length > 0 ? this.parameterLocks.map((lock) => `${lock.name} step=${lock.step} ${lock.parameter} amount=${lock.amount} rate=${lock.memoryRate}`).join('; ') : 'none'}`);
    console.log(`Intensity source switch every ${this.config.intensitySourceSwitchBeats} beats blendRate=${this.config.intensitySourceBlendRate} normalize=${this.config.intensityNormalize ? 'on' : 'off'}`);
    console.log(`LFO hue ${this.config.lfoHueAmount > 0 ? `enabled address=${this.config.lfoAddress} amount=${this.config.lfoHueAmount} memoryRate=${this.config.lfoHueMemoryRate}` : 'disabled'}`);
    console.log(`LFO stale timeout ${this.config.lfoSilenceMs > 0 ? `${this.config.lfoSilenceMs}ms` : 'disabled'}`);
    console.log(`HSI renderer ${this.hsi.enabled ? `enabled fps=${this.config.hsiRenderFps} intensity attack/release=${this.config.hsiIntensityAttackMs}/${this.config.hsiIntensityReleaseMs}ms hue=${this.config.hsiHueSlewMs}ms sat=${this.config.hsiSaturationSlewMs}ms baseScale=${this.config.hsiBaseIntensityScale} live kick=${this.config.hsiLiveKickAmount} percussion=${this.config.hsiLivePercussionAmount} release=${this.config.hsiLiveAccentReleaseMs}ms` : 'disabled; HSI sends on clock steps'}`);
    console.log(`Diagnostic mode ${this.config.diagnosticMode || 'off'}`);
    console.log(`Transport gate ${this.config.ignorePlayState ? 'disabled; advancing even while stopped' : 'enabled; holding while stopped'}`);
    console.log(`Color slew ${this.config.transitionFrames} frames every ${this.config.transitionIntervalMs}ms`);
    console.log(`Startup cue ${this.config.startupCueMs > 0 ? `white for ${this.config.startupCueMs}ms before clock listening` : 'disabled'}`);
    console.log(`Black steps ${this.config.blackStepNumbers.size > 0 ? Array.from(this.config.blackStepNumbers).sort((a, b) => a - b).join(',') : 'none'}`);
    console.log(`Mode 6 bases ${this.config.mode6Bases.length > 0 ? this.config.mode6Bases.join(',') : 'none'}${this.config.mode6ForceBlack ? ' forced black' : this.config.mode6SimpleFirstHalf ? ` simple first-half effect=${this.config.mode6SimpleEffect} intensity=${Math.round(this.config.mode6SimpleIntensity * 100)}%` : ` shared intensity=${Math.round(this.config.mode6Intensity * 100)}% floor=${Math.round(this.config.mode6FloorIntensity * 100)}% memoryRate=${this.config.mode6MemoryRate} accent=${this.config.mode6AccentAmount} pulse=${this.config.mode6PulseMin}-${this.config.mode6PulseMax}`}`);
    console.log(`Mode 6 retrigger ${this.config.mode6ForceBlack ? 'disabled by force-black' : this.config.mode6SimpleFirstHalf ? 'clock-step only; no timer reset' : this.config.mode6RetriggerStepNumbers.size > 0 ? `steps=${Array.from(this.config.mode6RetriggerStepNumbers).sort((a, b) => a - b).join(',')} hold=${this.config.mode6RetriggerMs}ms` : 'disabled'}`);
    console.log(`Mode 6 step effects ${this.config.mode6StepEffects.size > 0 ? Array.from(this.config.mode6StepEffects.entries()).map(([step, effect]) => `${step}:${effect}`).join(',') : 'none'}`);
    console.log(`Mode 6 random steps ${this.config.mode6RandomStepChances.size > 0 ? Array.from(this.config.mode6RandomStepChances.entries()).map(([step, chance]) => `${step}:${Math.round(chance * 100)}%`).join(',') : 'none'} effects=${this.config.mode6RandomEffects.join(',') || 'none'}`);
    console.log('Mode 6 inactive steps send one blackout, then leave fixtures untouched until the next active step');
    for (const step of this.steps) {
      console.log(`Step ${step.index + 1}: intensity=${Math.round(step.intensity * 100)}% hue=${step.hue} saturation=${step.saturation}`);
    }
  }
}
