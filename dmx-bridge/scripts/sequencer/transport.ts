export interface TransportSnapshot {
  isPlaying: boolean;
  waitingForDownbeat: boolean;
  lastClockStep: number;
  lastSequencePosition: number;
}

export interface TransportTransition {
  isPlaying: boolean;
  wasPlaying: boolean | null;
}

export class TransportGate {
  private static readonly downbeatSyncWindowBeats = 0.15;
  private isPlayingState: boolean | null = null;
  private waitingForDownbeatState = true;
  private lastClockStepValue = -1;
  private lastSequencePositionValue = -1;

  constructor(private readonly ignorePlayState: boolean) {}

  /** Returns the transition info if the play state changed, otherwise null. */
  consumePlayState(isPlaying: boolean): TransportTransition | null {
    if (isPlaying === this.isPlayingState) {
      return null;
    }
    const wasPlaying = this.isPlayingState;
    this.isPlayingState = isPlaying;
    if (isPlaying && !this.ignorePlayState) {
      this.waitingForDownbeatState = true;
      this.lastClockStepValue = -1;
      this.lastSequencePositionValue = -1;
    } else if (!isPlaying) {
      this.waitingForDownbeatState = true;
      this.lastSequencePositionValue = -1;
    }
    return { isPlaying, wasPlaying };
  }

  shouldHoldStep(isPlaying: boolean, clockStep: number, beat?: number): boolean {
    if (!this.ignorePlayState && !isPlaying) {
      return true;
    }
    if (!Number.isInteger(clockStep) || clockStep === this.lastClockStepValue) {
      return true;
    }
    if (!this.ignorePlayState && this.waitingForDownbeatState) {
      if (clockStep !== 0) {
        return true;
      }
      if (Number.isFinite(beat) && !this.isNearDownbeat(beat as number)) {
        return true;
      }
    }
    return false;
  }

  commitStep(clockStep: number, sequencePosition: number) {
    this.waitingForDownbeatState = false;
    this.lastClockStepValue = clockStep;
    this.lastSequencePositionValue = sequencePosition;
  }

  isStartOfLoop(sequencePosition: number): boolean {
    return this.lastSequencePositionValue !== -1
      && sequencePosition === 0
      && this.lastSequencePositionValue !== 0;
  }

  get held(): boolean {
    return !this.ignorePlayState && (this.isPlayingState === false || this.waitingForDownbeatState);
  }

  snapshot(): TransportSnapshot {
    return {
      isPlaying: this.isPlayingState === true,
      waitingForDownbeat: this.waitingForDownbeatState,
      lastClockStep: this.lastClockStepValue,
      lastSequencePosition: this.lastSequencePositionValue,
    };
  }

  private isNearDownbeat(beat: number) {
    const phase = ((beat % 4) + 4) % 4;
    return phase <= TransportGate.downbeatSyncWindowBeats;
  }
}
