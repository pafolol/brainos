import { create } from "zustand";

/**
 * Selecting with the eyes is a mode the user switches on, so that looking
 * around never selects anything by accident. While it is on, the next thing
 * the eyes rest on is selected, and the mode switches itself off again.
 */
interface SelectionState {
  /** Waiting for the eyes to rest on something. */
  active: boolean;
  /** What the eyes are resting on right now, while it counts down. */
  candidate: string | null;
}

export const useSelection = create<SelectionState>(() => ({ active: false, candidate: null }));

export function startSelection(): void {
  useSelection.setState({ active: true, candidate: null });
}

export function cancelSelection(): void {
  useSelection.setState({ active: false, candidate: null });
}
