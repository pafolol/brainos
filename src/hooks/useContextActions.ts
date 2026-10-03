import { useEffect, useSyncExternalStore, type DependencyList } from "react";
import { contextRegistry } from "../core/context/ContextRegistry";
import type { ActionContext, ContextInput } from "../core/context/types";
import { useFocusScope } from "../core/focus/Focusable";
import { contextEngine } from "../core/runtime";

/** The current entity, context and action slots. */
export function useContextState() {
  return useSyncExternalStore(contextEngine.subscribe, contextEngine.getState);
}

/**
 * Publishes contextual actions for the screen the component renders in.
 *
 *   useContextProvider("code.agent", () => ({ id, label, actions }), [status]);
 *
 * `resolve` is asked whenever the entity changes or `deps` change. Return
 * null to leave the situation to a lower-priority provider. Providers for a
 * specific kind of entity should use a higher `priority` than a module-wide
 * fallback.
 */
export function useContextProvider(
  id: string,
  resolve: (input: ContextInput) => ActionContext | null,
  deps: DependencyList,
  priority = 0,
): void {
  const scope = useFocusScope();
  useEffect(
    () => contextRegistry.register({ id, scope, priority, resolve }),
    // `resolve` is expected to close over `deps`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, scope, priority, ...deps],
  );
}
