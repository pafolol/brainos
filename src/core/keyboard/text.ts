import { BASE_WORDS } from "./words";

/**
 * Text editing and word prediction for the on-screen keyboard. Pure, so the
 * same rules apply whether a key was chosen by the eyes, a click, an SSVEP
 * detection or a physical keyboard.
 */

/** One press on the keyboard. */
export type KeyPress =
  /** A letter, a mark, or pasted text, inserted as it is. */
  | { kind: "text"; value: string }
  | { kind: "backspace" }
  /** A predicted word: it replaces the word being typed. */
  | { kind: "word"; word: string };

const WORD_TAIL = /[^\s.,;:!?¿¡()"]*$/;
const SEPARATOR = /^[\s.,;:!?¿¡()"]+$/;
/** Marks that belong against the word before them, not after a space. */
const CLOSING_MARK = /^[.,;:!?)]$/;

/** The word being typed: everything since the last space or mark. */
export function currentWord(text: string): string {
  return WORD_TAIL.exec(text)?.[0] ?? "";
}

/** Lower case without accents, so "mas" finds "más" and "Que" finds "qué". */
export function fold(word: string): string {
  return word.toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Whether the next letter starts a sentence, and so is a capital. */
export function startsSentence(text: string): boolean {
  return /(^\s*|[.!?]\s+|[¿¡\n]\s*)$/.test(text);
}

function capitalise(word: string): string {
  return word.charAt(0).toLocaleUpperCase("es") + word.slice(1);
}

function isCapital(letter: string): boolean {
  return letter !== letter.toLocaleLowerCase("es");
}

/** The text with the word being typed replaced by `word` and a space. */
export function acceptWord(text: string, word: string): string {
  const partial = currentWord(text);
  const head = text.slice(0, text.length - partial.length);
  const capital = partial ? isCapital(partial.charAt(0)) : startsSentence(head);
  return `${head}${capital ? capitalise(word) : word} `;
}

/**
 * The text after one press. `plain` text (an address, a command, a key) is
 * typed exactly as pressed, with no tidying of marks.
 */
export function applyPress(text: string, press: KeyPress, plain = false): string {
  switch (press.kind) {
    case "backspace":
      // By code point, so an emoji or a pasted symbol goes in one step.
      return Array.from(text).slice(0, -1).join("");
    case "word":
      return acceptWord(text, press.word);
    case "text":
      // After an accepted word the space is already there: "hola ," reads
      // "hola, " instead.
      if (!plain && CLOSING_MARK.test(press.value) && / $/.test(text) && !/ {2}$/.test(text)) {
        return `${text.slice(0, -1)}${press.value} `;
      }
      return text + press.value;
  }
}

/** The word a press finishes, if any: it is worth remembering. */
export function finishedWord(text: string, press: KeyPress): string | null {
  if (press.kind === "word") return press.word;
  if (press.kind !== "text" || !SEPARATOR.test(press.value)) return null;
  const word = currentWord(text);
  return word.length > 1 ? word : null;
}

/** How a finished word is remembered: in lower case, unless it is a name. */
export function wordToLearn(word: string, text: string): string {
  // "OK", "BCI": all capitals are part of the word.
  if (word.length > 1 && word === word.toLocaleUpperCase("es")) return word;
  const head = text.slice(0, text.length - currentWord(text).length);
  // A capital at the start of a sentence says nothing about the word.
  return startsSentence(head) ? word.toLocaleLowerCase("es") : word;
}

/**
 * Up to `count` words that finish what is being typed, best first.
 *
 * Words the user has typed come before the built-in list: each use counts 1,
 * and a built-in word scores less than 1 by how common it is. With nothing
 * typed yet, the most likely words are offered as they are.
 */
export function predict(
  text: string,
  learned: Readonly<Record<string, number>>,
  count = 4,
  base: readonly string[] = BASE_WORDS,
): string[] {
  const partial = currentWord(text);
  const prefix = fold(partial);
  const scores = new Map<string, number>();

  base.forEach((word, rank) => {
    if (fold(word).startsWith(prefix)) scores.set(word, 1 - rank / base.length);
  });
  for (const [word, uses] of Object.entries(learned)) {
    if (uses > 0 && fold(word).startsWith(prefix)) scores.set(word, (scores.get(word) ?? 0) + uses);
  }
  // Offering exactly what is already typed would only add a space.
  scores.delete(partial);
  scores.delete(partial.toLocaleLowerCase("es"));

  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"))
    .slice(0, count)
    .map(([word]) => word);
}
