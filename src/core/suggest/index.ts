import { useSettings } from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { contextRegistry } from "../context/ContextRegistry";
import { isSlotId } from "../context/types";
import { focusManager } from "../focus/FocusManager";
import { useFocusStore, type FocusState } from "../focus/focusStore";
import { moduleRegistry } from "../modules/registry";
import { system } from "../system";
import { describeContext } from "./context";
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

/** Switched on, with a key, online, and within the day's allowance. */
function mayAsk(): boolean {
  const { enabled, dailyCap } = useSettings.getState().suggestions;
  return enabled && keyPresent && system.isOnline() && askedToday() < dailyCap;
}

/**
 * Asks the suggestions' model something else of the same shape, with the
 * same key: the keyboard's words. Resolves to its JSON answer, or null when
 * it could not be asked.
 *
 * Words are asked for whenever there is a key and a connection. The
 * Suggestions switch is about what to do next, not about typing, and the
 * day's allowance is not spent on them: running out of it would take the
 * words away in the middle of a sentence.
 */
export async function askSuggestionModel(instructions: string, input: string): Promise<string | null> {
  if (!keyPresent || !system.isOnline()) return null;
  return system.suggest(instructions, input);
}

/** How many apps and choices back the model is told about. */
const REMEMBERED = 6;
const nameOf = (moduleId: string) => moduleRegistry.get(moduleId)?.name ?? moduleId;

/** Apps used in this sitting, newest first. */
const opened: string[] = [];
useShell.subscribe((state, previous) => {
  const id = state.activeModuleId;
  if (!id || id === previous.activeModuleId) return;
  opened.splice(0, opened.length, id, ...opened.filter((other) => other !== id).slice(0, REMEMBERED - 1));
});

/** Actions chosen in this sitting, newest first. */
const chosen: string[] = [];

/** Told by the shell each time an action is chosen, so suggestions can follow on from it. */
export function noteChosen(label: string): void {
  chosen.unshift(label);
  chosen.length = Math.min(chosen.length, REMEMBERED);
}

/**
 * Things on screen the model is not told about: the action slots and the
 * shell's own buttons (not content), a key being typed, and what a web page
 * shows, which is a stranger's text.
 */
const UNTOLD = ["context-", "shell.", "settings.suggest.key", "browser.link.", "browser.cluster."];
const told = (id: string) => !isSlotId(id) && !UNTOLD.some((prefix) => id.startsWith(prefix));
const textOf = (element: HTMLElement) => element.getAttribute("aria-label") ?? element.innerText;

/** When it is, what the user has been doing and what they can see, for the model. */
function sessionContext(): string {
  const { activeModuleId } = useShell.getState();
  const targets = focusManager.targetsInScope().filter((target) => told(target.id));
  const focused = targets.find((target) => target.id === focusManager.focusedId);
  return describeContext({
    now: new Date(),
    app: activeModuleId ? nameOf(activeModuleId) : null,
    opened: opened.map(nameOf),
    chosen,
    focused: focused ? textOf(focused.element) : null,
    onScreen: targets.map((target) => textOf(target.element)),
  });
}

export const suggestionEngine = new SuggestionEngine({
  ask: (instructions, situation) => {
    countOne();
    return system.suggest(instructions, `${sessionContext()}\n\n${situation}`);
  },
  enabled: mayAsk,
  held: () => choosing(useFocusStore.getState()),
});

// New suggestions change what modules offer, so the action bar is asked again.
suggestionEngine.subscribe(() => contextRegistry.invalidate());
useFocusStore.subscribe((state, previous) => {
  if (choosing(previous) && !choosing(state)) suggestionEngine.release();
});
