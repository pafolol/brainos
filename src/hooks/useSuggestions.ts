import { useEffect, useSyncExternalStore } from "react";
import type { ContextAction } from "../core/context/types";
import { useFocusScope } from "../core/focus/Focusable";
import { useFocusStore } from "../core/focus/focusStore";
import { suggestionEngine, type Situation, type Suggestion } from "../core/suggest";
import { useContextProvider } from "./useContextActions";

const NONE: Suggestion[] = [];

/** Whichever screen last reported a situation; only it may withdraw it. */
let owner: string | null = null;

/**
 * Reports what this screen is showing and returns what the user might want
 * next. Empty until the model has answered about exactly this situation, and
 * whenever suggestions are off, so callers keep their own defaults.
 *
 * Pass null when there is nothing worth asking about (e.g. the agent is busy).
 */
export function useSuggestions(situation: Situation | null): Suggestion[] {
  const scope = useFocusScope();
  const active = useFocusStore((s) => s.scope === scope);

  // Every render: an unchanged situation costs nothing and only hands the
  // engine the moves' latest closures.
  useEffect(() => {
    if (!active) return;
    owner = scope;
    suggestionEngine.setSituation(situation);
  });

  // Leaving the screen withdraws its situation, unless another has taken over.
  useEffect(() => {
    if (!active) return;
    return () => {
      if (owner !== scope) return;
      owner = null;
      suggestionEngine.setSituation(null);
    };
  }, [active, scope]);

  const suggestions = useSyncExternalStore(suggestionEngine.subscribe, suggestionEngine.current);
  return active && suggestionEngine.matches(situation) ? suggestions : NONE;
}

export function suggestedActions(suggestions: Suggestion[]): ContextAction[] {
  return suggestions.map((suggestion, index) => ({
    id: `suggestion-${index}`,
    label: suggestion.label,
    icon: "sparkles",
    description: "Suggested for what is on screen",
    execute: suggestion.run,
  }));
}

/**
 * For a screen with no contextual actions of its own: offers the
 * suggestions as its actions, and nothing when there are none.
 */
export function useSuggestedContext(id: string, label: string, situation: Situation | null): void {
  const suggestions = useSuggestions(situation);
  useContextProvider(
    id,
    () => (suggestions.length ? { id, label, actions: suggestedActions(suggestions), supplementary: true } : null),
    [suggestions],
  );
}
