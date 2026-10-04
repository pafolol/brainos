import { useSettings } from "../../stores/settingsStore";
import { contextRegistry } from "../context/ContextRegistry";
import { isSlotId } from "../context/types";
import { useFocusStore, type FocusState } from "../focus/focusStore";
import { system } from "../system";
import { SuggestionEngine } from "./SuggestionEngine";
import type { Move } from "./types";

export type * from "./types";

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
    const { enabled, keySaved, dailyCap } = useSettings.getState().suggestions;
    return enabled && keySaved && system.isOnline() && askedToday() < dailyCap;
  },
  held: () => choosing(useFocusStore.getState()),
});

/** A request in plain words, handed to the module's assistant. */
export function askMove(send: (text: string) => void): Move {
  return {
    id: "ask",
    describe: "asks the assistant to make a change; arg is the request, the same words as the label",
    accepts: (arg) => arg.trim().length > 1,
    run: send,
  };
}

// New suggestions change what modules offer, so the action bar is asked again.
suggestionEngine.subscribe(() => contextRegistry.invalidate());
useFocusStore.subscribe((state, previous) => {
  if (choosing(previous) && !choosing(state)) suggestionEngine.release();
});
