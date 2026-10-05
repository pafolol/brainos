import { MAX_LENGTH, MAX_SUGGESTIONS } from "../agent/suggestions";
import type { Move, Situation, Suggestion } from "./types";

export const INSTRUCTIONS = [
  "You suggest what the user of a hands-free desktop might want to do next.",
  "You are told when it is, what the user has been doing, what is on screen and which moves are allowed there.",
  "Use all of it: prefer what follows on from what the user just did and fits the time of day.",
  `Reply with up to ${MAX_SUGGESTIONS} suggestions, the most likely first. Each has:`,
  "move: the id of one allowed move; arg: that move's argument;",
  `label: a short command of at most four words and ${MAX_LENGTH} characters, shown on a button.`,
  "Suggest only what fits what is on screen right now, and make the suggestions clearly different from each other.",
].join("\n");

export interface SuggestionEngineOptions {
  /** Asks the model; resolves to its JSON answer, or null when it cannot be asked. */
  ask: (instructions: string, situation: string) => Promise<string | null>;
  /** Switched on, with a key, and within the day's allowance. */
  enabled: () => boolean;
  /**
   * True while the user is choosing among the actions on offer. An answer
   * that arrives then waits for `release`, so nothing changes under a
   * selection that is already being made.
   */
  held: () => boolean;
  /** How long a situation must last before it is worth asking about. */
  debounceMs?: number;
}

/** What the model chose, before it is tied to a module's moves. */
interface Choice {
  move: string;
  arg: string;
  label: string;
}

const NONE: Suggestion[] = [];
/** Situations remembered, so looking back at something costs nothing. */
const CACHE_SIZE = 100;

function parse(answer: string): Choice[] {
  try {
    const list: unknown = (JSON.parse(answer) as { suggestions?: unknown }).suggestions;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (item): item is Choice =>
        typeof item?.move === "string" && typeof item.arg === "string" && typeof item.label === "string",
    );
  } catch {
    return [];
  }
}

const keyOf = (situation: Situation | null) =>
  situation && `${situation.text}\n${situation.moves.map((move) => move.id).join(",")}`;

/**
 * Keeps suggestions for whatever situation the active module reports.
 * Framework-free: modules call `setSituation`, the shell reads `current`.
 */
export class SuggestionEngine {
  private listeners = new Set<() => void>();
  private cache = new Map<string, Choice[]>();
  private key: string | null = null;
  private moves: Move[] = [];
  private shown: Suggestion[] = NONE;
  /** An answer for the current situation, waiting for the user to look away. */
  private parked = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly debounceMs: number;

  constructor(private options: SuggestionEngineOptions) {
    this.debounceMs = options.debounceMs ?? 400;
  }

  current = (): Suggestion[] => this.shown;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Whether `current` is about this situation rather than the one before it. */
  matches(situation: Situation | null): boolean {
    return keyOf(situation) === this.key;
  }

  /** What is on screen now; null when no module has anything to say. */
  setSituation(situation: Situation | null): void {
    const key = keyOf(situation);
    // Always the module's latest closures, so a suggestion runs current code.
    this.moves = situation?.moves ?? [];
    if (key === this.key) return;

    clearTimeout(this.timer);
    this.key = key;
    this.parked = false;
    // The situation itself changed, so what is on offer changes with it.
    this.show();
    if (!situation || !key || this.cache.has(key) || !this.options.enabled()) return;

    const question = `${situation.text}\n\nAllowed moves:\n${situation.moves
      .map((move) => `- ${move.id}(arg): ${move.describe}`)
      .join("\n")}`;
    this.timer = setTimeout(() => void this.ask(key, question), this.debounceMs);
  }

  /** The user is no longer choosing an action: a waiting answer may appear. */
  release(): void {
    if (!this.parked) return;
    this.parked = false;
    this.show();
  }

  private async ask(key: string, question: string): Promise<void> {
    let answer: string | null = null;
    try {
      answer = await this.options.ask(INSTRUCTIONS, question);
    } catch (error) {
      console.warn("[suggest] the model could not be asked", error);
    }
    if (answer === null) return;
    if (this.cache.size >= CACHE_SIZE) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, parse(answer));
    if (key !== this.key) return;
    if (this.options.held()) this.parked = true;
    else this.show();
  }

  /** Ties the remembered choices for this situation to the module's moves. */
  private show(): void {
    const labels = new Set<string>();
    const next: Suggestion[] = [];
    for (const choice of (this.key && this.cache.get(this.key)) || []) {
      const label = choice.label.trim();
      const id = choice.move;
      const accepted = this.moves.find((move) => move.id === id)?.accepts(choice.arg);
      if (!accepted || label.length < 2 || label.length > MAX_LENGTH || labels.has(label.toLowerCase())) continue;
      labels.add(label.toLowerCase());
      // Looked up when run, not now: the module may have re-rendered since.
      next.push({ label, run: () => this.moves.find((move) => move.id === id)?.run(choice.arg) });
      if (next.length === MAX_SUGGESTIONS) break;
    }
    if (next.length === 0 && this.shown.length === 0) return;
    this.shown = next.length ? next : NONE;
    for (const listener of [...this.listeners]) listener();
  }
}
