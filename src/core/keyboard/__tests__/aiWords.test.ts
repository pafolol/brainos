import { describe, expect, it } from "vitest";
import { mergeWords, parseWords, wordQuestion } from "../aiWords";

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
