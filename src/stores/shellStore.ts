import { create } from "zustand";
import type { Rect } from "../core/focus/types";

interface ShellState {
  /** `null` = home screen. */
  activeModuleId: string | null;
  /**
   * Where the active module grew out of, in viewport fractions, so the
   * open/close transition survives a window resize.
   */
  origin: Rect | null;
  demoConsoleOpen: boolean;
  fullscreen: boolean;
  /** The gaze calibration overlay is showing. */
  calibrating: boolean;
  /** The one-dot touch-up of the calibration is on screen. */
  recentring: boolean;
}

export const useShell = create<ShellState>(() => ({
  activeModuleId: null,
  origin: null,
  demoConsoleOpen: false,
  fullscreen: false,
  calibrating: false,
  recentring: false,
}));
