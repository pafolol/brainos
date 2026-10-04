import type { BrainSignal } from "../intent/types";
import type { GazeStatus, SystemBridge } from "../system/types";
import type { GazeSource } from "./types";

export const GAZE_EVENT = "brainos://gaze";
export const GAZE_STATUS_EVENT = "brainos://gaze-status";

/** One native sample: viewport fractions, as the Intent Engine expects. */
export interface NativeGazeSample {
  x: number;
  y: number;
  confidence: number;
  /** Unix milliseconds. */
  timestamp: number;
}

export interface NativeGazeOptions {
  /** `listen` from `@tauri-apps/api/event`, reduced to what is used. */
  listen: <T>(event: string, handler: (payload: T) => void) => Promise<() => void>;
  bridge: Pick<SystemBridge, "gazeStart" | "gazeStop" | "gazeConfirmLook"> &
    Partial<Pick<SystemBridge, "gazeConfirmStare">>;
  /** Samples go to the Intent Engine as evidence; nothing here dispatches a command. */
  onSignal: (signal: BrainSignal) => void;
  onStatus: (status: GazeStatus) => void;
}

/**
 * Forwards the native tracker's samples to the Intent Engine, and keeps the
 * camera running exactly while the settings ask for the webcam source.
 *
 * All the work (capture, inference, calibration, filtering) happens in Rust;
 * this class only relays, which is why it has no state beyond "which camera".
 */
export class NativeGazeAdapter {
  /** Camera the settings ask for; `null` while the webcam is not the source. */
  private camera: string | null = null;
  private subscribed = false;

  constructor(private options: NativeGazeOptions) {}

  sync(eye: { enabled: boolean; source: GazeSource; camera: string }): void {
    const camera = eye.enabled && eye.source === "webcam" ? eye.camera : null;
    if (camera === this.camera) return;
    this.camera = camera;

    if (camera === null) {
      void this.options.bridge.gazeStop();
      return;
    }
    this.subscribe();
    void this.options.bridge.gazeStart(camera).then((error) => {
      if (error) this.options.onStatus({ state: "error", camera, fps: 0, error, accuracy: null });
    });
  }

  /**
   * The user just chose the target centred at this viewport point with some
   * other input, so they were almost certainly looking at it: a free
   * calibration point, which the tracker uses to correct drift. Evidence
   * about gaze only; it never causes a selection.
   */
  confirmLook(point: { x: number; y: number }): void {
    if (this.camera !== null) void this.options.bridge.gazeConfirmLook(point.x, point.y);
  }

  /**
   * The user stared at a target until it was chosen (an SSVEP marker): they
   * were looking somewhere on it, for seconds. `rect` is the target in
   * viewport fractions. Stronger evidence than a confirmed look, and it
   * only says "on this", not "at its centre".
   */
  confirmStare(rect: { left: number; top: number; width: number; height: number }): void {
    if (this.camera !== null) void this.options.bridge.gazeConfirmStare?.(rect.left, rect.top, rect.width, rect.height);
  }

  /** Listeners stay for the life of the app; they are idle while the camera is off. */
  private subscribe(): void {
    if (this.subscribed) return;
    this.subscribed = true;
    const { listen, onSignal, onStatus } = this.options;
    void listen<NativeGazeSample>(GAZE_EVENT, (sample) => {
      // A frame already in flight when the source changed must not count.
      if (this.camera === null) return;
      onSignal({ kind: "gaze", x: sample.x, y: sample.y, confidence: sample.confidence });
    });
    void listen<GazeStatus>(GAZE_STATUS_EVENT, onStatus);
  }
}
