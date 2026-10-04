import type { GazeCalibrationResult, SystemBridge } from "../system/types";

/** A calibration dot, in viewport fractions. */
export interface CalibrationDot {
  x: number;
  y: number;
  /** Held back from the fit and used to measure it instead. */
  validation: boolean;
  /** Collection time. The native side discards the first 300 ms of it. */
  dwellMs: number;
  /**
   * The head step: the dot stays put while the user turns their head a
   * little. It is what teaches the fit to allow for head movement.
   */
  head?: boolean;
}

/** Near the edges, because that is where the mapping has to stretch furthest. */
const GRID = [0.08, 0.36, 0.64, 0.92];
/** Between the grid points: places the fit never saw. */
const BETWEEN = [0.22, 0.78];

/**
 * Collection starts when the user says they are looking, so the eyes are
 * already on the dot; they only have to stay there this long.
 */
export const DWELL_MS = 1500;
/**
 * How far the head may turn and nod during the head step (the tracker's yaw
 * and pitch units) for a frame to be used; the same limits as `HEAD_REACH`
 * in calibration.rs.
 */
export const HEAD_REACH = { yaw: 0.2, pitch: 0.08 };
/** Long enough to turn the head slowly left, right, up and down. */
export const HEAD_DWELL_MS = 7000;

const dots = (positions: number[], validation: boolean): CalibrationDot[] =>
  positions.flatMap((y) => positions.map((x) => ({ x, y, validation, dwellMs: DWELL_MS })));

/**
 * Sixteen dots to fit, each visited twice; the head step; then five dots to
 * check the fit against. A longer look at a dot adds little, because the
 * error wanders slowly rather than frame by frame (measured: the two halves
 * of one look disagree almost as much as single frames do). Coming back to
 * the dot later, from another direction, is a second independent reading.
 */
export const CALIBRATION_DOTS: CalibrationDot[] = [
  ...dots(GRID, false),
  ...dots(GRID, false).reverse(),
  { x: 0.5, y: 0.5, validation: false, dwellMs: HEAD_DWELL_MS, head: true },
  ...dots(BETWEEN, true),
  { x: 0.5, y: 0.5, validation: true, dwellMs: DWELL_MS },
];

type Bridge = Pick<SystemBridge, "gazeCalibrationBegin" | "gazeCalibrationPoint" | "gazeCalibrationFinish">;

/**
 * Walks the user through every dot and returns the fit. Each dot waits for
 * `confirm`: the user saying, with any input, "I am looking at it now". A
 * timer can only hope the eyes have arrived; the user knows.
 * `onDot` is told which dot is up and whether it is being collected.
 * Resolves to `null` when cancelled.
 */
export async function runCalibration(
  bridge: Bridge,
  onDot: (index: number, collecting: boolean) => void,
  isCancelled: () => boolean,
  confirm: () => Promise<unknown>,
): Promise<GazeCalibrationResult | { error: string } | null> {
  const viewport = await bridge.gazeCalibrationBegin();
  if (isCancelled()) return null;
  if (!viewport) return { error: "Eye tracking is not running. Choose the webcam source first." };

  for (const [index, dot] of CALIBRATION_DOTS.entries()) {
    // The native side calibrates in screen pixels; it told us where the webview is.
    const x = viewport.x + dot.x * viewport.width;
    const y = viewport.y + dot.y * viewport.height;
    // A dot lost to a blink or a glance away would leave a hole in the fit:
    // ask for it once more.
    for (let tries = 0; tries < 2; tries += 1) {
      onDot(index, false);
      await confirm();
      if (isCancelled()) return null;
      onDot(index, true);
      const quality = await bridge.gazeCalibrationPoint(x, y, dot.validation, dot.dwellMs, dot.head ?? false);
      if (isCancelled()) return null;
      if (!quality || quality.ok) break;
    }
  }
  return bridge.gazeCalibrationFinish();
}

/** Gaze snaps to a target this close to it (CSS px) when nothing better is known. */
export const DEFAULT_SNAP_PX = 24;
const MAX_SNAP_PX = 160;

/**
 * How far from a target the gaze point may land and still count as on it.
 * A tracker that is off by 80 px on average will rarely land inside a small
 * target, so the reach grows with the calibration's measured error: the
 * nearest target within it wins. `accuracyPx` is in physical pixels.
 */
export function snapRadius(accuracyPx: number | null, devicePixelRatio: number): number {
  if (accuracyPx === null) return DEFAULT_SNAP_PX;
  return Math.min(MAX_SNAP_PX, Math.max(DEFAULT_SNAP_PX, accuracyPx / Math.max(1, devicePixelRatio)));
}

export interface CalibrationRating {
  /** The error that best predicts real use: on unseen dots when there are any. */
  errorPx: number;
  /** That error as a share of the viewport's height. */
  share: number;
  verdict: "good" | "usable" | "poor";
}

/** Turns a fit into something a person can decide on. */
export function rateCalibration(result: GazeCalibrationResult, viewportHeightPx: number): CalibrationRating {
  const errorPx = result.validationError ?? result.fitError;
  const share = errorPx / Math.max(1, viewportHeightPx);
  // A home tile is roughly a fifth of the screen tall; half of that is the
  // most a gaze point can be off and still land on the right one.
  return { errorPx, share, verdict: share < 0.05 ? "good" : share < 0.1 ? "usable" : "poor" };
}
