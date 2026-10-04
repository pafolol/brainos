import { useSettings } from "../../stores/settingsStore";
import { contextRegistry } from "../context/ContextRegistry";
import { isSlotId } from "../context/types";
import { useFocusStore, type FocusState } from "../focus/focusStore";
import { system } from "../system";
import { SuggestionEngine } from "./SuggestionEngine";

export type * from "./types";

let keyPresent = false;

/** Re-reads whether a key is stored; call after saving or removing one. */
export async function refreshSuggestionKey(): Promise<boolean> {
  keyPresent = await system.suggestKeyPresent();
  return keyPresent;
}
void refreshSuggestionKey();

const COUNT_KEY = "brainos.suggest.count";
const today = () => new Date().toISOString().slice(0, 10);

/** Requests made today. Storage that cannot be read counts as none. */
function askedToday(): number {
  try {
    const [day, count] = (localStorage.getItem(COUNT_KEY) ?? "").split(":");
    return day === today() ? Number(count) || 0 : 0;
  } catch {
    return 0;
  }
}

function countOne(): void {
  try {
    localStorage.setItem(COUNT_KEY, `${today()}:${askedToday() + 1}`);
  } catch {
    // Without storage the allowance cannot be kept; the request still goes.
  }
}

/** Looking at or resting on an action slot: the user is choosing. */
const choosing = (state: FocusState) => isSlotId(state.focusedId) || isSlotId(state.gazeTargetId);

export const suggestionEngine = new SuggestionEngine({
  ask: (instructions, situation) => {
    countOne();
    return system.suggest(instructions, situation);
  },
  enabled: () => {
    const { enabled, dailyCap } = useSettings.getState().suggestions;
    return enabled && keyPresent && system.isOnline() && askedToday() < dailyCap;
  },
  held: () => choosing(useFocusStore.getState()),
});

// New suggestions change what modules offer, so the action bar is asked again.
suggestionEngine.subscribe(() => contextRegistry.invalidate());
useFocusStore.subscribe((state, previous) => {
  if (choosing(previous) && !choosing(state)) suggestionEngine.release();
});
