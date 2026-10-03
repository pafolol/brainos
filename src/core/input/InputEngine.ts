import type { BrainCommand, CommandEvent, InputSource } from "./commands";

export type CommandListener = (event: CommandEvent) => void;
export type Dispatch = (command: BrainCommand, source?: InputSource) => void;

/**
 * An input source. Adapters translate raw device signals into BrainCommands
 * and hand them to `dispatch`; they know nothing about the UI.
 */
export interface InputAdapter {
  readonly id: string;
  start(dispatch: Dispatch): void;
  stop(): void;
}

interface AdapterEntry {
  adapter: InputAdapter;
  running: boolean;
}

/**
 * The single entry point for everything the user (or their brain) does.
 *
 * The engine is a typed event bus: adapters dispatch, the shell and modules
 * subscribe. It holds no UI state and has no opinion about what a command
 * means.
 */
export class InputEngine {
  private listeners = new Set<CommandListener>();
  private adapters = new Map<string, AdapterEntry>();
  private sequence = 0;

  dispatch = (command: BrainCommand, source: InputSource = "api"): CommandEvent => {
    const event: CommandEvent = {
      id: ++this.sequence,
      command,
      source,
      timestamp: performance.now(),
    };
    // Copy so a listener may unsubscribe while handling the event.
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (error) {
        console.error("[InputEngine] listener failed", error);
      }
    }
    return event;
  };

  subscribe(listener: CommandListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Registers an adapter. It stays idle until enabled. */
  attach(adapter: InputAdapter, enabled = true): void {
    this.detach(adapter.id);
    this.adapters.set(adapter.id, { adapter, running: false });
    this.setEnabled(adapter.id, enabled);
  }

  detach(id: string): void {
    this.setEnabled(id, false);
    this.adapters.delete(id);
  }

  setEnabled(id: string, enabled: boolean): void {
    const entry = this.adapters.get(id);
    if (!entry || entry.running === enabled) return;
    entry.running = enabled;
    if (enabled) entry.adapter.start(this.dispatch);
    else entry.adapter.stop();
  }

  isEnabled(id: string): boolean {
    return this.adapters.get(id)?.running ?? false;
  }

  stopAll(): void {
    for (const id of this.adapters.keys()) this.setEnabled(id, false);
  }
}

export const inputEngine = new InputEngine();
