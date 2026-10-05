import { describe, expect, it } from "vitest";
import { addNode, connect, emptyBoard } from "../board";
import { TIDY_TASK, boardSituation, labelMove, labelSituation, taskContext } from "../situation";

const board = connect(addNode(addNode(emptyBoard("Plan"), "box", 0, 0, "Camera"), "box", 6, 0, ""), "n1", "n2");

describe("what the agent is told with a task", () => {
  it("names the file, the format, the grid and the board as it is", () => {
    const context = taskContext("note-1.board.json", board, null);
    expect(context).toContain('The board is the file "note-1.board.json"');
    expect(context).toContain("16 columns by 9 rows");
    expect(context).toContain('"box" | "ellipse" | "text" | "sticky"');
    expect(context).toContain('"slate" | "red"');
    expect(context).toContain(JSON.stringify(board));
    expect(context).toContain("Nothing is selected.");
  });

  it("says which shape \"it\" is", () => {
    expect(taskContext("n.board.json", board, board.nodes[0])).toContain('pointing at the box "Camera" (id n1)');
  });

  it("keeps a shape's text from breaking out of the sentence", () => {
    const odd = addNode(emptyBoard("Plan"), "box", 0, 0, 'say "hi"\nnow');
    expect(taskContext("n.board.json", odd, odd.nodes[0])).toContain('pointing at the box "say \\"hi\\"\\nnow" (id n1)');
  });

  it("tidying may not add, remove or rename", () => {
    expect(TIDY_TASK).toMatch(/^Tidy/);
    expect(TIDY_TASK).toMatch(/do not add, remove or rename/i);
  });
});

describe("what the suggestion model is told", () => {
  it("describes the board and what is selected", () => {
    expect(boardSituation(emptyBoard("Plan"), null)).toContain("The board is empty.");
    const text = boardSituation(board, board.nodes[0]);
    expect(text).toContain("Module: Notes");
    expect(text).toContain("Camera (box)");
    expect(text).toContain("Camera → (unnamed box)");
    expect(text).toContain('pointing at the box "Camera"');
  });

  it("asks for labels for the shape being named, given its neighbours", () => {
    const text = labelSituation(board, board.nodes[1]);
    expect(text).toContain("naming a box");
    expect(text).toContain("Camera");
  });

  it("a label is short text and nothing else", () => {
    const seen: string[] = [];
    const move = labelMove((text) => seen.push(text));
    expect(move.accepts("Filter")).toBe(true);
    expect(move.accepts("")).toBe(false);
    expect(move.accepts("x".repeat(41))).toBe(false);
    move.run("Filter");
    expect(seen).toEqual(["Filter"]);
  });
});
