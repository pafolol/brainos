import type { ActionContext, ContextInput, ContextProvider } from "./types";

type Listener = () => void;

/** Where modules publish the actions they offer. */
export class ContextRegistry {
  private providers = new Map<string, ContextProvider>();
  private listeners = new Set<Listener>();

  /** Adds or replaces a provider. Returns a function that removes it. */
  register(provider: ContextProvider): () => void {
    this.providers.set(provider.id, provider);
    this.emit();
    return () => {
      if (this.providers.get(provider.id) !== provider) return;
      this.providers.delete(provider.id);
      this.emit();
    };
  }

  /**
   * The context for a situation: providers of the active scope are asked in
   * priority order and the first one with an answer wins, so a provider for
   * a specific entity overrides a module-wide fallback.
   */
  resolve(input: ContextInput): ActionContext | null {
    const candidates = [...this.providers.values()]
      .filter((provider) => provider.scope === input.scope)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    for (const provider of candidates) {
      try {
        const context = provider.resolve(input);
        if (context && context.actions.length > 0) return context;
      } catch (error) {
        console.error(`[context] provider "${provider.id}" failed`, error);
      }
    }
    return null;
  }

  /** Tell observers that some provider's answer may have changed. */
  invalidate(): void {
    this.emit();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export const contextRegistry = new ContextRegistry();
