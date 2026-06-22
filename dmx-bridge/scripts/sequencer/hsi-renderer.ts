import { dmxBlock, dmxPatchToOscArgs, type DmxPatch } from '../../src/common/dmx';
import { clampByte, clampUnit, interpolateHue, lerp, smoothingAmount, toDMXIntensity } from './math';
import type { HsiStep, LiveEnergyState, SequenceDefinition, SequenceHsiSettings, SequencerConfig } from './types';

export function hsiValuesFor(
  config: SequencerConfig,
  step: HsiStep,
  kickEnvelope: number,
  percussionAccent: number,
  sequenceHsi?: SequenceHsiSettings,
) : DmxPatch {
  const memoryIntensity = config.kickMemoryRate > 0 ? step.intensity : step.intensity * kickEnvelope;
  const livePercussionAmount = sequenceHsi?.livePercussionAmount ?? config.hsiLivePercussionAmount;
  const outputIntensity = clampUnit(memoryIntensity + (percussionAccent * livePercussionAmount * config.stepIntensity));
  return dmxBlock(config.base, [toDMXIntensity(outputIntensity), step.hue, step.saturation]);
}

function hsiOnlyValuesFor(config: SequencerConfig, step: HsiStep): DmxPatch {
  return dmxBlock(config.base, [toDMXIntensity(step.intensity), step.hue, step.saturation]);
}

function signedClamp(value: number) {
  return Math.max(-1, Math.min(1, value));
}

function hueWithMasterSpectrumBias(hue: number, liveEnergy: LiveEnergyState) {
  if (liveEnergy.masterFocus <= 0 || Math.abs(liveEnergy.masterTilt) <= 0.04) {
    return hue;
  }

  const targetHue = liveEnergy.masterTilt < 0 ? 170 : 24;
  const amount = liveEnergy.masterTilt < 0
    ? Math.min(0.82, 0.20 + (liveEnergy.masterFocus * 0.62))
    : Math.min(0.62, 0.12 + (liveEnergy.masterFocus * 0.50));
  return clampByte(lerp(hue, targetHue, amount));
}

export class HsiRenderer {
  private renderTimer: NodeJS.Timeout | null = null;
  private activeStep: HsiStep | null = null;
  private renderedStep: HsiStep | null = null;
  private lastRenderAt = 0;
  private lastPacket = '';
  private liveKickEnvelope = 0;
  private livePercussionEnvelope = 0;
  private liveBassEnvelope = 0;
  private liveLeadEnvelope = 0;
  private liveAtmospheresEnvelope = 0;
  private negativeSpaceDebt = 0;

  constructor(
    private readonly config: SequencerConfig,
    private readonly sendValues: (values: DmxPatch) => void,
    private readonly isTransportHeld: () => boolean,
    private readonly getKickEnvelope: () => number,
    private readonly getLiveEnergy: () => LiveEnergyState,
    private readonly getSequence?: () => SequenceDefinition | null,
  ) {}

  get enabled() {
    return this.config.hsiRenderFps > 0;
  }

  get hasActiveStep() {
    return Boolean(this.activeStep);
  }

  canApplyLiveEnvelope() {
    return this.enabled && this.hasActiveStep && !this.isTransportHeld();
  }

  recordKickEnvelope(value: number) {
    this.liveKickEnvelope = Math.max(this.liveKickEnvelope, value);
  }

  recordPercussionEnvelope(value: number) {
    this.livePercussionEnvelope = Math.max(this.livePercussionEnvelope, value);
  }

  recordBassEnvelope(value: number) {
    this.liveBassEnvelope = Math.max(this.liveBassEnvelope, value);
  }

  recordLeadEnvelope(value: number) {
    this.liveLeadEnvelope = Math.max(this.liveLeadEnvelope, value);
  }

  recordAtmospheresEnvelope(value: number) {
    this.liveAtmospheresEnvelope = clampUnit(value);
  }

  setActiveStep(step: HsiStep) {
    this.activeStep = step;
    if (this.enabled) {
      this.renderFrame();
    }
  }

  start() {
    if (!this.enabled || this.renderTimer) {
      return;
    }
    const intervalMs = Math.max(1, Math.round(1000 / this.config.hsiRenderFps));
    this.renderTimer = setInterval(() => this.renderFrame(), intervalMs);
  }

