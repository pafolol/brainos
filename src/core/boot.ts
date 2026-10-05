import { notify } from "../stores/notificationStore";
import { useSettings } from "../stores/settingsStore";
import { useShell } from "../stores/shellStore";
import { useSsvepCalibration } from "../stores/ssvepCalibrationStore";
import { useTelemetry } from "../stores/telemetryStore";
import type { GazeTrackerState } from "./system";

/**
 * What BrainOS does by itself every time it starts: switch on the two things
 * it is driven by, the eye tracker and the SSVEP decoder, and calibrate each
 * before anything else can be done. A calibration belongs to one sitting (the
 * head against the camera, the electrodes on the head), so yesterday's is not
 * trusted today.
 */

/** How long the camera and the decoder get to come up before their calibration is given up on. */
const TRACKER_WAIT_MS = 20_000;
const DECODER_WAIT_MS = 20_000;

/** The tracker has a camera and is looking for a face: it can be calibrated. */
const READY: readonly GazeTrackerState[] = ["tracking", "no-face", "uncalibrated"];
/** The tracker will not come up by waiting longer. */
const FAILED: readonly GazeTrackerState[] = ["error", "unavailable"];

interface Store<T> {
  getState: () => T;
  subscribe: (listener: (state: T) => void) => () => void;
}

/** Resolves to true once the store's state passes, or to false when time runs out (never, with no limit). */
function until<T>(store: Store<T>, passes: (state: T) => boolean, timeoutMs?: number): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (value: boolean) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(value);
    };
    const check = () => {
      if (passes(store.getState())) settle(true);
    };
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => settle(false), timeoutMs);
    const unsubscribe = store.subscribe(check);
    check();
  });
}

/** Debug mode (F8) is the developer's way past a calibration that is otherwise not optional. */
const skippable = () => useShell.getState().debug;

async function calibrateEyes(): Promise<void> {
  const tracker = () => useTelemetry.getState().gaze.state;
  await until(useTelemetry, (s) => READY.includes(s.gaze.state) || FAILED.includes(s.gaze.state), TRACKER_WAIT_MS);
  if (!READY.includes(tracker())) {
    notify("Eye tracking did not start", "Its calibration was skipped. Check the camera in Settings.", "warning");
    return;
  }
  for (;;) {
    const before = useShell.getState().calibratedAt;
    useShell.setState({ calibrating: true });
    await until(useShell, (s) => !s.calibrating);
    // Closed with a calibration made, or left on purpose in debug mode, or the camera went away.
    if (useShell.getState().calibratedAt !== before || skippable() || !READY.includes(tracker())) return;
  }
}

async function calibrateDecoder(): Promise<void> {
  // The decoder starts with the app and connects when it is up; a run with none connected only says so.
  await until(useTelemetry, (s) => s.socket.clients > 0, DECODER_WAIT_MS);
  for (;;) {
    useSsvepCalibration.setState({ outcomes: [], open: true });
    await until(useSsvepCalibration, (s) => !s.open);
    // Closed from its result screen (whatever the result: it can be redone there), or left in debug mode.
    if (useSsvepCalibration.getState().outcomes.length > 0 || skippable()) return;
  }
}

/** Switches the eye tracker and the decoder on, then calibrates one after the other. */
export async function bootCalibration(): Promise<void> {
  const { patch } = useSettings.getState();
  patch("eyeTracking", { enabled: true, source: "webcam" });
  patch("bci", { enabled: true, decoder: true });
  await calibrateEyes();
  await calibrateDecoder();
}
