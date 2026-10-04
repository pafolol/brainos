import { useCallback, useMemo, useReducer, useRef } from "react";
import { applyPress, finishedWord, predict, startsSentence, wordToLearn, type KeyPress } from "../core/keyboard/text";
import { useKeyboardWords } from "../stores/keyboardStore";

/** Shift for the next letter, for every letter, or off. */
export type ShiftMode = "off" | "once" | "lock";

/** Which page of keys is showing. */
export type KeyPage = "letters" | "symbols";

const ACCENTED: Record<string, string> = { a: "á", e: "é", i: "í", o: "ó", u: "ú" };
const LETTER = /^\p{L}$/u;
const NO_PREDICTIONS: string[] = [];

export interface GazeTypingOptions {
  /**
   * Typed exactly as pressed: no capital at the start of a sentence, no word
   * suggestions, nothing learned, marks left where they fall. For addresses,
   * commands, paths and keys.
   */
  plain?: boolean;
}

export interface GazeTyping {
  text: string;
  plain: boolean;
  predictions: string[];
  shift: ShiftMode;
  /** The next vowel takes an acute accent. */
  accent: boolean;
  page: KeyPage;
  /** Whether the next letter comes out as a capital (shift, or a new sentence). */
  upper: boolean;
  /** Types text as a key would: one letter takes the modifiers, "\b" deletes. */
  type: (value: string) => void;
  chooseWord: (word: string) => void;
  cycleShift: () => void;
  toggleAccent: () => void;
  togglePage: () => void;
  /** How a letter key reads right now. */
  letterLabel: (letter: string) => string;
}

/**
 * The state behind an on-screen keyboard: modifiers, prediction and the
 * rules for applying a press to the text.
 *
 * Presses can arrive faster than React renders (a TEXT burst, a paste), so
 * the latest text and modifiers are kept in refs and every press builds on
 * them, not on the last render.
 */
export function useGazeTyping(
  value: string,
  setValue: (text: string) => void,
  { plain = false }: GazeTypingOptions = {},
): GazeTyping {
  const learned = useKeyboardWords((s) => s.learned);
  const learn = useKeyboardWords((s) => s.learn);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const latest = useRef(value);
  latest.current = value;
  const modifiers = useRef({ shift: "off" as ShiftMode, accent: false, page: "letters" as KeyPage });

  const apply = useCallback(
    (press: KeyPress) => {
      const before = latest.current;
      const word = plain ? null : finishedWord(before, press);
      if (word) learn(wordToLearn(word, before));
      const after = applyPress(before, press, plain);
      latest.current = after;
      setValue(after);
    },
    [learn, setValue, plain],
  );

  const type = useCallback(
    (raw: string) => {
      if (raw === "\b") return apply({ kind: "backspace" });
      if (!LETTER.test(raw)) return apply({ kind: "text", value: raw });

      const mods = modifiers.current;
      const lower = raw.toLocaleLowerCase("es");
      // A capital from a physical keyboard stays one.
      const upper = mods.shift !== "off" || (!plain && startsSentence(latest.current)) || raw !== lower;
      let letter = mods.accent ? (ACCENTED[lower] ?? lower) : lower;
      if (upper) letter = letter.toLocaleUpperCase("es");
      modifiers.current = { ...mods, shift: mods.shift === "once" ? "off" : mods.shift, accent: false };
      apply({ kind: "text", value: letter });
      if (mods.accent || mods.shift === "once") rerender();
    },
    [apply, plain],
  );

  const chooseWord = useCallback((word: string) => apply({ kind: "word", word }), [apply]);

  const cycleShift = useCallback(() => {
    const next: Record<ShiftMode, ShiftMode> = { off: "once", once: "lock", lock: "off" };
    modifiers.current = { ...modifiers.current, shift: next[modifiers.current.shift] };
    rerender();
  }, []);

  const toggleAccent = useCallback(() => {
    modifiers.current = { ...modifiers.current, accent: !modifiers.current.accent };
    rerender();
  }, []);

  const togglePage = useCallback(() => {
    const page = modifiers.current.page === "letters" ? "symbols" : "letters";
    modifiers.current = { ...modifiers.current, page };
    rerender();
  }, []);

  const { shift, accent, page } = modifiers.current;
  const upper = shift !== "off" || (!plain && startsSentence(value));
  const predictions = useMemo(() => (plain ? NO_PREDICTIONS : predict(value, learned)), [plain, value, learned]);

  const letterLabel = (letter: string) => {
    const shown = accent ? (ACCENTED[letter] ?? letter) : letter;
    return upper ? shown.toLocaleUpperCase("es") : shown;
  };

  return {
    text: value,
    plain,
    predictions,
    shift,
    accent,
    page,
    upper,
    type,
    chooseWord,
    cycleShift,
    toggleAccent,
    togglePage,
    letterLabel,
  };
}
