import { currentWord, fold } from "./text";
import { BASE_WORDS } from "./words";

/**
 * Prediction by a language model, for the on-screen keyboard: the words and
 * the single letters most likely to come next. The model reads the whole
 * sentence, so it can offer the next word before a letter of it is typed,
 * which the built-in word list (`predict` in `text.ts`) cannot.
 *
 * Pure: what to ask and how to read the answer. The asking is done with the
 * suggestions' key and allowance (`core/suggest`), whose answer has one fixed
 * shape, `{ suggestions: [{ move, arg, label }] }`; a word or a letter
 * travels in `arg`, and `move` says which it is.
 */

/** How many words the keyboard offers. */
export const WORD_COUNT = 4;
/** How many next letters are asked for; a keyboard shows as many as it has cells to spare. */
export const LETTER_COUNT = 6;

/** How much of the text the model is shown: the last few sentences. */
const CONTEXT_CHARS = 400;
const MAX_WORD_LENGTH = 30;

export const WORD_INSTRUCTIONS = [
  "You predict what a person writing slowly on an on-screen keyboard will type next.",
  "You are given the text written so far, between <text> and </text>.",
  `Reply with ${WORD_COUNT} word suggestions and then ${LETTER_COUNT} letter suggestions, each kind most likely first and all different.`,
  'A word suggestion: move is "word"; arg is the whole word, one word with no spaces or marks, spelled with its accents; label is the same word.',
  "If the text ends in the beginning of a word, the words are the ones most likely to finish that word;",
  "if it is empty or ends in a space or a mark, they are the most likely next words.",
  'A letter suggestion: move is "letter"; arg is the single character most likely to be typed next,',
  'a lower-case letter without its accent (ñ is a letter), or the word "space" when the word being typed is probably finished; label is the same.',
  "Write in the language of the text; when there is too little to tell, in Spanish.",
].join("\n");

/** What the model is asked about a text. */
export function wordQuestion(text: string): string {
  return `<text>${text.slice(-CONTEXT_CHARS)}</text>`;
}

interface Item {
  move: string;
  arg: string;
}

function items(answer: string): Item[] {
  let list: unknown;
  try {
    list = (JSON.parse(answer) as { suggestions?: unknown }).suggestions;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: { move?: unknown; arg?: unknown } | null) =>
    typeof item?.arg === "string" ? [{ move: typeof item.move === "string" ? item.move : "word", arg: item.arg }] : [],
  );
}

/**
 * The words in the model's answer that the keyboard can offer for `text`:
 * single words, and, while a word is being typed, only ones that finish it,
 * since accepting a word replaces what was typed of it.
 */
export function parseWords(answer: string, text: string): string[] {
  const partial = fold(currentWord(text));
  const seen = new Set<string>();
  const words: string[] = [];
  for (const { move, arg } of items(answer)) {
    if (move === "letter") continue;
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

const SPACE_NAMES = new Set([" ", "space", "espacio", "␣"]);
/** A letter key: accents are a key of their own, ñ is a letter. */
const LETTER = /^[a-zñ]$/;

function letterOf(raw: string): string | null {
  const lower = raw.toLocaleLowerCase("es");
  if (SPACE_NAMES.has(lower) || SPACE_NAMES.has(lower.trim())) return " ";
  const letter = lower.trim();
  const plain = letter === "ñ" ? letter : fold(letter);
  return LETTER.test(plain) ? plain : null;
}

/** The next letters in the model's answer, most likely first; a space is " ". */
export function parseLetters(answer: string): string[] {
  const letters: string[] = [];
  for (const { move, arg } of items(answer)) {
    const letter = move === "letter" ? letterOf(arg) : null;
    if (letter && !letters.includes(letter)) letters.push(letter);
  }
  return letters.slice(0, LETTER_COUNT);
}

/** Letters by how often they start a Spanish word, and by how often they come up at all. */
const WORD_START = "dcepasmltrnqhuvifgobjyzñkxw";
const ANYWHERE = "eaosrnidlctumpbgvyqhfzjñxkw";

/**
 * The next letters without a model: the ones that continue the words the
 * built-in list and the user's own words would offer, then the commonest
 * letters. A space is offered once what is typed is a whole word.
 */
export function nextLetters(
  text: string,
  learned: Readonly<Record<string, number>>,
  count = LETTER_COUNT,
  base: readonly string[] = BASE_WORDS,
): string[] {
  const partial = fold(currentWord(text));
  const scores = new Map<string, number>();
  const add = (word: string, weight: number) => {
    const folded = fold(word);
    if (!partial || !folded.startsWith(partial) || weight <= 0) return;
    const next = folded.length === partial.length ? " " : folded[partial.length];
    if (next === " " || LETTER.test(next)) scores.set(next, (scores.get(next) ?? 0) + weight);
  };
  base.forEach((word, rank) => add(word, 1 - rank / base.length));
  for (const [word, uses] of Object.entries(learned)) add(word, uses);

  const likely = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([letter]) => letter);
  return mergeLetters(likely, Array.from(partial ? ANYWHERE : WORD_START), count);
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

/** The model's letters first, then the built-in ones for the places left. */
export function mergeLetters(model: readonly string[], local: readonly string[], count = LETTER_COUNT): string[] {
  return [...new Set([...model, ...local])].slice(0, count);
}
