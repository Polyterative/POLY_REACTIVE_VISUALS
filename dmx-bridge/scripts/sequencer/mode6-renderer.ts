import { dmxBlock, mergeDmxPatches, type DmxPatch } from '../../src/common/dmx';
import { clampByte, clampUnit, lerp, toDMXIntensity } from './math';
import type { HsiStep, SequenceDefinition, SequencerConfig } from './types';

const MODE6_PULSING_SELECT = 50;
const MODE6_STATIC_PARAMS = [10, 0, 255, 0];
const MODE6_PRESET_PARAMS: Record<number, number[]> = {
  0: [80, 0, 0, 0],
  10: [101, 0, 80, 0],
  20: [10, 110, 0, 0],
  30: [10, 60, 0, 40],
  40: [0, 128, 120, 99],
  60: [80, 0, 0, 0],
  70: [255, 60, 0, 0],
  80: [80, 0, 0, 0],
};

export class Mode6Renderer {
  private currentSelect = MODE6_PULSING_SELECT;
  private blackoutLatched = false;
  private retriggerId = 0;
  private readonly activeRandomEffects = new Map<number, number>();

  constructor(
    private readonly config: SequencerConfig,
    private readonly steps: HsiStep[],
    private readonly mode6Memory: number[],
    private readonly random: () => number,
    private readonly getLiveState: () => { kickEnvelope: number; percussionAccent: number; bassEnvelope: number; leadEnvelope: number; lfoValue: number },
    private readonly getSequence?: () => SequenceDefinition | null,
  ) {}

  blackoutValues(): DmxPatch {
    return mergeDmxPatches(...this.config.mode6Bases.map((mode6Base) => dmxBlock(mode6Base, [0, 0, 0, 0, 0, 0, 0])));
  }

  runValues(runValue: number): DmxPatch {
    return this.config.mode6Bases.map((mode6Base) => [mode6Base + 1, runValue] as const);
  }

  shouldRetrigger(step: HsiStep) {
    if (this.config.mode6Mode === 'forceBlack') {
      return false;
    }

    if (this.config.mode6Mode === 'simpleFirstHalf') {
      return this.config.mode6Bases.length > 0 && step.index === 0;
    }

    const sequenceMode6 = this.getSequence?.()?.mode6;
    const retriggerStepNumbers = sequenceMode6?.retriggerStepNumbers ?? this.config.mode6RetriggerStepNumbers;
    const stepEffects = sequenceMode6?.stepEffects ?? this.config.mode6StepEffects;
    return this.config.mode6Bases.length > 0
      && this.config.mode6RetriggerMs > 0
      && (retriggerStepNumbers.has(step.index + 1)
        || stepEffects.has(step.index + 1)
        || this.activeRandomEffects.has(step.index + 1));
  }

  isActiveStep(step: HsiStep) {
    const activeStepNumbers = this.getSequence?.()?.mode6.activeStepNumbers ?? this.config.mode6ActiveStepNumbers;
    return activeStepNumbers.size === 0
      || activeStepNumbers.has(step.index + 1)
      || this.activeRandomEffects.has(step.index + 1);
  }

  prepareRandomStep(step: HsiStep) {
    const stepNumber = step.index + 1;
    this.activeRandomEffects.delete(stepNumber);

    const randomStepChances = this.getSequence?.()?.mode6.randomStepChances ?? this.config.mode6RandomStepChances;
    const chance = randomStepChances.get(stepNumber);
    if (chance === undefined) {
      return;
    }

    const roll = this.random();
    if (roll >= chance) {
      console.log(`Mode 6 random step ${stepNumber}: black roll=${roll.toFixed(2)} chance=${chance}`);
      return;
    }

    const effect = this.chooseRandomEffect();
    this.activeRandomEffects.set(stepNumber, effect);
    console.log(`Mode 6 random step ${stepNumber}: effect=${effect} roll=${roll.toFixed(2)} chance=${chance}`);
  }

