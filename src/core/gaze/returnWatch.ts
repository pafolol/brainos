import type { GazeTrackerState } from "../system/types";

/** Away for less than this and the user has only glanced aside or blinked long. */
export const AWAY_MS = 3000;

/**
 * Notices the user coming back to the camera.
 *
 * Someone who got up and sat down again is not sitting where they were: the
 * calibration is now off by some steady amount. That moment is the cheap
 * one to fix it, with a single dot, before they have tried to use the
 * tracker and found it wrong.
 */
export class ReturnWatch {
  private lostAt: number | null = null;

  /**
   * Call with every tracker state. True on the update where a face is
   * tracked again after having been gone for at least `AWAY_MS`.
   */
  update(state: GazeTrackerState, now: number): boolean {
    if (state === "no-face") {
      this.lostAt ??= now;
      return false;
    }
    if (state !== "tracking") {
      // Off, starting, an error, or no calibration to correct: start over.
      this.lostAt = null;
      return false;
    }
    const returned = this.lostAt !== null && now - this.lostAt >= AWAY_MS;
    this.lostAt = null;
    return returned;
  }
}
