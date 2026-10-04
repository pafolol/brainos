export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Anything the user can reach without a pointer.
 *
 * A target is a description plus an element; the focus manager measures the
 * element when it needs positions, so layouts are free to be irregular.
 */
export interface FocusTarget {
  id: string;
  /** Targets only compete for focus within the active scope. */
  scope: string;
  element: HTMLElement;
  /** Higher wins when a scope needs a default target. */
  priority: number;
  disabled: boolean;
  /** Names of what this target can do, for external controllers. */
  actions: string[];
  onSelect?: () => void;
  /** Present on targets that accept TEXT commands. */
  onText?: (value: string) => void;
}

export type FocusTargetOptions = Omit<FocusTarget, "priority" | "disabled" | "actions"> &
  Partial<Pick<FocusTarget, "priority" | "disabled" | "actions">>;

/** Gaze position in viewport pixels. */
export interface GazePoint {
  x: number;
  y: number;
  confidence: number;
}

export const HOME_SCOPE = "home";

/**
 * Action name for targets that operate the view (a scroll control, a status
 * readout) rather than being content. Attention resting on one never makes
 * it the entity that contextual actions apply to.
 */
export const CONTROL_ACTION = "control";

export function moduleScope(moduleId: string): string {
  return `module:${moduleId}`;
}
