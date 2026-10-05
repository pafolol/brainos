import { SLOT_COUNT, slotId } from "../../context/types";
import type { BrainCommand } from "../commands";
import type { Dispatch, InputAdapter } from "../InputEngine";

const NAVIGATION: Record<string, BrainCommand> = {
  ArrowUp: { type: "MOVE_UP" },
  ArrowDown: { type: "MOVE_DOWN" },
  ArrowLeft: { type: "MOVE_LEFT" },
  ArrowRight: { type: "MOVE_RIGHT" },
  Enter: { type: "SELECT" },
  Escape: { type: "BACK" },
  Home: { type: "HOME" },
};

const SYSTEM: Record<string, BrainCommand> = {
  F1: { type: "SYSTEM", action: "toggle-dev-overlay" },
  F2: { type: "SYSTEM", action: "toggle-demo-console" },
  F3: { type: "SYSTEM", action: "toggle-mute" },
  F11: { type: "SYSTEM", action: "toggle-fullscreen" },
};

/** Keys that auto-repeat while held. Select/back must be pressed again. */
const REPEATABLE = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Backspace"]);

/** Starts and stops debug mode, the one key that always answers. */
const DEBUG_KEY = "F8";

export interface KeyboardAdapterOptions {
  /**
   * Whether the keyboard may drive the shell (debug mode). Without it only
   * the debug key and the quit chord are heard.
   */
  allowed: () => boolean;
  /**
   * Whether the focused target currently accepts text. While it does,
   * printable keys become TEXT commands; otherwise they are ignored.
   */
  isTextEntryActive: () => boolean;
}

/**
 * The keyboard is a stand-in for the BCI: it produces exactly the commands a
 * brain signal eventually will, through the same engine. It only does so in
 * debug mode; otherwise it listens for F8, which starts it, and nothing else.
 */
export class KeyboardAdapter implements InputAdapter {
  readonly id = "keyboard";
  private dispatch: Dispatch | null = null;

  constructor(private options: KeyboardAdapterOptions) {}

  start(dispatch: Dispatch): void {
    this.dispatch = dispatch;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("paste", this.onPaste);
  }

  stop(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("paste", this.onPaste);
    this.dispatch = null;
  }

  private translate(event: KeyboardEvent): BrainCommand | null {
    // Development escape hatch: fullscreen must never trap the developer.
    if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "q") {
      return { type: "SYSTEM", action: "quit" };
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    if (event.key === DEBUG_KEY) return event.repeat ? null : { type: "SYSTEM", action: "toggle-debug" };
    if (!this.options.allowed()) return null;

    const system = SYSTEM[event.key];
    if (system) return event.repeat ? null : system;

    const navigation = NAVIGATION[event.key];
    if (navigation) return event.repeat && !REPEATABLE.has(event.key) ? null : navigation;

    if (this.options.isTextEntryActive()) {
      if (event.key === "Backspace") return { type: "TEXT", value: "\b" };
      if (event.key.length === 1) return { type: "TEXT", value: event.key };
    } else if (event.key === "Backspace" && !event.repeat) {
      return { type: "BACK" };
    } else if (!event.repeat && event.key >= "1" && event.key <= String(SLOT_COUNT)) {
      // Number keys stand in for an SSVEP at an action slot's frequency.
      return { type: "ACTIVATE", target: slotId(Number(event.key)) };
    }
    return null;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const command = this.translate(event);
    if (!command) return;
    event.preventDefault();
    this.dispatch?.(command, "keyboard");
  };

  /** Pasting types the clipboard's text into whatever accepts text. */
  private onPaste = (event: ClipboardEvent): void => {
    // Text targets hold one line; a copied key or address often ends in a newline.
    const text = event.clipboardData?.getData("text/plain").replace(/\s*[\r\n]+\s*/g, " ").trim();
    if (!text || !this.options.allowed() || !this.options.isTextEntryActive()) return;
    event.preventDefault();
    this.dispatch?.({ type: "TEXT", value: text }, "keyboard");
  };
}
