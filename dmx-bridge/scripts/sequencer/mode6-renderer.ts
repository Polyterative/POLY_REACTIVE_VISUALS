import { clampByte, clampUnit, lerp, toDMXIntensity } from './math';
import type { HsiStep, SequencerConfig } from './types';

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
    private readonly getLiveState: () => { kickEnvelope: number; percussionAccent: number; lfoValue: number },
  ) {}

  blackoutValues() {
    return this.config.mode6Bases.flatMap((mode6Base) => [
      mode6Base, 0,
      mode6Base + 1, 0,
      mode6Base + 2, 0,
      mode6Base + 3, 0,
      mode6Base + 4, 0,
      mode6Base + 5, 0,
      mode6Base + 6, 0,
    ]);
  }

  runValues(runValue: number) {
    return this.config.mode6Bases.flatMap((mode6Base) => [
      mode6Base + 1, runValue,
    ]);
  }

  shouldRetrigger(step: HsiStep) {
    if (this.config.mode6ForceBlack) {
      return false;
    }

    if (this.config.mode6SimpleFirstHalf) {
      return this.config.mode6Bases.length > 0 && step.index === 0;
    }

    return this.config.mode6Bases.length > 0
      && this.config.mode6RetriggerMs > 0
      && (this.config.mode6RetriggerStepNumbers.has(step.index + 1)
        || this.config.mode6StepEffects.has(step.index + 1)
        || this.activeRandomEffects.has(step.index + 1));
  }

  isActiveStep(step: HsiStep) {
    return this.config.mode6ActiveStepNumbers.size === 0
      || this.config.mode6ActiveStepNumbers.has(step.index + 1)
      || this.activeRandomEffects.has(step.index + 1);
  }

  prepareRandomStep(step: HsiStep) {
    const stepNumber = step.index + 1;
    this.activeRandomEffects.delete(stepNumber);

    const chance = this.config.mode6RandomStepChances.get(stepNumber);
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

  valuesFor(step: HsiStep, runValue = 0) {
    if (this.config.mode6Bases.length === 0) {
      return [];
    }

    if (this.config.mode6ForceBlack) {
      return this.blackoutValues();
    }

    if (this.config.mode6SimpleFirstHalf) {
      return this.simpleFirstHalfValuesFor(step, runValue);
    }

    const isActiveStep = this.isActiveStep(step);
    if (!isActiveStep) {
      // PT2c Mode 6 FX latch internally; intensity/run zero alone can leave the previous FX engine moving.
      return this.blackoutLatched ? [] : this.blackoutValues();
    }

    const { kickEnvelope, percussionAccent, lfoValue } = this.getLiveState();
    const learnedIntensity = this.config.mode6MemoryRate > 0 ? this.mode6Memory[step.index] : this.config.mode6Intensity;
    const liveAccent = Math.max(kickEnvelope, percussionAccent) * this.config.mode6AccentAmount;
    const outputMode6Intensity = clampUnit(Math.max(this.config.mode6FloorIntensity, learnedIntensity) + (liveAccent * this.config.mode6Intensity));
    const lfoOffset = Math.round((lfoValue - 0.5) * 32);
    const mode6Hue = clampByte((step.hue + lfoOffset + 256) % 256);
    const pulseAmount = this.config.mode6Intensity > 0 ? clampUnit(outputMode6Intensity / this.config.mode6Intensity) : 0;
    const pulseShape = clampByte(lerp(this.config.mode6PulseMin, this.config.mode6PulseMax, pulseAmount));
    const mode6Select = this.selectForStep(step);
    const mode6Params = this.paramsFor(mode6Select, pulseShape, mode6Hue);

    return this.config.mode6Bases.flatMap((mode6Base) => [
      mode6Base, toDMXIntensity(outputMode6Intensity),
      mode6Base + 1, runValue,
      mode6Base + 2, mode6Select,
      mode6Base + 3, mode6Params[0],
      mode6Base + 4, mode6Params[1],
      mode6Base + 5, mode6Params[2],
      mode6Base + 6, mode6Params[3],
    ]);
  }

  markStepComplete(step: HsiStep) {
    if (this.config.mode6Bases.length > 0 && !this.config.mode6ForceBlack && !this.config.mode6SimpleFirstHalf) {
      this.blackoutLatched = !this.isActiveStep(step);
    }
  }

  markBlackoutSent() {
    this.blackoutLatched = true;
  }

  cancelRunReset() {
    this.retriggerId += 1;
  }

  scheduleRunReset(sendRunValue: (runValue: number) => void) {
    if (this.config.mode6ForceBlack || this.config.mode6SimpleFirstHalf) {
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
    const index = Math.floor(this.random() * this.config.mode6RandomEffects.length);
    return this.config.mode6RandomEffects[index] ?? MODE6_PULSING_SELECT;
  }

  private selectForStep(step: HsiStep) {
    const stepEffect = this.config.mode6StepEffects.get(step.index + 1);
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

  private simpleFirstHalfValuesFor(step: HsiStep, runValue = 0) {
    const firstBase = this.config.mode6Bases[0];
    if (!firstBase) {
      return [];
    }

    const active = step.index < Math.ceil(this.steps.length / 2);
    const activeParams = this.paramsFor(this.config.mode6SimpleEffect, this.config.mode6PulseMax, 0);
    const values = [
      firstBase, active ? toDMXIntensity(this.config.mode6SimpleIntensity) : 0,
      firstBase + 1, active ? runValue : 0,
      firstBase + 2, this.config.mode6SimpleEffect,
      firstBase + 3, activeParams[0],
      firstBase + 4, activeParams[1],
      firstBase + 5, activeParams[2],
      firstBase + 6, activeParams[3],
    ];

    for (const mode6Base of this.config.mode6Bases.slice(1)) {
      values.push(
        mode6Base, 0,
        mode6Base + 1, 0,
        mode6Base + 2, this.config.mode6SimpleEffect,
        mode6Base + 3, activeParams[0],
        mode6Base + 4, activeParams[1],
        mode6Base + 5, activeParams[2],
        mode6Base + 6, activeParams[3],
      );
    }

    return values;
  }
}
