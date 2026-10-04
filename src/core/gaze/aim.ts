/**
 * Learning where the user's eyes really point, from what they type.
 *
 * Some eyes are aimed off by the same amount all the time: an eye that turns
 * (strabismus), a calibration made with the head somewhere else, a tracker
 * that has drifted. To a keyboard that looks like the gaze landing on the
 * key beside the one meant, over and over.
 *
 * Two ways to learn it:
 *
 * - **Aiming** (`aimAt`): the user stares at one point for a couple of
 *   seconds, and the whole error is measured at once, however large.
 * - **Typing** (`learn`): a key the user presses and keeps (does not delete)
 *   is one they meant, and they were looking at its centre. Where the gaze
 *   rested during the wait, minus that centre, is how far off the aim still
 *   is, and the correction moves a share of the way there. A pressed key
 *   only shows an error smaller than itself, so this corrects small and
 *   growing errors and keeps up with drift; an error larger than a key
 *   needs aiming first.
 *
 * Pure: the runtime applies the offset to every gaze sample, the keyboard
 * reports kept presses.
 */
export interface Point {
  x: number;
  y: number;
}

export interface AimOptions {
  /** Share of each measured error that is corrected (0-1). */
  gain: number;
  /** The correction never grows beyond this, in px. */
  maxPx: number;
}

export const DEFAULT_AIM: AimOptions = { gain: 0.35, maxPx: 400 };

export class AimCorrection {
  private offset: Point = { x: 0, y: 0 };

  constructor(private options: AimOptions = DEFAULT_AIM) {}

  /** The current correction: what is subtracted from every gaze point. */
  get current(): Point {
    return { ...this.offset };
  }

  /** A gaze point, corrected. */
  apply(point: Point): Point {
    return { x: point.x - this.offset.x, y: point.y - this.offset.y };
  }

  /**
   * The user stared at `target`, and the (already corrected) gaze rested at
   * `seen` on average: the whole remaining error is taken out.
   */
  aimAt(seen: Point, target: Point): void {
    this.move(seen, target, 1);
  }

  /**
   * A kept press: the user meant the key whose centre is `target`, and the
   * (already corrected) gaze rested at `seen` on average while it filled.
   */
  learn(seen: Point, target: Point): void {
    this.move(seen, target, this.options.gain);
  }

  reset(): void {
    this.offset = { x: 0, y: 0 };
  }

  private move(seen: Point, target: Point, gain: number): void {
    const x = this.offset.x + gain * (seen.x - target.x);
    const y = this.offset.y + gain * (seen.y - target.y);
    const length = Math.hypot(x, y);
    const scale = length > this.options.maxPx ? this.options.maxPx / length : 1;
    this.offset = { x: x * scale, y: y * scale };
  }
}