  stop() {
    if (!this.renderTimer) {
      return;
    }
    clearInterval(this.renderTimer);
    this.renderTimer = null;
  }

  blackout() {
    this.liveKickEnvelope = 0;
    this.livePercussionEnvelope = 0;
    this.liveBassEnvelope = 0;
    this.liveLeadEnvelope = 0;
    this.liveAtmospheresEnvelope = 0;
    this.negativeSpaceDebt = 0;
    this.renderedStep = {
      index: this.activeStep?.index ?? 0,
      intensity: 0,
      hue: 0,
      saturation: 0,
    };
    this.sendRenderedStep(this.renderedStep);
  }

  private targetFor(step: HsiStep, deltaMs: number, now: number): HsiStep {
    const sequenceHsi = this.getSequence?.()?.hsi;
    const baseIntensityScale = sequenceHsi?.baseIntensityScale ?? this.config.hsiBaseIntensityScale;
    const liveKickAmount = sequenceHsi?.liveKickAmount ?? this.config.hsiLiveKickAmount;
    const livePercussionAmount = sequenceHsi?.livePercussionAmount ?? this.config.hsiLivePercussionAmount;
    const liveEnergy = this.getLiveEnergy();
    const masterDamping = liveEnergy.masterDamping;
    const masterBrightness = liveEnergy.masterBrightness;
    const memoryScale = 0.55 + (masterDamping * 0.45);
    const liveScale = 0.25 + (masterDamping * 0.75);
    const intensityCap = this.config.stepIntensity * (0.48 + (masterDamping * 0.52));
    const memoryIntensity = (this.config.kickMemoryRate > 0 ? step.intensity : step.intensity * this.getKickEnvelope()) * baseIntensityScale * memoryScale;
    const liveKickIntensity = this.liveKickEnvelope * liveKickAmount * this.config.stepIntensity * liveScale;
    const livePercussionIntensity = this.livePercussionEnvelope * livePercussionAmount * this.config.stepIntensity * liveScale;
    const liveBassIntensity = this.liveBassEnvelope * this.config.hsiLiveBassAmount * this.config.stepIntensity * liveScale;
    const liveLeadIntensity = this.liveLeadEnvelope * this.config.hsiLiveLeadAmount * this.config.stepIntensity * liveScale;
    const lowVsLead = signedClamp(this.liveBassEnvelope - this.liveLeadEnvelope);
    const sharpVsPulse = signedClamp((this.livePercussionEnvelope + this.liveLeadEnvelope) - (this.liveKickEnvelope + this.liveBassEnvelope));
    const tension = clampUnit((Math.abs(lowVsLead) * 0.6) + (Math.abs(sharpVsPulse) * 0.4));
    const intensityTug = tension * this.config.hsiTensionIntensityAmount * this.config.stepIntensity;
    const shadowPull = Math.max(0, lowVsLead) * this.config.hsiTensionIntensityAmount * this.config.stepIntensity * 0.35;
    const outputIntensity = Math.min(
      intensityCap,
      clampUnit(memoryIntensity + liveKickIntensity + livePercussionIntensity + liveBassIntensity + liveLeadIntensity + intensityTug - shadowPull),
    );
    const breathedIntensity = this.applyNegativeSpaceDebt(outputIntensity, liveEnergy, deltaMs, now);
    const hueTug = signedClamp(
      (this.liveLeadEnvelope * 0.85)
      + (this.livePercussionEnvelope * 0.35)
      - (this.liveBassEnvelope * 0.70)
      - (this.liveKickEnvelope * 0.15),
    );
    const saturationTug = signedClamp(
      (this.liveLeadEnvelope * 0.55)
      + (this.livePercussionEnvelope * 0.30)
      - (this.liveBassEnvelope * 0.25),
    );
    const tensionHue = (step.hue + (hueTug * this.config.hsiTensionHueAmount * 255) + 256) % 256;
    const liveHue = hueWithMasterSpectrumBias(tensionHue, liveEnergy);
    const saturationScale = liveEnergy.masterShape === 'lowpass'
      ? Math.max(0.92, 0.86 + (masterBrightness * 0.14))
      : 0.86 + (masterBrightness * 0.14);
    const liveSaturation = clampByte((step.saturation + (saturationTug * this.config.hsiTensionSaturationAmount * 255)) * saturationScale);

    return {
      index: step.index,
      intensity: breathedIntensity,
      hue: liveHue,
      saturation: liveSaturation,
    };
  }

