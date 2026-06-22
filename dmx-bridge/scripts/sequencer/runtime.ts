import { Server, type OscMessage } from 'node-osc';
import { mergeDmxPatches, type DmxPatch } from '../../src/common/dmx';
import { DmxBus } from './dmx-bus';
import { hsiValuesFor, HsiRenderer } from './hsi-renderer';
import { LiveEnergyTracker } from './live-energy';
import { clampByte, interpolateHue, mulberry32 } from './math';
import { LoopMemory } from './loop-memory';
import { Mode6Renderer } from './mode6-renderer';
import { parseSequencerOscEvent, type SequencerOscEvent } from './osc-messages';
import { SequenceArranger } from './sequence-arranger';
import { createSequenceBank } from './sequence-bank';
import { EnvelopeSignal, LfoSignal } from './signals';
import { createParameterLocks, createSteps } from './steps';
import { TransportGate } from './transport';
import type { HsiStep, SequenceDefinition, SequencerConfig } from './types';

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ClockedHsiSequencer {
  private readonly dmxBus: DmxBus;
  private steps: HsiStep[];
  private baseHues: number[];
  private readonly mode6Memory: number[];
  private readonly parameterLocks: ReturnType<typeof createParameterLocks>;
  private readonly kick = new EnvelopeSignal();
  private readonly percussion = new EnvelopeSignal();
  private readonly bass = new EnvelopeSignal();
  private readonly lead = new EnvelopeSignal();
  private readonly atmospheres = new EnvelopeSignal();
  private readonly masterLow = new EnvelopeSignal();
  private readonly masterMid = new EnvelopeSignal();
  private readonly masterHigh = new EnvelopeSignal();
  private readonly lfo = new LfoSignal();
  private readonly mode6: Mode6Renderer;
  private readonly hsi: HsiRenderer;
  private readonly transport: TransportGate;
  private readonly loopMemory: LoopMemory;
  private readonly liveEnergy: LiveEnergyTracker;
  private readonly sequenceBank: SequenceDefinition[];
  private readonly arranger: SequenceArranger | null;
  private server?: Server;
  private lastSentStep: HsiStep | null = null;
  private transitionId = 0;
  private percussionAccent = 0;

  constructor(private readonly config: SequencerConfig) {
    this.dmxBus = new DmxBus(config.dmxHost, config.dmxPort);
    this.liveEnergy = new LiveEnergyTracker({
      bass: config.bassEnergyWeight,
      lead: config.leadEnergyWeight,
      master: config.masterEnergyWeight,
    });
    this.sequenceBank = createSequenceBank(config);
    this.arranger = this.sequenceBank.length > 0
      ? new SequenceArranger(this.sequenceBank, config.seed, config.sequenceEnergyChangeBeats)
      : null;
    this.steps = this.arranger?.active.hsi.steps ?? createSteps(config);
    this.baseHues = this.steps.map((step) => step.hue);
    this.mode6Memory = new Array<number>(this.steps.length).fill(config.mode6FloorIntensity);
    this.parameterLocks = createParameterLocks(config);
    this.transport = new TransportGate(config.ignorePlayState);
    this.loopMemory = new LoopMemory({
      config,
      steps: this.steps,
      baseHues: this.baseHues,
      baseSaturations: this.steps.map((step) => step.saturation),
      mode6Memory: this.mode6Memory,
      parameterLocks: this.parameterLocks,
      kick: this.kick,
      percussion: this.percussion,
      bass: this.bass,
      lead: this.lead,
      atmospheres: this.atmospheres,
      lfo: this.lfo,
    });
    this.mode6 = new Mode6Renderer(
      config,
      this.steps,
      this.mode6Memory,
      mulberry32((config.seed ^ 0xB5297A4D) >>> 0),
      () => ({
        kickEnvelope: this.kick.latest,
        percussionAccent: this.percussionAccent,
        bassEnvelope: this.bass.latest,
        leadEnvelope: this.lead.latest,
        lfoValue: this.lfo.value,
      }),
      () => this.activeSequence(),
    );
    this.hsi = new HsiRenderer(
      config,
      (values) => this.dmxBus.send(values),
      () => this.transport.held,
      () => this.kick.latest,
      () => this.liveEnergy.current,
      () => this.activeSequence(),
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
    this.dmxBus.close();
    process.exit(0);
  }

  private async handleMessage(message: OscMessage) {
    const event = parseSequencerOscEvent(message, this.config);
    if (event.type === 'clockStep') {
      await this.handleClockStep(event);
      return;
    }
    this.handleControlEvent(event);
  }

  private handleControlEvent(event: SequencerOscEvent) {
    if (event.type === 'envelope') {
      const signal = this.signalFor(event.source);
      const value = signal.record(event.value);
      this.liveEnergy.recordEnvelope(event.source, value);
      if (event.source === 'percussion') {
        this.percussionAccent = Math.max(this.percussionAccent, value);
      }
      if (this.hsi.canApplyLiveEnvelope()) {
        if (event.source === 'kick') {
          this.hsi.recordKickEnvelope(value);
        } else if (event.source === 'percussion') {
          this.hsi.recordPercussionEnvelope(value);
        } else if (event.source === 'bass') {
          this.hsi.recordBassEnvelope(value);
        } else if (event.source === 'lead') {
          this.hsi.recordLeadEnvelope(value);
        } else if (event.source === 'atmospheres') {
          this.hsi.recordAtmospheresEnvelope(value);
        } else if (event.source === 'masterLow') {
          this.hsi.recordBassEnvelope(value * this.config.masterEnergyWeight);
        } else if (event.source === 'masterHigh') {
          this.hsi.recordLeadEnvelope(value * this.config.masterEnergyWeight);
        }
      }
      return;
    }

    if (event.type === 'lfo') {
      const value = this.lfo.record(event.value);
      this.liveEnergy.recordLfo(value);
    }
  }

  private async handleClockStep(event: Extract<SequencerOscEvent, { type: 'clockStep' }>) {
    const transition = this.transport.consumePlayState(event.isPlaying);
    if (transition) {
      await this.handleTransportChange(transition.isPlaying);
    }

    const wasWaitingForDownbeat = this.transport.snapshot().waitingForDownbeat;
    if (this.transport.shouldHoldStep(event.isPlaying, event.clockStep, event.beat)) {
      return;
    }

    const sequencePosition = event.clockStep % this.steps.length;
    const clockPosition = { beat: event.beat, bar: event.bar };
    if (wasWaitingForDownbeat && sequencePosition === 0) {
      this.arranger?.resetPhrase(clockPosition);
      console.log(`Clock synchronized on downbeat beat=${event.beat.toFixed(3)} bar=${event.bar}`);
    }
    const liveEnergy = this.liveEnergy.sampleStep();
    const countdown = this.arranger?.countdown(clockPosition, sequencePosition, this.steps.length);
    const countdownText = countdown
      ? ` nextSteps=${countdown.stepsRemaining}/${countdown.phraseSteps} nextBeats=${countdown.beatsRemaining.toFixed(1)}`
      : '';
    console.log(`Energy liveScore=${liveEnergy.score.toFixed(2)} target=${liveEnergy.targetEnergy} kick=${liveEnergy.kick.toFixed(2)} percussion=${liveEnergy.percussion.toFixed(2)} bass=${liveEnergy.bass.toFixed(2)} lead=${liveEnergy.lead.toFixed(2)} atmospheres=${liveEnergy.atmospheres.toFixed(2)} masterLow=${liveEnergy.masterLow.toFixed(2)} masterMid=${liveEnergy.masterMid.toFixed(2)} masterHigh=${liveEnergy.masterHigh.toFixed(2)} masterShape=${liveEnergy.masterShape} masterBrightness=${liveEnergy.masterBrightness.toFixed(2)} masterDamping=${liveEnergy.masterDamping.toFixed(2)} masterTilt=${liveEnergy.masterTilt.toFixed(2)} masterFocus=${liveEnergy.masterFocus.toFixed(2)} pulse=${liveEnergy.pulse.toFixed(2)} density=${liveEnergy.density.toFixed(2)} harmonic=${liveEnergy.harmonic.toFixed(2)} brightness=${liveEnergy.brightness.toFixed(2)} momentum=${liveEnergy.momentum.toFixed(2)} lfoMotion=${liveEnergy.lfoMotion.toFixed(2)}${countdownText}`);
    this.maybeSwitchSequence(event, sequencePosition, liveEnergy);
    const isNewLoop = this.transport.isStartOfLoop(sequencePosition);
    if (isNewLoop) {
      this.loopMemory.applyLoop(Number.isFinite(event.beat) ? event.beat : 0);
    }
    this.transport.commitStep(event.clockStep, sequencePosition);
    this.percussionAccent *= this.config.percussionAccentDecay;
    this.loopMemory.recordSample(sequencePosition);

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
    console.log(`DMX step=${step.index + 1}/${this.steps.length} beat=${event.beat.toFixed(3)} bar=${event.bar} bpm=${event.bpm.toFixed(2)}`);
  }

  private activeSequence() {
    return this.arranger?.active ?? null;
  }

  private signalFor(source: 'kick' | 'percussion' | 'bass' | 'lead' | 'atmospheres' | 'masterLow' | 'masterMid' | 'masterHigh') {
    if (source === 'kick') {
      return this.kick;
    }
    if (source === 'percussion') {
      return this.percussion;
    }
    if (source === 'bass') {
      return this.bass;
    }
    if (source === 'lead') {
      return this.lead;
    }
    if (source === 'atmospheres') {
      return this.atmospheres;
    }
    if (source === 'masterLow') {
      return this.masterLow;
    }
    if (source === 'masterMid') {
      return this.masterMid;
    }
    return this.masterHigh;
  }

  private maybeSwitchSequence(event: Extract<SequencerOscEvent, { type: 'clockStep' }>, sequencePosition: number, liveEnergy = this.liveEnergy.current) {
    const transition = this.arranger?.maybeSwitch({ beat: event.beat, bar: event.bar }, sequencePosition, liveEnergy);
    if (!transition) {
      return;
    }

    this.steps = transition.current.hsi.steps;
    this.baseHues = transition.current.hsi.baseHues;
    this.loopMemory.setSequence(this.steps, this.baseHues, this.steps.map((step) => step.saturation), this.mode6Memory);
    this.mode6.resetForSequence();
    const countdown = this.arranger?.countdown({ beat: event.beat, bar: event.bar }, sequencePosition, this.steps.length);
    const countdownText = countdown
      ? ` nextSteps=${countdown.stepsRemaining}/${countdown.phraseSteps} nextBeats=${countdown.beatsRemaining.toFixed(1)}`
      : '';
    console.log(`Sequence ${transition.previous.id} -> ${transition.current.id} sequenceEnergy=${transition.current.energy} sequenceRating=${transition.current.sequenceRating.toFixed(2)} liveScore=${transition.liveEnergy.score.toFixed(2)} target=${transition.liveEnergy.targetEnergy} phrase=${transition.current.phraseBeats}${countdownText}`);
  }

  private async handleTransportChange(isPlaying: boolean) {
    if (isPlaying && !this.config.ignorePlayState) {
      console.log('Clock transport play; waiting for step 1 downbeat');
    }
    if (!isPlaying) {
      this.mode6.cancelRunReset();
      await Promise.all([
        this.sendMode6Blackout(),
        Promise.resolve(this.hsi.blackout()),
      ]);
    }
    console.log(`Clock transport ${isPlaying ? 'play' : 'stop'}`);
  }

  private valuesFor(step: HsiStep, mode6RunValue = 0): DmxPatch {
    return mergeDmxPatches(
      this.hsi.enabled ? [] : hsiValuesFor(this.config, step, this.kick.latest, this.percussionAccent, this.activeSequence()?.hsi),
      this.mode6.valuesFor(step, mode6RunValue),
    );
  }

  private fixtureInitValues(step: HsiStep): DmxPatch {
    return mergeDmxPatches(
      hsiValuesFor(this.config, step, this.kick.latest, this.percussionAccent, this.activeSequence()?.hsi),
      [[this.config.base + 5, 0] as const],
      this.mode6.blackoutValues(),
    );
  }

  private async sendDMXStep(step: HsiStep, mode6RunValue = 0) {
    const values = this.valuesFor(step, mode6RunValue);
    if (values.length === 0) {
      this.mode6.markStepComplete(step);
      return;
    }

    await this.dmxBus.sendAndWait(values);
    this.mode6.markStepComplete(step);
  }

  private sendFixtureInit(step: HsiStep) {
    return this.dmxBus.sendAndWait(this.fixtureInitValues(step));
  }

  private sendMode6RunValue(runValue: number) {
    return this.dmxBus.sendAndWait(this.mode6.runValues(runValue));
  }

  private async sendMode6Blackout() {
    const values = this.mode6.blackoutValues();
    if (values.length === 0) {
      return;
    }
    await this.dmxBus.sendAndWait(values);
    this.mode6.markBlackoutSent();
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
    console.log(`Bass envelope ${this.config.bassAddress} sample mode=${this.config.bassSampleMode} stale timeout=${this.config.bassSilenceMs > 0 ? `${this.config.bassSilenceMs}ms` : 'disabled'} energyWeight=${this.config.bassEnergyWeight} intensityAmount=${this.config.bassIntensityAmount} mode6Amount=${this.config.bassMode6Amount}`);
    console.log(`Lead envelope ${this.config.leadAddress} sample mode=${this.config.leadSampleMode} stale timeout=${this.config.leadSilenceMs > 0 ? `${this.config.leadSilenceMs}ms` : 'disabled'} energyWeight=${this.config.leadEnergyWeight} hueAmount=${this.config.leadHueAmount} saturationAmount=${this.config.leadSaturationAmount} mode6Amount=${this.config.leadMode6Amount}`);
    console.log(`Atmospheres envelope ${this.config.atmospheresAddress} sample mode=${this.config.atmospheresSampleMode} stale timeout=${this.config.atmospheresSilenceMs > 0 ? `${this.config.atmospheresSilenceMs}ms` : 'disabled'} HSI jitter=${this.config.hsiAtmospheresJitterAmount}`);
    console.log(`Master spectrum low=${this.config.masterLowAddress} mid=${this.config.masterMidAddress} high=${this.config.masterHighAddress} energyWeight=${this.config.masterEnergyWeight}`);
    console.log(`Parameter locks ${this.parameterLocks.length > 0 ? this.parameterLocks.map((lock) => `${lock.name} step=${lock.step} ${lock.parameter} amount=${lock.amount} rate=${lock.memoryRate}`).join('; ') : 'none'}`);
    console.log(`Intensity source switch every ${this.config.intensitySourceSwitchBeats} beats blendRate=${this.config.intensitySourceBlendRate} normalize=${this.config.intensityNormalize ? 'on' : 'off'}`);
    console.log(`LFO hue ${this.config.lfoHueAmount > 0 ? `enabled address=${this.config.lfoAddress} amount=${this.config.lfoHueAmount} memoryRate=${this.config.lfoHueMemoryRate}` : 'disabled'}`);
    console.log(`LFO stale timeout ${this.config.lfoSilenceMs > 0 ? `${this.config.lfoSilenceMs}ms` : 'disabled'}`);
    console.log(`HSI renderer ${this.hsi.enabled ? `enabled fps=${this.config.hsiRenderFps} intensity attack/release=${this.config.hsiIntensityAttackMs}/${this.config.hsiIntensityReleaseMs}ms hue=${this.config.hsiHueSlewMs}ms sat=${this.config.hsiSaturationSlewMs}ms baseScale=${this.config.hsiBaseIntensityScale} live kick=${this.config.hsiLiveKickAmount} percussion=${this.config.hsiLivePercussionAmount} bass=${this.config.hsiLiveBassAmount} lead=${this.config.hsiLiveLeadAmount} tension intensity=${this.config.hsiTensionIntensityAmount} hue=${this.config.hsiTensionHueAmount} sat=${this.config.hsiTensionSaturationAmount} release=${this.config.hsiLiveAccentReleaseMs}ms` : 'disabled; HSI sends on clock steps'}`);
    console.log(`Diagnostic mode ${this.config.diagnosticMode || 'off'}`);
    console.log(`Transport gate ${this.config.ignorePlayState ? 'disabled; advancing even while stopped' : 'enabled; holding while stopped'}`);
    console.log(`Color slew ${this.config.transitionFrames} frames every ${this.config.transitionIntervalMs}ms`);
    console.log(`Startup cue ${this.config.startupCueMs > 0 ? `white for ${this.config.startupCueMs}ms before clock listening` : 'disabled'}`);
    console.log(`Black steps ${this.config.blackStepNumbers.size > 0 ? Array.from(this.config.blackStepNumbers).sort((a, b) => a - b).join(',') : 'none'}`);
    console.log(this.sequenceBank.length > 0
      ? `Sequence bank enabled size=${this.sequenceBank.length} active=${this.activeSequence()?.id} sequenceEnergy=${this.activeSequence()?.energy} sequenceRating=${this.activeSequence()?.sequenceRating.toFixed(2)} phrase=${this.activeSequence()?.phraseBeats}`
      : 'Sequence bank disabled; using one fixed sequence');
    console.log(`Mode 6 bases ${this.config.mode6Bases.length > 0 ? this.config.mode6Bases.join(',') : 'none'}${this.config.mode6Mode === 'forceBlack' ? ' forced black' : this.config.mode6Mode === 'simpleFirstHalf' ? ` simple first-half effect=${this.config.mode6SimpleEffect} intensity=${Math.round(this.config.mode6SimpleIntensity * 100)}%` : ` shared intensity=${Math.round(this.config.mode6Intensity * 100)}% floor=${Math.round(this.config.mode6FloorIntensity * 100)}% memoryRate=${this.config.mode6MemoryRate} accent=${this.config.mode6AccentAmount} pulse=${this.config.mode6PulseMin}-${this.config.mode6PulseMax}`}`);
    console.log(`Mode 6 retrigger ${this.config.mode6Mode === 'forceBlack' ? 'disabled by force-black' : this.config.mode6Mode === 'simpleFirstHalf' ? 'clock-step only; no timer reset' : this.config.mode6RetriggerStepNumbers.size > 0 ? `steps=${Array.from(this.config.mode6RetriggerStepNumbers).sort((a, b) => a - b).join(',')} hold=${this.config.mode6RetriggerMs}ms` : 'disabled'}`);
    console.log(`Mode 6 step effects ${this.config.mode6StepEffects.size > 0 ? Array.from(this.config.mode6StepEffects.entries()).map(([step, effect]) => `${step}:${effect}`).join(',') : 'none'}`);
    console.log(`Mode 6 random steps ${this.config.mode6RandomStepChances.size > 0 ? Array.from(this.config.mode6RandomStepChances.entries()).map(([step, chance]) => `${step}:${Math.round(chance * 100)}%`).join(',') : 'none'} effects=${this.config.mode6RandomEffects.join(',') || 'none'}`);
    console.log('Mode 6 inactive steps send one blackout, then leave fixtures untouched until the next active step');
    for (const step of this.steps) {
      console.log(`Step ${step.index + 1}: intensity=${Math.round(step.intensity * 100)}% hue=${step.hue} saturation=${step.saturation}`);
    }
  }
}
