/**
 * Suggestions: what the user might want to do next, given what is on screen.
 *
 *   module -> Situation (text + moves) -> SuggestionEngine -> model -> Suggestion[]
 *
 * A module says what is going on in plain words and what a suggestion is
 * allowed to do there. The model only chooses among those moves and fills in
 * their one argument, so a suggestion can never do more than the module can.
 */

export interface Move {
  /** What the model calls it, e.g. `open_url`. */
  id: string;
  /** Told to the model: what the move does and what its argument is. */
  describe: string;
  /** Whether the module will carry the move out with this argument. */
  accepts(arg: string): boolean;
  run(arg: string): void;
}

export interface Situation {
  /** What is on screen and what is selected, in a few lines. */
  text: string;
  moves: Move[];
}

export interface Suggestion {
  /** A short command, shown on an action slot. */
  label: string;
  run(): void;
}
