import { create } from "zustand";
import type { GazePoint } from "./types";
import { HOME_SCOPE } from "./types";

/**
 * The interaction states of the shell. They are deliberately independent:
 * a target can be gazed at, flickering, and not focused, all at once.
 */
export interface FocusState {
  /** Active scope; only its targets take part in navigation. */
  scope: string;
  /** Where commands land. Moved by MOVE_* / FOCUS. */
  focusedId: string | null;
  /** Under the pointer. */
  hoveredId: string | null;
  /** Under the user's gaze. Never selects on its own. */
  gazeTargetId: string | null;
  gazePoint: GazePoint | null;
  /** Currently flickering as an SSVEP stimulus. */
  stimulatedIds: readonly string[];
  /** Just activated by SELECT; cleared after the press animation. */
  selectedId: string | null;
  /** Bumped whenever the set of registered targets changes. */
  revision: number;
}

export const useFocusStore = create<FocusState>(() => ({
  scope: HOME_SCOPE,
  focusedId: null,
  hoveredId: null,
  gazeTargetId: null,
  gazePoint: null,
  stimulatedIds: [],
  selectedId: null,
  revision: 0,
}));
