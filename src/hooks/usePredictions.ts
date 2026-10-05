import { useEffect, useMemo, useRef, useState } from "react";
import { useFocusStore } from "../core/focus/focusStore";
import { WORD_INSTRUCTIONS, mergeWords, parseWords, wordQuestion } from "../core/keyboard/aiWords";
import { askSuggestionModel } from "../core/suggest";

/** How long the text must stand before the model is asked about it. */
const DEBOUNCE_MS = 250;
/** Texts remembered, so deleting back to one costs nothing. */
const CACHE_SIZE = 200;
const cache = new Map<string, string[]>();

const WORD_KEY = "keyboard.word.";
const onWord = (id: string | null) => Boolean(id?.startsWith(WORD_KEY));

export interface Predictions {
  /** Words to offer, most likely first. */
  words: string[];
}

/**
 * The words the keyboard offers for `text`: the model's when it has answered
 * about exactly this text, with the built-in ones (`localWords`) at once and
 * for the places it leaves. Without a key, or with suggestions off, only the
 * built-in ones.
 *
 * The words never change under the eyes: while a word key is being looked
 * at, the ones on show stay until the text itself changes.
 */
export function usePredictions(text: string, localWords: string[]): Predictions {
  const [answer, setAnswer] = useState<{ text: string; words: string[] } | null>(null);

  useEffect(() => {
    const known = cache.get(text);
    if (known) {
      setAnswer({ text, words: known });
      return;
    }
    let current = true;
    const timer = setTimeout(async () => {
      const reply = await askSuggestionModel(WORD_INSTRUCTIONS, wordQuestion(text)).catch(() => null);
      if (reply === null) return;
      const words = parseWords(reply, text);
      if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value as string);
      cache.set(text, words);
      if (current) setAnswer({ text, words });
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text]);

  const words = useMemo(
    () => mergeWords(answer?.text === text ? answer.words : [], localWords),
    [answer, text, localWords],
  );

  const looking = useFocusStore((s) => onWord(s.gazeTargetId) || onWord(s.hoveredId));
  const shown = useRef({ text, words });
  if (!looking || shown.current.text !== text) shown.current = { text, words };
  return { words: shown.current.words };
}
