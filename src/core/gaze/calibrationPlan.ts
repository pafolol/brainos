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

/** Time to find the next dot before collection starts; the ring shrinks meanwhile. */
export const TRAVEL_MS = 900;
/** Every extra frame at a dot averages away more of the landmark noise. */
export const DWELL_MS = 1800;
/** Long enough to turn the head slowly left, right, up and down. */
export const HEAD_DWELL_MS = 7000;

const dots = (positions: number[], validation: boolean): CalibrationDot[] =>
  positions.flatMap((y) => positions.map((x) => ({ x, y, validation, dwellMs: DWELL_MS })));

/** Sixteen dots to fit, the head step, then five dots to check the fit against. */
export const CALIBRATION_DOTS: CalibrationDot[] = [
  ...dots(GRID, false),
  { x: 0.5, y: 0.5, validation: false, dwellMs: HEAD_DWELL_MS, head: true },
  ...dots(BETWEEN, true),
  { x: 0.5, y: 0.5, validation: true, dwellMs: DWELL_MS },
];

type Bridge = Pick<SystemBridge, "gazeCalibrationBegin" | "gazeCalibrationPoint" | "gazeCalibrationFinish">;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Walks the user through every dot on a timer and returns the fit. Nothing
 * here waits for input: many BrainOS users cannot press a key to advance.
 * Resolves to `null` when cancelled.
 */
export async function runCalibration(
  bridge: Bridge,
  onDot: (index: number) => void,
  isCancelled: () => boolean,
  wait: (ms: number) => Promise<unknown> = sleep,
): Promise<GazeCalibrationResult | { error: string } | null> {
  const viewport = await bridge.gazeCalibrationBegin();
  if (isCancelled()) return null;
  if (!viewport) return { error: "Eye tracking is not running. Choose the webcam source first." };

  for (const [index, dot] of CALIBRATION_DOTS.entries()) {
    onDot(index);
    await wait(TRAVEL_MS);
    if (isCancelled()) return null;
    // The native side calibrates in screen pixels; it told us where the webview is.
    const x = viewport.x + dot.x * viewport.width;
    const y = viewport.y + dot.y * viewport.height;
    const quality = await bridge.gazeCalibrationPoint(x, y, dot.validation, dot.dwellMs, dot.head ?? false);
    if (isCancelled()) return null;
    // A dot lost to a blink or a glance away would leave a hole in the fit:
    // show it once more.
    if (quality && !quality.ok) {
      await bridge.gazeCalibrationPoint(x, y, dot.validation, dot.dwellMs, dot.head ?? false);
      if (isCancelled()) return null;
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
