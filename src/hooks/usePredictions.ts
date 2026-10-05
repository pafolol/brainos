import { useEffect, useMemo, useRef, useState } from "react";
import { useFocusStore } from "../core/focus/focusStore";
import {
  WORD_INSTRUCTIONS,
  mergeLetters,
  mergeWords,
  nextLetters,
  parseLetters,
  parseWords,
  wordQuestion,
} from "../core/keyboard/aiWords";
import { askSuggestionModel } from "../core/suggest";
import { useKeyboardWords } from "../stores/keyboardStore";

/** How long the text must stand before the model is asked about it. */
const DEBOUNCE_MS = 250;
/** Texts remembered, so deleting back to one costs nothing. */
const CACHE_SIZE = 200;

interface Answer {
  words: string[];
  letters: string[];
}

const NOTHING: Answer = { words: [], letters: [] };
const cache = new Map<string, Answer>();

const WORD_KEY = "keyboard.word.";
const onWord = (id: string | null) => Boolean(id?.startsWith(WORD_KEY));

export interface Predictions {
  /** Words to offer, most likely first. */
  words: string[];
  /** Next letters, most likely first; a space is " ". */
  letters: string[];
  /** Whether the model has had its say about exactly this text (or cannot be asked). */
  ready: boolean;
}

/**
 * What the keyboard predicts for `text`: the model's words and letters when
 * it has answered about exactly this text, with the built-in ones at once
 * and for the places it leaves. Without a key, or with suggestions off, only
 * the built-in ones.
 *
 * The words never change under the eyes: while a word key is being looked
 * at, the ones on show stay until the text itself changes.
 */
export function usePredictions(text: string, localWords: string[]): Predictions {
  const learned = useKeyboardWords((s) => s.learned);
  const [answer, setAnswer] = useState<(Answer & { text: string }) | null>(null);

  useEffect(() => {
    const known = cache.get(text);
    if (known) {
      setAnswer({ text, ...known });
      return;
    }
    let current = true;
    const timer = setTimeout(async () => {
      const reply = await askSuggestionModel(WORD_INSTRUCTIONS, wordQuestion(text)).catch(() => null);
      // No answer still settles the matter: the built-in predictions stand.
      const found = reply === null ? NOTHING : { words: parseWords(reply, text), letters: parseLetters(reply) };
      if (reply !== null) {
        if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value as string);
        cache.set(text, found);
      }
      if (current) setAnswer({ text, ...found });
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text]);

  const ready = answer?.text === text;
  const words = useMemo(() => mergeWords(ready ? answer.words : [], localWords), [ready, answer, localWords]);
  const letters = useMemo(
    () => mergeLetters(ready ? answer.letters : [], nextLetters(text, learned)),
    [ready, answer, text, learned],
  );

  const looking = useFocusStore((s) => onWord(s.gazeTargetId) || onWord(s.hoveredId));
  const shown = useRef({ text, words });
  if (!looking || shown.current.text !== text) shown.current = { text, words };
  return { words: shown.current.words, letters, ready };
}
