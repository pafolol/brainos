import { useCallback, useMemo, useReducer, useRef } from "react";
import { applyPress, finishedWord, predict, startsSentence, wordToLearn, type KeyPress } from "../core/keyboard/text";
import { useKeyboardWords } from "../stores/keyboardStore";

/** Shift for the next letter, for every letter, or off. */
export type ShiftMode = "off" | "once" | "lock";

const ACCENTED: Record<string, string> = { a: "á", e: "é", i: "í", o: "ó", u: "ú" };
const LETTER = /^\p{L}$/u;

export interface GazeTyping {
  text: string;
  predictions: string[];
  shift: ShiftMode;
  /** The next vowel takes an acute accent. */
  accent: boolean;
  /** Whether the next letter comes out as a capital (shift, or a new sentence). */
  upper: boolean;
  /** Types text as a key would: one letter takes the modifiers, "\b" deletes. */
  type: (value: string) => void;
  chooseWord: (word: string) => void;
  cycleShift: () => void;
  toggleAccent: () => void;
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
export function useGazeTyping(value: string, setValue: (text: string) => void): GazeTyping {
  const learned = useKeyboardWords((s) => s.learned);
  const learn = useKeyboardWords((s) => s.learn);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const latest = useRef(value);
  latest.current = value;
  const modifiers = useRef({ shift: "off" as ShiftMode, accent: false });

  const apply = useCallback(
    (press: KeyPress) => {
      const before = latest.current;
      const word = finishedWord(before, press);
      if (word) learn(wordToLearn(word, before));
      const after = applyPress(before, press);
      latest.current = after;
      setValue(after);
    },
    [learn, setValue],
  );

  const type = useCallback(
    (raw: string) => {
      if (raw === "\b") return apply({ kind: "backspace" });
      if (!LETTER.test(raw)) return apply({ kind: "text", value: raw });

      const mods = modifiers.current;
      const lower = raw.toLocaleLowerCase("es");
      // A capital from a physical keyboard stays one.
      const upper = mods.shift !== "off" || startsSentence(latest.current) || raw !== lower;
      let letter = mods.accent ? (ACCENTED[lower] ?? lower) : lower;
      if (upper) letter = letter.toLocaleUpperCase("es");
      modifiers.current = { shift: mods.shift === "once" ? "off" : mods.shift, accent: false };
      apply({ kind: "text", value: letter });
      if (mods.accent || mods.shift === "once") rerender();
    },
    [apply],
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

  const { shift, accent } = modifiers.current;
  const upper = shift !== "off" || startsSentence(value);
  const predictions = useMemo(() => predict(value, learned), [value, learned]);

  const letterLabel = (letter: string) => {
    const shown = accent ? (ACCENTED[letter] ?? letter) : letter;
    return upper ? shown.toLocaleUpperCase("es") : shown;
  };

  return { text: value, predictions, shift, accent, upper, type, chooseWord, cycleShift, toggleAccent, letterLabel };
}
