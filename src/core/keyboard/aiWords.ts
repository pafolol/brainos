import { currentWord, fold } from "./text";

/**
 * Word prediction by a language model, for the on-screen keyboard. The model
 * reads the whole sentence, so it can offer the next word before a letter of
 * it is typed, which the built-in word list (`predict` in `text.ts`) cannot.
 *
 * Pure: what to ask and how to read the answer. The asking is done with the
 * suggestions' key and allowance (`core/suggest`), whose answer has one fixed
 * shape, `{ suggestions: [{ move, arg, label }] }`; a word travels in `arg`.
 */

/** How many words the keyboard offers. */
export const WORD_COUNT = 4;

/** How much of the text the model is shown: the last few sentences. */
const CONTEXT_CHARS = 400;
const MAX_WORD_LENGTH = 30;

export const WORD_INSTRUCTIONS = [
  "You predict words for a person writing slowly on an on-screen keyboard, one word at a time.",
  "You are given the text written so far, between <text> and </text>.",
  "If it ends in the beginning of a word, give the words most likely to finish that word.",
  "If it is empty or ends in a space or a mark, give the most likely next words.",
  `Reply with exactly ${WORD_COUNT} suggestions, the most likely first, all different. For each one:`,
  'move is "word"; arg is the whole word, one word with no spaces or marks, spelled with its accents;',
  "label is the same word.",
  "Write in the language of the text; when there is too little to tell, in Spanish.",
].join("\n");

/** What the model is asked about a text. */
export function wordQuestion(text: string): string {
  return `<text>${text.slice(-CONTEXT_CHARS)}</text>`;
}

/**
 * The words in the model's answer that the keyboard can offer for `text`:
 * single words, and, while a word is being typed, only ones that finish it,
 * since accepting a word replaces what was typed of it.
 */
export function parseWords(answer: string, text: string): string[] {
  let list: unknown;
  try {
    list = (JSON.parse(answer) as { suggestions?: unknown }).suggestions;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];

  const partial = fold(currentWord(text));
  const seen = new Set<string>();
  const words: string[] = [];
  for (const item of list) {
    const arg: unknown = (item as { arg?: unknown } | null)?.arg;
    if (typeof arg !== "string") continue;
    const word = arg.trim().replace(/[.,;:!?]+$/, "");
    const folded = fold(word);
    if (!word || word.length > MAX_WORD_LENGTH || /[\s.,;:!?¿¡()"]/.test(word)) continue;
    // Offering exactly what is already typed would only add a space.
    if (!folded.startsWith(partial) || folded === partial || seen.has(folded)) continue;
    seen.add(folded);
    words.push(word);
  }
  return words.slice(0, WORD_COUNT);
}

/** The model's words first, then the built-in ones for the places left. */
export function mergeWords(model: readonly string[], local: readonly string[], count = WORD_COUNT): string[] {
  const seen = new Set<string>();
  return [...model, ...local]
    .filter((word) => {
      const key = fold(word);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, count);
}
