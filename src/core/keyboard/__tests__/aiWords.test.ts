import { describe, expect, it } from "vitest";
import { mergeLetters, mergeWords, nextLetters, parseLetters, parseWords, wordQuestion } from "../aiWords";

const answer = (...words: string[]) =>
  JSON.stringify({ suggestions: words.map((word) => ({ move: "word", arg: word, label: word })) });

describe("words from the model", () => {
  it("offers the next words after a space", () => {
    expect(parseWords(answer("agua", "comer", "ir", "dormir"), "Quiero ")).toEqual(["agua", "comer", "ir", "dormir"]);
  });

  it("keeps only words that finish the one being typed, whatever its accents and capitals", () => {
    expect(parseWords(answer("más", "mañana", "tarde", "Madrid"), "hasta ma")).toEqual(["más", "mañana", "Madrid"]);
  });

  it("drops what is already typed, repeats, phrases and marks", () => {
    expect(parseWords(answer("que", "qué", "queso", "que tal", "queda.", "queda"), "que")).toEqual(["queso", "queda"]);
  });

  it("offers nothing for an answer it cannot read", () => {
    expect(parseWords("not json", "hola ")).toEqual([]);
    expect(parseWords(JSON.stringify({ suggestions: [{ arg: 3 }, null] }), "hola ")).toEqual([]);
  });

  it("shows the model only the end of a long text", () => {
    const question = wordQuestion(`${"x".repeat(1000)} fin`);
    expect(question.length).toBeLessThan(450);
    expect(question.endsWith(" fin</text>")).toBe(true);
  });
});

describe("the model's words with the built-in ones", () => {
  it("puts the model's first and fills the rest, without repeats", () => {
    expect(mergeWords(["agua", "más"], ["mas", "de", "la", "que"])).toEqual(["agua", "más", "de", "la"]);
    expect(mergeWords([], ["de", "la"])).toEqual(["de", "la"]);
  });
});

describe("next letters", () => {
  const mixed = JSON.stringify({
    suggestions: [
      { move: "word", arg: "casa", label: "casa" },
      { move: "letter", arg: "a", label: "a" },
      { move: "letter", arg: "space", label: "space" },
      { move: "letter", arg: "Ó", label: "ó" },
      { move: "letter", arg: "ñ", label: "ñ" },
      { move: "letter", arg: "a", label: "a" },
      { move: "letter", arg: "ab", label: "ab" },
      { move: "letter", arg: "3", label: "3" },
    ],
  });

  it("reads the model's letters: one key each, a space by name, accents off, ñ kept", () => {
    expect(parseLetters(mixed)).toEqual(["a", " ", "o", "ñ"]);
    expect(parseLetters("not json")).toEqual([]);
  });

  it("keeps letters out of the words and words out of the letters", () => {
    expect(parseWords(mixed, "la ")).toEqual(["casa"]);
  });

  it("guesses without a model from the words that could be coming", () => {
    const base = ["que", "queso", "quien", "para"];
    // "qu" goes on with e or i; nothing else is known, so common letters fill in.
    expect(nextLetters("qu", {}, 4, base).slice(0, 2)).toEqual(["e", "i"]);
    // "que" is a whole word already: a space is the likeliest key.
    expect(nextLetters("que", {}, 3, base)[0]).toBe(" ");
    // The user's own words count for more than the list.
    expect(nextLetters("pa", { pato: 5 }, 2, base)).toEqual(["t", "r"]);
    // Between words, the letters that most often start one.
    expect(nextLetters("hola ", {}, 3, base)).toEqual(["d", "c", "e"]);
  });

  it("puts the model's letters first and fills the rest", () => {
    expect(mergeLetters(["s", " "], ["e", "s", "a"], 4)).toEqual(["s", " ", "e", "a"]);
  });
});
