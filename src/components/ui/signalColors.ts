import type { InputSource } from "../../core/input/commands";

/** One colour per input channel, used wherever that channel is shown. */
export const SOURCE_COLOR: Record<InputSource, string> = {
  ssvep: "var(--sig-ssvep)",
  gaze: "var(--sig-gaze)",
  keyboard: "var(--sig-keyboard)",
  mouse: "var(--sig-mouse)",
  websocket: "var(--sig-websocket)",
  api: "var(--sig-websocket)",
  demo: "var(--sig-demo)",
  system: "var(--muted)",
};

export const SOURCE_LABEL: Record<InputSource, string> = {
  ssvep: "EEG / SSVEP",
  gaze: "Eye tracking",
  keyboard: "Keyboard",
  mouse: "Mouse",
  websocket: "External API",
  api: "External API",
  demo: "Demo",
  system: "System",
};
