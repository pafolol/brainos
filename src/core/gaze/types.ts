/** Where gaze samples come from. */
export type GazeSource =
  /** Simulator: the mouse pointer stands in for the eyes. */
  | "pointer"
  /** The native tracker: a webcam, read by the Rust side. */
  | "webcam"
  /** A tracker in another process, over the WebSocket. Always accepted. */
  | "external";

export interface EyeSourceSettings {
  source: GazeSource;
  /**
   * Mirror of `source === "pointer"`. Kept because the demo controls and the
   * Brain module toggle the simulator through this flag.
   */
  followPointer: boolean;
}

/**
 * Keeps `source` and `followPointer` telling the same story after either one
 * was changed, so both can be written to without knowing about the other.
 */
export function reconcileEyeSource<T extends EyeSourceSettings>(previous: EyeSourceSettings, next: T): T {
  if (next.source !== previous.source) return { ...next, followPointer: next.source === "pointer" };
  if (next.followPointer === previous.followPointer) return next;
  if (next.followPointer) return { ...next, source: "pointer" };
  return { ...next, source: previous.source === "pointer" ? "external" : previous.source };
}
