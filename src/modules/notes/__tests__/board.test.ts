// src/modules/notes/__tests__/board.test.ts
import { describe, expect, it } from "vitest";
import {
  COLS,
  HISTORY_LIMIT,
  ROWS,
  addNode,
  commit,
  connect,
  deleteNode,
  disconnect,
  duplicateNode,
  edgePoints,
  emptyBoard,
  freeCells,
  moveNode,
  parseBoard,
  redo,
  resizeNode,
  reverseEdge,
  serializeBoard,
  setColor,
  setEdgeLabel,
  setText,
  setTitle,
  startHistory,
  undo,
  type Board,
} from "../board";

/** Two boxes, a → b. */
function pair(): Board {
  const board = addNode(addNode(emptyBoard("T"), "box", 0, 0, "a"), "box", 6, 0, "b");
  return connect(board, "n1", "n2");
}

describe("board edits", () => {
  it("adds shapes with the kind's default size and the first free id", () => {
    const board = addNode(emptyBoard(), "sticky", 2, 3, "hi");
    expect(board.nodes).toEqual([{ id: "n1", kind: "sticky", col: 2, row: 3, w: 2, h: 2, text: "hi" }]);
    expect(addNode(board, "text", 0, 0).nodes[1]).toMatchObject({ id: "n2", w: 4, h: 1, text: "" });
  });

  it("keeps a shape inside the grid when adding and moving", () => {
    const board = addNode(emptyBoard(), "box", 99, 99);
    expect(board.nodes[0]).toMatchObject({ col: COLS - 3, row: ROWS - 2 });
    expect(moveNode(board, "n1", -5, -5).nodes[0]).toMatchObject({ col: 0, row: 0 });
  });

  it("returns the same board when an edit changes nothing", () => {
    const board = pair();
    expect(moveNode(board, "n1", 0, 0)).toBe(board);
    expect(moveNode(board, "missing", 1, 1)).toBe(board);
    expect(setText(board, "n1", "a")).toBe(board);
    expect(connect(board, "n1", "n2")).toBe(board); // already connected
    expect(connect(board, "n1", "n1")).toBe(board);
    expect(connect(board, "n1", "missing")).toBe(board);
    expect(deleteNode(board, "missing")).toBe(board);
    expect(setColor(board, "n1", "toString")).toBe(board);
    expect(setColor(setColor(board, "n1", "red"), "n1", "red").nodes[0].color).toBe("red");
    expect(resizeNode(board, "n1", 0, 0)).toBe(board);
    expect(disconnect(board, "missing")).toBe(board);
    expect(setTitle(board, "T")).toBe(board);
    expect(reverseEdge(board, "missing")).toBe(board);
    expect(setEdgeLabel(board, "e1", "")).toBe(board);
    const labelled = setEdgeLabel(board, "e1", "then");
    expect(setEdgeLabel(labelled, "e1", "then")).toBe(labelled);
    const red = setColor(board, "n1", "red");
    expect(setColor(red, "n1", "red")).toBe(red);
  });

  it("resizes by cells and refuses a size that does not fit", () => {
    const board = addNode(emptyBoard(), "box", 13, 0); // 3 wide, at the right edge
    expect(resizeNode(board, "n1", 1, 0)).toBe(board);
    expect(resizeNode(board, "n1", -1, 1).nodes[0]).toMatchObject({ w: 2, h: 3 });
    expect(resizeNode(resizeNode(board, "n1", -2, 0), "n1", -1, 0).nodes[0].w).toBe(1); // never below one cell
  });

  it("sets text and colour, and ignores a colour that is not in the palette", () => {
    const board = pair();
    expect(setText(board, "n1", "new").nodes[0].text).toBe("new");
    expect(setColor(board, "n1", "red").nodes[0].color).toBe("red");
    expect(setColor(board, "n1", "chartreuse")).toBe(board);
  });

  it("duplicates one cell down and right, without the edges", () => {
    const board = duplicateNode(pair(), "n1");
    expect(board.nodes[2]).toMatchObject({ id: "n3", col: 1, row: 1, text: "a" });
    expect(board.edges).toHaveLength(1);
  });

  it("deleting a shape removes its arrows", () => {
    const board = deleteNode(pair(), "n2");
    expect(board.nodes.map((node) => node.id)).toEqual(["n1"]);
    expect(board.edges).toEqual([]);
  });

  it("reverses, labels and removes an arrow", () => {
    const board = pair();
    expect(reverseEdge(board, "e1").edges[0]).toMatchObject({ from: "n2", to: "n1" });
    expect(setEdgeLabel(board, "e1", "then").edges[0].label).toBe("then");
    expect(setEdgeLabel(setEdgeLabel(board, "e1", "then"), "e1", "").edges[0]).not.toHaveProperty("label");
    expect(disconnect(board, "e1").edges).toEqual([]);
  });

  it("renames the board", () => {
    expect(setTitle(pair(), "Plan").title).toBe("Plan");
  });
});