  private applyNegativeSpaceDebt(intensity: number, liveEnergy: LiveEnergyState, deltaMs: number, now: number) {
    const brightPressure = clampUnit((intensity - 0.36) / 0.42);
    const quietPermission = clampUnit((0.34 - liveEnergy.score) / 0.34);
    const breathWindow = clampUnit((Math.sin((now / 7200) * Math.PI * 2) - 0.15) / 0.85);

    this.negativeSpaceDebt = clampUnit(
      this.negativeSpaceDebt
      + (brightPressure * (deltaMs / 5200))
      - ((1 - brightPressure) * (deltaMs / 18000)),
    );

    const dip = clampUnit(this.negativeSpaceDebt * (0.30 + (quietPermission * 0.70)) * breathWindow);
    this.negativeSpaceDebt = clampUnit(this.negativeSpaceDebt - (dip * (deltaMs / 2600)));

    return intensity * Math.max(0.06, 1 - (dip * 0.92));
  }

  private applyAtmospheresPressure(intensity: number, now: number) {
    if (this.config.hsiAtmospheresJitterAmount <= 0 || this.liveAtmospheresEnvelope <= 0) {
      return intensity;
    }

    const pressure = this.liveAtmospheresEnvelope;
    const bucket = Math.floor(now / 90);
    const noise = Math.sin((bucket * 12.9898) + (pressure * 78.233)) * 43758.5453;
    const steppedJitter = ((noise - Math.floor(noise)) * 2) - 1;
    const amount = pressure * this.config.hsiAtmospheresJitterAmount * this.config.stepIntensity;
    return clampUnit(intensity + (steppedJitter * amount));
  }

  private decayLiveEnvelopes(deltaMs: number) {
    const amount = smoothingAmount(deltaMs, this.config.hsiLiveAccentReleaseMs);
    this.liveKickEnvelope = lerp(this.liveKickEnvelope, 0, amount);
    this.livePercussionEnvelope = lerp(this.livePercussionEnvelope, 0, amount);
    this.liveBassEnvelope = lerp(this.liveBassEnvelope, 0, amount);
    this.liveLeadEnvelope = lerp(this.liveLeadEnvelope, 0, amount);
  }

  private renderFrame() {
    const now = Date.now();
    const deltaMs = this.lastRenderAt > 0 ? Math.max(1, now - this.lastRenderAt) : 1000 / this.config.hsiRenderFps;
    this.lastRenderAt = now;

    if (!this.activeStep || this.isTransportHeld()) {
      this.decayLiveEnvelopes(deltaMs);
      return;
    }

    const target = this.targetFor(this.activeStep, deltaMs, now);
    if (!this.renderedStep) {
      this.renderedStep = target;
      this.sendRenderedStep({
        ...this.renderedStep,
        intensity: this.applyAtmospheresPressure(this.renderedStep.intensity, now),
      });
      this.decayLiveEnvelopes(deltaMs);
      return;
    }

    const intensitySlewMs = target.intensity >= this.renderedStep.intensity
      ? this.config.hsiIntensityAttackMs
      : this.config.hsiIntensityReleaseMs;
    this.renderedStep = {
      index: target.index,
      intensity: lerp(this.renderedStep.intensity, target.intensity, smoothingAmount(deltaMs, intensitySlewMs)),
      hue: interpolateHue(this.renderedStep.hue, target.hue, smoothingAmount(deltaMs, this.config.hsiHueSlewMs)),
      saturation: clampByte(lerp(this.renderedStep.saturation, target.saturation, smoothingAmount(deltaMs, this.config.hsiSaturationSlewMs))),
    };
    this.sendRenderedStep({
      ...this.renderedStep,
      intensity: this.applyAtmospheresPressure(this.renderedStep.intensity, now),
    });
    this.decayLiveEnvelopes(deltaMs);
  }

  private sendRenderedStep(step: HsiStep) {
    const values = hsiOnlyValuesFor(this.config, step);
    const packet = dmxPatchToOscArgs(values).join(',');
    if (packet === this.lastPacket) {
      return;
    }
    this.lastPacket = packet;
    this.sendValues(values);
  }
}