  valuesFor(step: HsiStep, runValue = 0): DmxPatch {
    if (this.config.mode6Bases.length === 0) {
      return [];
    }

    if (this.config.mode6Mode === 'forceBlack') {
      return this.blackoutValues();
    }

    if (this.config.mode6Mode === 'simpleFirstHalf') {
      return this.simpleFirstHalfValuesFor(step, runValue);
    }

    const isActiveStep = this.isActiveStep(step);
    if (!isActiveStep) {
      // PT2c Mode 6 FX latch internally; intensity/run zero alone can leave the previous FX engine moving.
      return this.blackoutLatched ? [] : this.blackoutValues();
    }

    const { kickEnvelope, percussionAccent, bassEnvelope, leadEnvelope, lfoValue } = this.getLiveState();
    const sequenceMode6 = this.getSequence?.()?.mode6;
    const mode6Intensity = sequenceMode6?.intensity ?? this.config.mode6Intensity;
    const mode6AccentAmount = sequenceMode6?.accentAmount ?? this.config.mode6AccentAmount;
    const learnedIntensity = this.config.mode6MemoryRate > 0 ? this.mode6Memory[step.index] : mode6Intensity;
    const liveAccent = Math.max(
      kickEnvelope,
      percussionAccent,
      bassEnvelope * this.config.bassMode6Amount,
      leadEnvelope * this.config.leadMode6Amount,
    ) * mode6AccentAmount;
    const outputMode6Intensity = clampUnit(Math.max(this.config.mode6FloorIntensity, learnedIntensity) + (liveAccent * mode6Intensity));
    const lfoOffset = Math.round((lfoValue - 0.5) * 32);
    const mode6Hue = clampByte((step.hue + lfoOffset + 256) % 256);
    const pulseAmount = mode6Intensity > 0 ? clampUnit(outputMode6Intensity / mode6Intensity) : 0;
    const pulseShape = clampByte(lerp(this.config.mode6PulseMin, this.config.mode6PulseMax, pulseAmount));
    const mode6Select = this.selectForStep(step);
    const mode6Params = this.paramsFor(mode6Select, pulseShape, mode6Hue);

    return mergeDmxPatches(...this.config.mode6Bases.map((mode6Base) => dmxBlock(mode6Base, [
      toDMXIntensity(outputMode6Intensity),
      runValue,
      mode6Select,
      mode6Params[0],
      mode6Params[1],
      mode6Params[2],
      mode6Params[3],
    ])));
  }

  markStepComplete(step: HsiStep) {
    if (this.config.mode6Bases.length > 0 && this.config.mode6Mode === 'live') {
      this.blackoutLatched = !this.isActiveStep(step);
    }
  }

  markBlackoutSent() {
    this.blackoutLatched = true;
  }

  cancelRunReset() {
    this.retriggerId += 1;
  }

  resetForSequence() {
    this.activeRandomEffects.clear();
    this.blackoutLatched = false;
    this.cancelRunReset();
  }

  scheduleRunReset(sendRunValue: (runValue: number) => void) {
    if (this.config.mode6Mode !== 'live') {
      return;
    }

    const currentRetriggerId = ++this.retriggerId;
    setTimeout(() => {
      if (currentRetriggerId !== this.retriggerId) {
        return;
      }
      sendRunValue(0);
    }, this.config.mode6RetriggerMs);
  }

  private chooseRandomEffect() {
    const effects = this.getSequence?.()?.mode6.randomEffects ?? this.config.mode6RandomEffects;
    const index = Math.floor(this.random() * effects.length);
    return effects[index] ?? MODE6_PULSING_SELECT;
  }

  private selectForStep(step: HsiStep) {
    const stepEffects = this.getSequence?.()?.mode6.stepEffects ?? this.config.mode6StepEffects;
    const stepEffect = stepEffects.get(step.index + 1);
    if (stepEffect !== undefined) {
      this.currentSelect = stepEffect;
      return this.currentSelect;
    }

    const randomEffect = this.activeRandomEffects.get(step.index + 1);
    if (randomEffect !== undefined) {
      this.currentSelect = randomEffect;
    }
    return this.currentSelect;
  }

  private paramsFor(select: number, pulseShape: number, hue: number): number[] {
    if (select === MODE6_PULSING_SELECT) {
      return [pulseShape, hue, MODE6_STATIC_PARAMS[2], MODE6_STATIC_PARAMS[3]];
    }

    return MODE6_PRESET_PARAMS[select] ?? [pulseShape, hue, MODE6_STATIC_PARAMS[2], MODE6_STATIC_PARAMS[3]];
  }

  private simpleFirstHalfValuesFor(step: HsiStep, runValue = 0): DmxPatch {
    const firstBase = this.config.mode6Bases[0];
    if (firstBase === undefined) {
      return [];
    }

    const active = step.index < Math.ceil(this.steps.length / 2);
    const activeParams = this.paramsFor(this.config.mode6SimpleEffect, this.config.mode6PulseMax, 0);
    const patches: DmxPatch[] = [
      dmxBlock(firstBase, [
        active ? toDMXIntensity(this.config.mode6SimpleIntensity) : 0,
        active ? runValue : 0,
        this.config.mode6SimpleEffect,
        activeParams[0],
        activeParams[1],
        activeParams[2],
        activeParams[3],
      ]),
    ];

    for (const mode6Base of this.config.mode6Bases.slice(1)) {
      patches.push(dmxBlock(mode6Base, [
        0,
        0,
        this.config.mode6SimpleEffect,
        activeParams[0],
        activeParams[1],
        activeParams[2],
        activeParams[3],
      ]));
    }

    return mergeDmxPatches(...patches);
  }
}
