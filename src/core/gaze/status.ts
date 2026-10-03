import type { GazeStatus } from "../system/types";

/** Short label for the system bar and a sentence for Settings. */
export function describeGaze(status: GazeStatus): { label: string; detail: string } {
  switch (status.state) {
    case "tracking":
      return { label: "Gaze tracking", detail: `Tracking at ${Math.round(status.fps)} frames per second` };
    case "no-face":
      return { label: "Gaze: no face", detail: "The camera is on but cannot see a face" };
    case "uncalibrated":
      return { label: "Gaze: uncalibrated", detail: "The camera sees you. Calibrate to start tracking." };
    case "starting":
      return { label: "Gaze starting", detail: "Starting the camera…" };
    case "error":
      return { label: "Gaze: camera error", detail: status.error ?? "The camera could not be used" };
    case "unavailable":
      return { label: "Gaze unavailable", detail: "Webcam tracking needs the desktop app" };
    case "off":
      return { label: "Gaze standby", detail: "The camera is off" };
  }
}
