/**
 * Pressing a key by looking at it.
 *
 * Like a dwell control (`core/focus/dwell.ts`), a key waits until attention
 * has rested on it for `dwellMs`, and a brief look away (a blink, a sample
 * landing on the next key) neither cancels nor restarts the wait. Unlike a
 * dwell control it acts once, not continuously: after a press the key is
 * spent until attention has left it for longer than the tolerance. Staring
 * at a key therefore never types it twice; a double letter takes looking
 * away and back.
 */
export interface DwellKeyOptions {
  /** How long attention must rest on the key before it is pressed. */
  dwellMs: number;
  /** How long attention may leave before the wait is lost. */
  toleranceMs: number;
}

export interface DwellKeyStep {
  /** 0-1: how far through the wait. 0 while spent. */
  progress: number;
  /** True on the one update the key is pressed. */
  pressed: boolean;
  /** Pressed, and waiting for attention to leave before it can be again. */
  spent: boolean;
  /** False when there is nothing left to track (the caller can stop updating). */
  tracking: boolean;
}

const IDLE: DwellKeyStep = { progress: 0, pressed: false, spent: false, tracking: false };

/** A stalled frame is never paid back as one big jump. */
const MAX_FRAME_MS = 100;

export class DwellKey {
  private previous: number | null = null;
  private attended = 0;
  private awaySince: number | null = null;
  private spent = false;

  constructor(private options: DwellKeyOptions = { dwellMs: 1000, toleranceMs: 300 }) {}

  configure(options: Partial<DwellKeyOptions>): void {
    this.options = { ...this.options, ...options };
  }

  /** Call every frame with whether attention is on the key, and the time in ms. */
  update(attending: boolean, now: number): DwellKeyStep {
    if (this.previous === null) {
      if (!attending) return IDLE;
      this.previous = now;
    }

    const elapsed = Math.min(now - this.previous, MAX_FRAME_MS);
    this.previous = now;

    if (attending) {
      this.awaySince = null;
      if (!this.spent) this.attended += elapsed;
    } else {
      this.awaySince ??= now;
      if (now - this.awaySince > this.options.toleranceMs) {
        this.reset();
        return IDLE;
      }
    }

    if (!this.spent && this.attended >= this.options.dwellMs) {
      this.spent = true;
      this.attended = 0;
      return { progress: 1, pressed: true, spent: true, tracking: true };
    }
    return {
      progress: this.spent ? 0 : Math.min(1, this.attended / this.options.dwellMs),
      pressed: false,
      spent: this.spent,
      tracking: true,
    };
  }

  reset(): void {
    this.previous = null;
    this.attended = 0;
    this.awaySince = null;
    this.spent = false;
  }
}