describe("placement", () => {
  it("offers every cell of an empty board where the shape fits", () => {
    expect(freeCells(emptyBoard(), { w: 3, h: 2 })).toHaveLength((COLS - 2) * (ROWS - 1));
  });

  it("leaves out cells where the shape would overlap another, except the one being moved", () => {
    const board = addNode(emptyBoard(), "box", 0, 0); // covers cols 0-2, rows 0-1
    const cells = freeCells(board, { w: 1, h: 1 });
    expect(cells).not.toContainEqual({ col: 2, row: 1 });
    expect(cells).toContainEqual({ col: 3, row: 0 });
    expect(freeCells(board, { w: 3, h: 2 }, "n1")).toContainEqual({ col: 1, row: 0 });
  });
});

describe("arrows", () => {
  it("run from edge to edge of the two shapes, not centre to centre", () => {
    const { nodes } = pair(); // a: cols 0-3, b: cols 6-9, both rows 0-2
    expect(edgePoints(nodes[0], nodes[1])).toEqual({ x1: 3, y1: 1, x2: 6, y2: 1 });
  });
});

describe("history", () => {
  it("undoes and redoes, and a new edit clears redo", () => {
    const first = emptyBoard();
    const second = addNode(first, "box", 0, 0);
    let history = commit(startHistory(first), second);
    expect(undo(history).present).toBe(first);
    expect(redo(undo(history)).present).toBe(second);
    history = commit(undo(history), addNode(first, "text", 0, 0));
    expect(history.future).toEqual([]);
  });

  it("ignores a commit of the same board, and undo with nothing to undo", () => {
    const history = startHistory(emptyBoard());
    expect(commit(history, history.present)).toBe(history);
    expect(undo(history)).toBe(history);
    expect(redo(history)).toBe(history);
  });

  it("keeps at most the last fifty boards", () => {
    let history = startHistory(emptyBoard());
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) history = commit(history, setTitle(history.present, `t${i}`));
    expect(history.past).toHaveLength(HISTORY_LIMIT);
  });
});

describe("parseBoard", () => {
  const good = () => JSON.parse(serializeBoard(pair()));
  const parse = (change: (data: ReturnType<typeof good>) => void) => {
    const data = good();
    change(data);
    return parseBoard(JSON.stringify(data));
  };

  it("round-trips a board", () => {
    expect(parseBoard(serializeBoard(pair()))).toEqual(pair());
  });

  it("drops fields it does not know", () => {
    const board = parse((data) => (data.nodes[0].extra = 1)) as Board;
    expect(board.nodes[0]).not.toHaveProperty("extra");
  });

  it.each([
    ["text that is not JSON", () => parseBoard("{ nope")],
    ["something that is not an object", () => parseBoard("[]")],
    ["another version", () => parse((d) => (d.version = 2))],
    ["a missing title", () => parse((d) => delete d.title)],
    ["a missing node list", () => parse((d) => delete d.nodes)],
    ["an unknown kind", () => parse((d) => (d.nodes[0].kind = "star"))],
    ["a shape outside the grid", () => parse((d) => (d.nodes[0].col = 14))],
    ["a fractional cell", () => parse((d) => (d.nodes[0].row = 0.5))],
    ["a shape with no size", () => parse((d) => (d.nodes[0].w = 0))],
    ["text that is not a string", () => parse((d) => (d.nodes[0].text = 3))],
    ["an unknown colour", () => parse((d) => (d.nodes[0].color = "chartreuse"))],
    ["an inherited property name as colour", () => parse((d) => (d.nodes[0].color = "constructor"))],
    ["two shapes with one id", () => parse((d) => (d.nodes[1].id = "n1"))],
    ["an arrow to nowhere", () => parse((d) => (d.edges[0].to = "n9"))],
    ["an arrow from a shape to itself", () => parse((d) => (d.edges[0].to = "n1"))],
    ["two arrows with one id", () => parse((d) => d.edges.push({ id: "e1", from: "n2", to: "n1" }))],
  ])("rejects %s", (_name, run) => {
    expect(typeof run()).toBe("string");
  });
});
