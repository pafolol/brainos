import { describe, expect, it } from "vitest";
import { matches } from "../match";

describe("matches", () => {
  it("ignores case and accents, in both directions", () => {
    expect(matches("musica", "Música")).toBe(true);
    expect(matches("MÚSICA", "musica")).toBe(true);
  });

  it("finds a word anywhere in a field", () => {
    expect(matches("lech", "Comprar leche")).toBe(true);
    expect(matches("pan", "Comprar leche")).toBe(false);
  });

  it("needs every word, each in any field", () => {
    expect(matches("notes board", "Notes", "Boards for notes and diagrams")).toBe(true);
    expect(matches("notes weather", "Notes", "Boards for notes and diagrams")).toBe(false);
  });

  it("matches everything when the query is empty or blank", () => {
    expect(matches("", "anything")).toBe(true);
    expect(matches("   ", "anything")).toBe(true);
  });

  it("treats a missing field as empty", () => {
    expect(matches("store", "Store", undefined)).toBe(true);
    expect(matches("store", undefined)).toBe(false);
  });
});
