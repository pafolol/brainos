/**
 * Dwell: acting by looking, without the "Midas touch".
 *
 * Eyes land on things all the time without meaning anything by it, so a
 * control that fired the instant gaze touched it would be unusable. A dwell
 * control instead:
 *
 *   1. waits until attention has rested on it for `dwellMs` (a glance
 *      passing over it does nothing),
 *   2. then acts continuously,
 *   3. keeps going through a brief look away (eyes wander, trackers drop
 *      samples, people blink), up to `toleranceMs`,
 *   4. and stops once attention has been gone for longer than that. Starting
 *      again needs a fresh wait.
 *
 * Only time actually spent looking counts towards the wait, so glancing away
 * and back neither restarts it nor shortens it.
 */
export interface DwellOptions {
  /** How long attention must rest on the control before it starts. */
  dwellMs: number;
  /** How long attention may leave before the control gives up. */
  toleranceMs: number;
}

export interface DwellState {
  /** 0-1: how far through the wait. 1 once engaged. */
  progress: number;
  /** True while the control should be acting. */
  engaged: boolean;
  /** Seconds of engaged time since the previous update; scale the action by this. */
  seconds: number;
  /** True while attention is elsewhere but still within the tolerance. */
  away: boolean;
  /** False when there is nothing left to track (the caller can stop updating). */
  tracking: boolean;
}

const IDLE: DwellState = { progress: 0, engaged: false, seconds: 0, away: false, tracking: false };

/** A stalled frame is never paid back as one big jump. */
const MAX_FRAME_MS = 100;

export class Dwell {
  /** Time of the previous update, or null when idle. */
  private previous: number | null = null;
  /** Milliseconds attention has actually spent on the control. */
  private attended = 0;
  private awaySince: number | null = null;

  constructor(private options: DwellOptions = { dwellMs: 900, toleranceMs: 700 }) {}

  /** Changes the timings; takes effect from the next update. */
  configure(options: Partial<DwellOptions>): void {
    this.options = { ...this.options, ...options };
  }

  /** Call every frame with whether attention is on the control, and the time in ms. */
  update(attending: boolean, now: number): DwellState {
    if (this.previous === null) {
      if (!attending) return IDLE;
      this.previous = now;
      this.attended = 0;
      this.awaySince = null;
    }

    const elapsed = Math.min(now - this.previous, MAX_FRAME_MS);
    this.previous = now;

    if (attending) {
      this.awaySince = null;
      this.attended += elapsed;
    } else {
      this.awaySince ??= now;
      if (now - this.awaySince > this.options.toleranceMs) {
        this.reset();
        return IDLE;
      }
    }

    const engaged = this.attended >= this.options.dwellMs;
    return {
      progress: Math.min(1, this.attended / this.options.dwellMs),
      engaged,
      // Once engaged it keeps acting through a tolerated look away.
      seconds: engaged ? elapsed / 1000 : 0,
      away: !attending,
      tracking: true,
    };
  }

  reset(): void {
    this.previous = null;
    this.attended = 0;
    this.awaySince = null;
  }
}
