import { HEAD_REACH } from "./calibrationPlan";

/**
 * Where the head was when the tracker was calibrated.
 *
 * A calibration holds for the head pose it was made at, give or take the
 * small movement the head step allows. Sit differently and the gaze point
 * drifts, without anything looking wrong. Remembering the pose lets the
 * shell show, everywhere, how far the head has wandered from it.
 */
export interface HeadPose {
  /** Head turn, in the tracker's units. */
  yaw: number;
  /** Head nod, in the tracker's units. */
  pitch: number;
}

const KEY = "brainos.gaze.headRest";

export function loadHeadRest(storage: Pick<Storage, "getItem"> = localStorage): HeadPose | null {
  try {
    const saved = JSON.parse(storage.getItem(KEY) ?? "null") as Partial<HeadPose> | null;
    return saved && Number.isFinite(saved.yaw) && Number.isFinite(saved.pitch)
      ? { yaw: saved.yaw as number, pitch: saved.pitch as number }
      : null;
  } catch {
    return null;
  }
}

export function saveHeadRest(pose: HeadPose, storage: Pick<Storage, "setItem"> = localStorage): void {
  storage.setItem(KEY, JSON.stringify({ yaw: pose.yaw, pitch: pose.pitch }));
}

export interface HeadOffset {
  /** -1 to 1 is inside what the calibration allows for; left is negative, as in a mirror. */
  x: number;
  /** -1 to 1 likewise; up is negative. */
  y: number;
  inside: boolean;
}

/** How far the head is from where it was calibrated, in units of the allowed reach. */
export function headOffset(now: HeadPose, rest: HeadPose): HeadOffset {
  // Mirrored, like the live view: turn left and the marker goes left.
  const x = (rest.yaw - now.yaw) / HEAD_REACH.yaw;
  const y = (now.pitch - rest.pitch) / HEAD_REACH.pitch;
  return { x, y, inside: Math.abs(x) <= 1 && Math.abs(y) <= 1 };
}
