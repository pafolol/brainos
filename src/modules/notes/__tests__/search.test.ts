import { describe, expect, it } from "vitest";
import { searchNotes } from "../search";

const notes = [
  { name: "a.board.json", title: "Plan de música", nodes: 1 },
  { name: "b.board.json", title: "Ideas", nodes: 3 },
  { name: "c.board.json", title: "musica rota", nodes: 0, error: "The note has no title" },
];

describe("searching notes", () => {
  it("finds notes by title and says how big they are", () => {
    const found = searchNotes(notes, "musica", () => undefined);
    expect(found.map((r) => [r.id, r.title, r.detail])).toEqual([["a.board.json", "Plan de música", "1 shape"]]);
    expect(searchNotes(notes, "ideas", () => undefined)[0].detail).toBe("3 shapes");
  });

  it("leaves out notes that cannot be opened", () => {
    expect(searchNotes(notes, "rota", () => undefined)).toEqual([]);
  });

  it("opens the note it found", () => {
    const opened: string[] = [];
    searchNotes(notes, "ideas", (name) => opened.push(name))[0].open();
    expect(opened).toEqual(["b.board.json"]);
  });
});
