/**
 * Selecting with the eyes, as a deliberate two-step act.
 *
 * Looking is not choosing: eyes rest on things all the time. So nothing is
 * selected by gaze until the user has switched selecting on, and then only
 * the thing the eyes rest on for the full wait. Moving to something else
 * starts the wait again; selecting something switches the mode off.
 */
export interface SelectionOptions {
  /** How long the eyes must rest on one thing, in ms. */
  dwellMs: number;
  /** How long selecting stays on with nothing selected, in ms. */
  timeoutMs: number;
}

export interface SelectionStep {
  /** What the eyes are resting on, while it counts down. */
  candidate: string | null;
  /** Set on the update the wait completes: this was just selected. */
  selected: string | null;
  /** Selecting ran out of time without a selection. */
  expired: boolean;
}

export class GazeSelection {
  private candidate: string | null = null;
  private since = 0;
  private startedAt: number | null = null;

  constructor(private options: SelectionOptions) {}

  configure(options: Partial<SelectionOptions>): void {
    this.options = { ...this.options, ...options };
  }

  /**
   * Call whenever attention moves or time passes. `attention` is what the
   * eyes are on, or null for nothing selectable.
   */
  update(active: boolean, attention: string | null, now: number): SelectionStep {
    if (!active) {
      this.candidate = null;
      this.startedAt = null;
      return { candidate: null, selected: null, expired: false };
    }
    this.startedAt ??= now;
    if (attention !== this.candidate) {
      this.candidate = attention;
      this.since = now;
    }
    if (this.candidate !== null && now - this.since >= this.options.dwellMs) {
      const selected = this.candidate;
      this.candidate = null;
      this.startedAt = null;
      return { candidate: null, selected, expired: false };
    }
    // Time spent resting on something never counts against the user.
    if (this.candidate === null && now - this.startedAt >= this.options.timeoutMs) {
      this.startedAt = null;
      return { candidate: null, selected: null, expired: true };
    }
    if (this.candidate !== null) this.startedAt = now;
    return { candidate: this.candidate, selected: null, expired: false };
  }

  /** When to call `update` again if attention does not move, or null. */
  nextCheck(): number | null {
    if (this.startedAt === null) return null;
    return this.candidate !== null ? this.since + this.options.dwellMs : this.startedAt + this.options.timeoutMs;
  }
}
