# Notes Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Notes module, in place of the Demo tile, where every note is a board of shapes and arrows that can be edited hands-free and built, corrected or tidied by the coding agent.

**Architecture:** A board is one JSON file on a fixed 16 × 9 grid. Pure functions in `board.ts` edit it; `contexts.ts` decides which actions are on offer; shapes are ordinary focus targets laid over an SVG of arrows. The agent edits the same file through a third `AgentController`; BrainOS re-reads and validates the file when the agent's turn ends and rolls back if it is invalid.

**Tech Stack:** React 19, TypeScript, Zustand, Tailwind 4, Vitest, Tauri 2 / Rust. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-04-notes-board-design.md`

## Global Constraints

- No new npm or cargo dependencies.
- Grid is fixed at 16 columns by 9 rows; positions are cells, never pixels.
- Node kinds are exactly `box`, `ellipse`, `text`, `sticky`. Colours are names from a fixed palette.
- Notes live in `~/BrainOS/notes/<name>.board.json`. Native file commands accept a bare file name ending in `.board.json` and nothing else.
- Everything the agent writes goes through `parseBoard` before it reaches the view.
- Undo is a stack of previous boards, capped at 50, covering manual and agent edits.
- Out of scope: ink, on-screen keyboard, images, export, search, folders, pan, zoom.
- Commits: one short imperative sentence, in the style of `git log`. Never mention an assistant or add co-author lines, in commits, code or docs.
- Match the surrounding code: doc comments in plain sentences on exported things, no extra abstractions.
- Unit tests are Vitest in a `node` environment (`src/**/*.test.ts`); they must not import React components or `core/runtime`.

## Where the plan departs from the spec

Small, deliberate, and found while reading the code:

- **`notes_dir` command and `listNotes`/`notesDir` bridge methods** are added. The agent needs the folder's absolute path, and the browser preview has no `list_dir` to reuse.
- **No change to `capabilities/default.json`.** The app's own commands are not gated by it (the existing ones are not listed there).
- **Text entry uses the prompt field at the bottom**, in a "typing" mode, rather than a field inside the shape. It reuses `TextTarget`, which already takes text from every input source.
- **Rename changes the board's title, not the file name.** No rename command is needed.
- **`notesUi.ts`** is added to the module: the UI store and the operations, kept out of the components as `code/codeUi.ts` does.

## File Structure

| File | Responsibility |
|---|---|
| `src/modules/notes/board.ts` (new) | Board types, grid constants, `parseBoard`, pure edits, history, arrow geometry |
| `src/core/notes/NotesStore.ts` (new) | List, load, create, debounced save, duplicate, delete |
| `src/core/system/types.ts`, `index.ts` (modify) | Five notes methods on `SystemBridge`, native and browser |
| `src-tauri/src/system.rs`, `lib.rs` (modify) | `notes_dir`, `notes_read`, `notes_write`, `notes_delete` |
| `src/modules/notes/contexts.ts` (new) | Ids, modes, and which actions each state offers |
| `src/modules/notes/notesUi.ts` (new) | UI store and the operations behind every action |
| `src/modules/notes/NotesApp.tsx`, `NoteList.tsx`, `BoardView.tsx`, `index.tsx` (new) | The screens and the module definition |
| `src/modules/notes/situation.ts` (new) | Text for the suggestion model and for agent tasks |
| `src/modules/notes/islandView.ts` (new) | Agent status in plain words |
| `src/core/agent/MockCodingAgent.ts` (modify) | A scripted notes task |
| `src/core/runtime.ts`, `src/stores/agentStore.ts` (modify) | `notesStore`, `notesAgentController`, `useNotesAgentStore` |
| `src/modules/index.ts`, `src/modules/demo/` (modify, delete) | Notes registered, Demo tile removed |

---

# Phase 1: the board, without the agent

### Task 1: Board model

**Files:**
- Create: `src/modules/notes/board.ts`
- Test: `src/modules/notes/__tests__/board.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `COLS`, `ROWS`, `KINDS`, `NodeKind`, `PALETTE`, `DEFAULT_SIZE`, `HISTORY_LIMIT`, `Board`, `BoardNode`, `BoardEdge`, `emptyBoard(title?)`, `parseBoard(text): Board | string`, `serializeBoard(board): string`, `addNode(board, kind, col, row, text?)`, `moveNode(board, id, col, row)`, `resizeNode(board, id, dw, dh)`, `setText(board, id, text)`, `setColor(board, id, color)`, `duplicateNode(board, id)`, `deleteNode(board, id)`, `connect(board, from, to)`, `disconnect(board, edgeId)`, `reverseEdge(board, edgeId)`, `setEdgeLabel(board, edgeId, label)`, `setTitle(board, title)`, `freeCells(board, size, ignoreId?)`, `edgePoints(from, to)`, `History`, `startHistory(board)`, `commit(history, board)`, `undo(history)`, `redo(history)`. Every edit returns **the same board object** when it changes nothing; `commit` relies on that.

- [ ] **Step 1: Write the failing tests**

```ts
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
    ["two shapes with one id", () => parse((d) => (d.nodes[1].id = "n1"))],
    ["an arrow to nowhere", () => parse((d) => (d.edges[0].to = "n9"))],
    ["an arrow from a shape to itself", () => parse((d) => (d.edges[0].to = "n1"))],
    ["two arrows with one id", () => parse((d) => d.edges.push({ id: "e1", from: "n2", to: "n1" }))],
  ])("rejects %s", (_name, run) => {
    expect(typeof run()).toBe("string");
  });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run src/modules/notes`
Expected: FAIL, cannot resolve `../board`.

- [ ] **Step 3: Write `board.ts`**

```ts
// src/modules/notes/board.ts
/**
 * A note: shapes and arrows on a fixed grid.
 *
 * Positions are grid cells, not pixels. That is what lets a shape be placed
 * by looking at a cell, and what keeps a file the agent wrote predictable.
 * Everything here is pure; an edit that changes nothing returns the board it
 * was given, so callers can tell by identity.
 */

export const COLS = 16;
export const ROWS = 9;

export const KINDS = ["box", "ellipse", "text", "sticky"] as const;
export type NodeKind = (typeof KINDS)[number];

/** Colour names a shape may carry, and what they look like. */
export const PALETTE: Record<string, string> = {
  slate: "#8b93a7",
  red: "#ff6b6b",
  amber: "#ffc46b",
  green: "#6bd49a",
  blue: "#6ba8ff",
  violet: "#b48bff",
};

/** Size of a newly placed shape, in cells. */
export const DEFAULT_SIZE: Record<NodeKind, { w: number; h: number }> = {
  box: { w: 3, h: 2 },
  ellipse: { w: 3, h: 2 },
  text: { w: 4, h: 1 },
  sticky: { w: 2, h: 2 },
};

export const HISTORY_LIMIT = 50;

export interface BoardNode {
  id: string;
  kind: NodeKind;
  /** Top-left cell. */
  col: number;
  row: number;
  /** Size in cells. */
  w: number;
  h: number;
  text: string;
  /** A name from `PALETTE`. */
  color?: string;
}

export interface BoardEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface Board {
  version: 1;
  title: string;
  nodes: BoardNode[];
  edges: BoardEdge[];
}

type Box = Pick<BoardNode, "col" | "row" | "w" | "h">;
type Size = Pick<BoardNode, "w" | "h">;

export function emptyBoard(title = "Untitled note"): Board {
  return { version: 1, title, nodes: [], edges: [] };
}

export function serializeBoard(board: Board): string {
  return `${JSON.stringify(board, null, 2)}\n`;
}

function fits({ col, row, w, h }: Box): boolean {
  return [col, row, w, h].every(Number.isInteger) && w >= 1 && h >= 1 && col >= 0 && row >= 0 && col + w <= COLS && row + h <= ROWS;
}

/**
 * Reads a board file. Returns the board, or why it is not one. This is the
 * only way a file becomes a board, whoever wrote it.
 */
export function parseBoard(text: string): Board | string {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return "The note is not valid JSON";
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "The note is not a board";
  const data = raw as Record<string, unknown>;
  if (data.version !== 1) return "The note is from a version this app does not know";
  if (typeof data.title !== "string") return "The note has no title";
  if (!Array.isArray(data.nodes) || !Array.isArray(data.edges)) return "The note has no list of shapes or arrows";

  const ids = new Set<string>();
  const nodes: BoardNode[] = [];
  for (const item of data.nodes as Partial<BoardNode>[]) {
    if (!item || typeof item.id !== "string" || !item.id) return "A shape has no id";
    const { id, kind, col, row, w, h, text: label, color } = item;
    if (ids.has(id)) return `Two shapes share the id "${id}"`;
    if (!KINDS.includes(kind as NodeKind)) return `Shape "${id}" has an unknown kind`;
    if (typeof label !== "string") return `Shape "${id}" has no text`;
    if (!fits({ col, row, w, h } as Box)) return `Shape "${id}" is outside the grid`;
    if (color !== undefined && !(typeof color === "string" && color in PALETTE)) return `Shape "${id}" has an unknown colour`;
    ids.add(id);
    nodes.push({ id, kind: kind as NodeKind, col: col!, row: row!, w: w!, h: h!, text: label, ...(color ? { color } : {}) });
  }

  const edgeIds = new Set<string>();
  const edges: BoardEdge[] = [];
  for (const item of data.edges as Partial<BoardEdge>[]) {
    if (!item || typeof item.id !== "string" || !item.id) return "An arrow has no id";
    const { id, from, to, label } = item;
    if (edgeIds.has(id)) return `Two arrows share the id "${id}"`;
    if (typeof from !== "string" || typeof to !== "string" || !ids.has(from) || !ids.has(to)) return `Arrow "${id}" points at a shape that is not there`;
    if (from === to) return `Arrow "${id}" points at its own shape`;
    if (label !== undefined && typeof label !== "string") return `Arrow "${id}" has a label that is not text`;
    edgeIds.add(id);
    edges.push({ id, from, to, ...(label ? { label } : {}) });
  }

  return { version: 1, title: data.title, nodes, edges };
}

// ---- edits ------------------------------------------------------------------

const clamp = (value: number, max: number) => Math.max(0, Math.min(Math.round(value), max));

function nextId(taken: { id: string }[], prefix: string): string {
  const ids = new Set(taken.map((item) => item.id));
  let index = 1;
  while (ids.has(`${prefix}${index}`)) index++;
  return `${prefix}${index}`;
}

/** Changes one shape; the same board comes back if it is missing or unchanged. */
function patchNode(board: Board, id: string, change: (node: BoardNode) => BoardNode): Board {
  const node = board.nodes.find((item) => item.id === id);
  if (!node) return board;
  const next = change(node);
  if (next === node) return board;
  return { ...board, nodes: board.nodes.map((item) => (item === node ? next : item)) };
}

function patchEdge(board: Board, id: string, change: (edge: BoardEdge) => BoardEdge): Board {
  const edge = board.edges.find((item) => item.id === id);
  if (!edge) return board;
  return { ...board, edges: board.edges.map((item) => (item === edge ? change(edge) : item)) };
}

/** Adds a shape of the kind's default size, as near to the cell as the grid allows. */
export function addNode(board: Board, kind: NodeKind, col: number, row: number, text = ""): Board {
  const { w, h } = DEFAULT_SIZE[kind];
  const node: BoardNode = { id: nextId(board.nodes, "n"), kind, col: clamp(col, COLS - w), row: clamp(row, ROWS - h), w, h, text };
  return { ...board, nodes: [...board.nodes, node] };
}

export function moveNode(board: Board, id: string, col: number, row: number): Board {
  return patchNode(board, id, (node) => {
    const next = { col: clamp(col, COLS - node.w), row: clamp(row, ROWS - node.h) };
    return next.col === node.col && next.row === node.row ? node : { ...node, ...next };
  });
}

/** Grows or shrinks by whole cells; a size that does not fit the grid is refused. */
export function resizeNode(board: Board, id: string, dw: number, dh: number): Board {
  return patchNode(board, id, (node) => {
    const next = { ...node, w: Math.max(1, node.w + dw), h: Math.max(1, node.h + dh) };
    return !fits(next) || (next.w === node.w && next.h === node.h) ? node : next;
  });
}

export function setText(board: Board, id: string, text: string): Board {
  return patchNode(board, id, (node) => (node.text === text ? node : { ...node, text }));
}

export function setColor(board: Board, id: string, color: string): Board {
  if (!(color in PALETTE)) return board;
  return patchNode(board, id, (node) => (node.color === color ? node : { ...node, color }));
}

/** A copy one cell down and to the right. Arrows are not copied. */
export function duplicateNode(board: Board, id: string): Board {
  const node = board.nodes.find((item) => item.id === id);
  if (!node) return board;
  const copy = { ...node, id: nextId(board.nodes, "n"), col: clamp(node.col + 1, COLS - node.w), row: clamp(node.row + 1, ROWS - node.h) };
  return { ...board, nodes: [...board.nodes, copy] };
}

/** Removes a shape and every arrow that touched it. */
export function deleteNode(board: Board, id: string): Board {
  if (!board.nodes.some((node) => node.id === id)) return board;
  return {
    ...board,
    nodes: board.nodes.filter((node) => node.id !== id),
    edges: board.edges.filter((edge) => edge.from !== id && edge.to !== id),
  };
}

export function connect(board: Board, from: string, to: string): Board {
  const known = (id: string) => board.nodes.some((node) => node.id === id);
  if (from === to || !known(from) || !known(to)) return board;
  if (board.edges.some((edge) => edge.from === from && edge.to === to)) return board;
  return { ...board, edges: [...board.edges, { id: nextId(board.edges, "e"), from, to }] };
}

export function disconnect(board: Board, edgeId: string): Board {
  if (!board.edges.some((edge) => edge.id === edgeId)) return board;
  return { ...board, edges: board.edges.filter((edge) => edge.id !== edgeId) };
}

export function reverseEdge(board: Board, edgeId: string): Board {
  return patchEdge(board, edgeId, (edge) => ({ ...edge, from: edge.to, to: edge.from }));
}

/** An empty label removes it. */
export function setEdgeLabel(board: Board, edgeId: string, label: string): Board {
  return patchEdge(board, edgeId, (edge) => {
    const next = { ...edge };
    delete next.label;
    return label ? { ...next, label } : next;
  });
}

export function setTitle(board: Board, title: string): Board {
  return title === board.title ? board : { ...board, title };
}

// ---- geometry ---------------------------------------------------------------

const overlaps = (a: Box, b: Box) => a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

/**
 * Top-left cells where a shape of this size fits the grid without covering
 * another shape. `ignoreId` is the shape being moved.
 */
export function freeCells(board: Board, size: Size, ignoreId?: string): { col: number; row: number }[] {
  const others = board.nodes.filter((node) => node.id !== ignoreId);
  const cells: { col: number; row: number }[] = [];
  for (let row = 0; row + size.h <= ROWS; row++) {
    for (let col = 0; col + size.w <= COLS; col++) {
      if (!others.some((node) => overlaps({ col, row, ...size }, node))) cells.push({ col, row });
    }
  }
  return cells;
}

/** Where the line between two centres leaves a shape's rectangle, in cells. */
function border(node: Box, towardX: number, towardY: number): { x: number; y: number } {
  const x = node.col + node.w / 2;
  const y = node.row + node.h / 2;
  const dx = towardX - x;
  const dy = towardY - y;
  if (!dx && !dy) return { x, y };
  const scale = Math.min(dx ? node.w / 2 / Math.abs(dx) : Infinity, dy ? node.h / 2 / Math.abs(dy) : Infinity);
  return { x: x + dx * scale, y: y + dy * scale };
}

/** The ends of an arrow, on the borders of its two shapes. */
export function edgePoints(from: Box, to: Box): { x1: number; y1: number; x2: number; y2: number } {
  const start = border(from, to.col + to.w / 2, to.row + to.h / 2);
  const end = border(to, from.col + from.w / 2, from.row + from.h / 2);
  return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
}

// ---- history ----------------------------------------------------------------

export interface History {
  past: Board[];
  present: Board;
  future: Board[];
}

export function startHistory(board: Board): History {
  return { past: [], present: board, future: [] };
}

/** Makes `board` the present, as one undo step. The same board is not a step. */
export function commit(history: History, board: Board): History {
  if (board === history.present) return history;
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: board, future: [] };
}

export function undo(history: History): History {
  const previous = history.past[history.past.length - 1];
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo(history: History): History {
  const [next, ...future] = history.future;
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future };
}
```

- [ ] **Step 4: Run the tests and the type check**

Run: `npx vitest run src/modules/notes && npm run typecheck`
Expected: all board tests PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/modules/notes
git commit -m "Notes: the board model, its edits and undo history"
```

---

### Task 2: Storing notes

**Files:**
- Modify: `src-tauri/src/system.rs` (after `list_dir`, before `apply_fullscreen`)
- Modify: `src-tauri/src/lib.rs:77` (the `generate_handler!` list)
- Modify: `src/core/system/types.ts` (`SystemBridge`, after `listDirectory`)
- Modify: `src/core/system/index.ts` (`tauriSystem`, `webSystem`)
- Create: `src/core/notes/NotesStore.ts`
- Modify: `src/core/runtime.ts` (after `sceneController`)
- Test: `src/core/notes/__tests__/NotesStore.test.ts`

**Interfaces:**
- Consumes: `Board`, `emptyBoard`, `parseBoard`, `serializeBoard` from `src/modules/notes/board.ts`.
- Produces:
  - `SystemBridge.notesDir(): Promise<string>`, `listNotes(): Promise<string[]>`, `readNote(name): Promise<string | null>`, `writeNote(name, content): Promise<boolean>`, `deleteNote(name): Promise<boolean>`
  - `NOTE_SUFFIX = ".board.json"` exported from `src/core/system/index.ts`
  - `NoteSummary { name: string; title: string; nodes: number; error?: string }`
  - `class NotesStore` with `list(): Promise<NoteSummary[]>`, `load(name): Promise<Board | string>`, `create(title?): Promise<string | null>`, `save(name, board): void`, `flush(): Promise<boolean>`, `duplicate(name): Promise<string | null>`, `remove(name): Promise<boolean>`
  - `notesStore` singleton exported from `src/core/runtime.ts`

- [ ] **Step 1: Write the failing store test**

```ts
// src/core/notes/__tests__/NotesStore.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addNode, emptyBoard, serializeBoard } from "../../../modules/notes/board";
import { NotesStore, type NotesBridge } from "../NotesStore";

function fakeBridge(files: Record<string, string> = {}) {
  const bridge = {
    files,
    failWrites: false,
    listNotes: async () => Object.keys(files).sort(),
    readNote: async (name: string) => files[name] ?? null,
    writeNote: async (name: string, content: string) => {
      if (bridge.failWrites) return false;
      files[name] = content;
      return true;
    },
    deleteNote: async (name: string) => delete files[name],
  };
  return bridge satisfies NotesBridge & Record<string, unknown>;
}

describe("NotesStore", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("creates notes under the first free name", async () => {
    const bridge = fakeBridge({ "note-1.board.json": serializeBoard(emptyBoard("A")) });
    const store = new NotesStore(bridge);
    expect(await store.create("B")).toBe("note-2.board.json");
    expect(await store.load("note-2.board.json")).toMatchObject({ title: "B", nodes: [] });
  });

  it("lists titles and shape counts, and marks a file it cannot read", async () => {
    const bridge = fakeBridge({
      "a.board.json": serializeBoard(addNode(emptyBoard("Plan"), "box", 0, 0)),
      "b.board.json": "{ broken",
    });
    expect(await new NotesStore(bridge).list()).toEqual([
      { name: "a.board.json", title: "Plan", nodes: 1 },
      { name: "b.board.json", title: "b", nodes: 0, error: "The note is not valid JSON" },
    ]);
  });

  it("says why a note cannot be loaded", async () => {
    const store = new NotesStore(fakeBridge({ "b.board.json": "{ broken" }));
    expect(await store.load("b.board.json")).toBe("The note is not valid JSON");
    expect(await store.load("gone.board.json")).toBe("The note is no longer there");
  });

  it("saves once after edits stop, with the latest board", async () => {
    const bridge = fakeBridge();
    const write = vi.spyOn(bridge, "writeNote");
    const store = new NotesStore(bridge);
    store.save("a.board.json", emptyBoard("one"));
    store.save("a.board.json", emptyBoard("two"));
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(bridge.files["a.board.json"]).title).toBe("two");
  });

  it("flush writes at once, and does nothing when there is nothing to write", async () => {
    const bridge = fakeBridge();
    const store = new NotesStore(bridge);
    expect(await store.flush()).toBe(true);
    store.save("a.board.json", emptyBoard("now"));
    expect(await store.flush()).toBe(true);
    expect(bridge.files["a.board.json"]).toContain("now");
  });

  it("reports a failed save and writes it again on the next flush", async () => {
    const bridge = fakeBridge();
    const report = vi.fn();
    const store = new NotesStore(bridge, report);
    bridge.failWrites = true;
    store.save("a.board.json", emptyBoard("kept"));
    expect(await store.flush()).toBe(false);
    expect(report).toHaveBeenCalledWith("The note could not be saved", "a.board.json");
    bridge.failWrites = false;
    expect(await store.flush()).toBe(true);
    expect(bridge.files["a.board.json"]).toContain("kept");
  });

  it("duplicates a note under a new name and title", async () => {
    const bridge = fakeBridge({ "note-1.board.json": serializeBoard(emptyBoard("Plan")) });
    const store = new NotesStore(bridge);
    expect(await store.duplicate("note-1.board.json")).toBe("note-2.board.json");
    expect(JSON.parse(bridge.files["note-2.board.json"]).title).toBe("Plan copy");
  });

  it("removing a note drops a save that was waiting for it", async () => {
    const bridge = fakeBridge({ "a.board.json": serializeBoard(emptyBoard()) });
    const store = new NotesStore(bridge);
    store.save("a.board.json", emptyBoard("late"));
    await store.remove("a.board.json");
    await vi.advanceTimersByTimeAsync(400);
    expect(bridge.files).toEqual({});
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/core/notes`
Expected: FAIL, cannot resolve `../NotesStore`.

- [ ] **Step 3: Add the bridge methods to the type**

In `src/core/system/types.ts`, inside `SystemBridge`, directly after the `listDirectory(path?: string): Promise<DirectoryListing>;` line:

```ts
  // ---- notes; addressed by file name, confined to the notes folder ----
  /** Absolute path of the notes folder, or "" where there is no disk (a browser). */
  notesDir(): Promise<string>;
  /** File names of the notes, e.g. `note-1.board.json`. */
  listNotes(): Promise<string[]>;
  /** The file's text, or null when it is not there or cannot be read. */
  readNote(name: string): Promise<string | null>;
  /** Resolves to whether it was written. */
  writeNote(name: string, content: string): Promise<boolean>;
  deleteNote(name: string): Promise<boolean>;
```

- [ ] **Step 4: Implement them in `src/core/system/index.ts`**

Above `const GAZE_OFF`:

```ts
/** What every note file is called: `<name>.board.json`. */
export const NOTE_SUFFIX = ".board.json";
/** Browser preview: notes live in localStorage under this prefix. */
const WEB_NOTE_PREFIX = "brainos.note.";
```

In `tauriSystem`, after its `listDirectory` method:

```ts
  notesDir: () => native<string>("notes_dir", undefined, ""),
  listNotes: async () => {
    const dir = await native<string>("notes_dir", undefined, "");
    if (!dir) return [];
    const listing = await native<DirectoryListing | null>("list_dir", { path: dir }, null);
    return (listing?.entries ?? []).filter((entry) => !entry.isDir && entry.name.endsWith(NOTE_SUFFIX)).map((entry) => entry.name);
  },
  readNote: (name) => native<string | null>("notes_read", { name }, null),
  writeNote: (name, content) => succeeded("notes_write", { name, content }),
  deleteNote: (name) => succeeded("notes_delete", { name }),
```

In `webSystem`, after its `listDirectory` line:

```ts
  notesDir: async () => "",
  listNotes: async () =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith(WEB_NOTE_PREFIX))
      .map((key) => key.slice(WEB_NOTE_PREFIX.length))
      .sort(),
  readNote: async (name) => localStorage.getItem(WEB_NOTE_PREFIX + name),
  writeNote: async (name, content) => {
    try {
      localStorage.setItem(WEB_NOTE_PREFIX + name, content);
      return true;
    } catch {
      return false; // storage is full or switched off
    }
  },
  deleteNote: async (name) => {
    localStorage.removeItem(WEB_NOTE_PREFIX + name);
    return true;
  },
```

If `DirectoryListing` is not already imported as a type in `index.ts`, add it to the existing `import type { … } from "./types"`.

- [ ] **Step 5: Write `NotesStore.ts`**

```ts
// src/core/notes/NotesStore.ts
import { emptyBoard, parseBoard, serializeBoard, type Board } from "../../modules/notes/board";
import type { SystemBridge } from "../system/types";

export type NotesBridge = Pick<SystemBridge, "listNotes" | "readNote" | "writeNote" | "deleteNote">;

const SUFFIX = ".board.json";

/** A note as the list shows it. `error` is why it cannot be opened. */
export interface NoteSummary {
  name: string;
  title: string;
  nodes: number;
  error?: string;
}

/**
 * The notes on disk (or in the browser's storage). Edits are saved a moment
 * after they stop, so a run of changes is one write.
 */
export class NotesStore {
  private pending: { name: string; board: Board } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private bridge: NotesBridge,
    private report: (title: string, detail?: string) => void = () => undefined,
    private delayMs = 400,
  ) {}

  async list(): Promise<NoteSummary[]> {
    const names = await this.bridge.listNotes();
    return Promise.all(
      names.map(async (name) => {
        const board = await this.load(name);
        return typeof board === "string"
          ? { name, title: name.slice(0, -SUFFIX.length), nodes: 0, error: board }
          : { name, title: board.title, nodes: board.nodes.length };
      }),
    );
  }

  /** The board, or why it cannot be opened. */
  async load(name: string): Promise<Board | string> {
    const text = await this.bridge.readNote(name);
    return text === null ? "The note is no longer there" : parseBoard(text);
  }

  /** Writes a new note and returns its file name, or null if it could not be written. */
  async create(title?: string, from: Board = emptyBoard(title)): Promise<string | null> {
    const names = await this.bridge.listNotes();
    let index = 1;
    while (names.includes(`note-${index}${SUFFIX}`)) index++;
    const name = `note-${index}${SUFFIX}`;
    return (await this.bridge.writeNote(name, serializeBoard(from))) ? name : null;
  }

  async duplicate(name: string): Promise<string | null> {
    const board = await this.load(name);
    return typeof board === "string" ? null : this.create(undefined, { ...board, title: `${board.title} copy` });
  }

  /** Saves soon. A later call for the same moment replaces this one. */
  save(name: string, board: Board): void {
    this.pending = { name, board };
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** Writes whatever is waiting, now. A failed write stays waiting. */
  async flush(): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const { pending } = this;
    if (!pending) return true;
    const written = await this.bridge.writeNote(pending.name, serializeBoard(pending.board));
    if (!written) this.report("The note could not be saved", pending.name);
    else if (this.pending === pending) this.pending = null;
    return written;
  }

  async remove(name: string): Promise<boolean> {
    if (this.pending?.name === name) this.pending = null;
    return this.bridge.deleteNote(name);
  }
}
```

- [ ] **Step 6: Run the store tests**

Run: `npx vitest run src/core/notes`
Expected: 8 tests PASS.

- [ ] **Step 7: Create the singleton**

In `src/core/runtime.ts`, add the import next to the other `./` imports:

```ts
import { NotesStore } from "./notes/NotesStore";
```

and, directly after the `sceneController` definition:

```ts
/** The notes on disk; the Notes module's only way to them. */
export const notesStore = new NotesStore(system, reportProblem);
```

- [ ] **Step 8: Write the failing Rust test**

At the very end of `src-tauri/src/system.rs`:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_note_is_named_by_file_name_only() {
        assert!(note_name_ok("note-1.board.json"));
        assert!(note_name_ok("My plan.board.json"));
        for bad in [
            "",
            ".board.json",
            "note.json",
            "../note.board.json",
            "a/b.board.json",
            "a\\b.board.json",
            "C:evil.board.json",
            ".hidden.board.json",
            "a..b.board.json",
        ] {
            assert!(!note_name_ok(bad), "{bad} should be refused");
        }
    }
}
```

Run: `cd src-tauri && cargo test note_ ; cd ..`
Expected: FAIL to compile, `note_name_ok` not found.

- [ ] **Step 9: Add the Rust commands**

In `src-tauri/src/system.rs`, between `list_dir` and `apply_fullscreen`:

```rust
const NOTE_SUFFIX: &str = ".board.json";

/// A note is addressed by its file name alone, so a name can never reach
/// outside the notes folder.
fn note_name_ok(name: &str) -> bool {
    name.len() > NOTE_SUFFIX.len()
        && name.ends_with(NOTE_SUFFIX)
        && !name.starts_with('.')
        && !name.contains("..")
        && !name.contains(['/', '\\', ':'])
}

/// `~/BrainOS/notes`, created on first use.
fn notes_folder(app: &AppHandle) -> Result<PathBuf, String> {
    let home = app
        .path()
        .home_dir()
        .map_err(|e| format!("No home directory: {e}"))?;
    let dir = home.join("BrainOS").join("notes");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    Ok(dir)
}

fn note_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if !note_name_ok(name) {
        return Err(format!("\"{name}\" is not a note"));
    }
    Ok(notes_folder(app)?.join(name))
}

#[tauri::command]
pub fn notes_dir(app: AppHandle) -> Result<String, String> {
    notes_folder(&app).map(|dir| display_path(&dir))
}

/// The note's text, or `None` when there is no such note.
#[tauri::command]
pub fn notes_read(app: AppHandle, name: String) -> Result<Option<String>, String> {
    let path = note_path(&app, &name)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Cannot read {name}: {e}")),
    }
}

/// Writes beside the note and renames over it, so a reader (the agent, or
/// BrainOS after a crash) never sees half a file.
#[tauri::command]
pub fn notes_write(app: AppHandle, name: String, content: String) -> Result<(), String> {
    let path = note_path(&app, &name)?;
    let partial = path.with_extension("json.part");
    std::fs::write(&partial, content).map_err(|e| format!("Cannot write {name}: {e}"))?;
    std::fs::rename(&partial, &path).map_err(|e| format!("Cannot write {name}: {e}"))
}

#[tauri::command]
pub fn notes_delete(app: AppHandle, name: String) -> Result<(), String> {
    std::fs::remove_file(note_path(&app, &name)?).map_err(|e| format!("Cannot delete {name}: {e}"))
}
```

In `src-tauri/src/lib.rs`, add four lines after `system::list_dir,`:

```rust
            system::notes_dir,
            system::notes_read,
            system::notes_write,
            system::notes_delete,
```

- [ ] **Step 10: Run every check**

Run: `cd src-tauri && cargo test note_ && cargo check ; cd .. && npm run typecheck && npm test`
Expected: the Rust test passes, `cargo check` is clean, TypeScript is clean, all Vitest suites pass.

- [ ] **Step 11: Commit**

```bash
git add src-tauri/src/system.rs src-tauri/src/lib.rs src/core/system src/core/notes src/core/runtime.ts
git commit -m "Notes: keep boards in ~/BrainOS/notes, or in the browser's storage"
```

---

### Task 3: Which actions are on offer

**Files:**
- Create: `src/modules/notes/contexts.ts`
- Test: `src/modules/notes/__tests__/contexts.test.ts`

**Interfaces:**
- Consumes: `Board`, `BoardNode`, `BoardEdge`, `NodeKind`, `PALETTE`, `resizeNode` from `./board`; `NoteSummary` from `src/core/notes/NotesStore.ts`; `ActionContext`, `ContextAction` from `src/core/context/types.ts`.
- Produces:
  - ids: `NODE_PREFIX = "notes.node."`, `EDGE_PREFIX = "notes.edge."`, `CELL_PREFIX = "notes.cell."`, `NOTE_PREFIX = "notes.note."`, `PROMPT_ID = "notes.prompt"`
  - `TextRef = { kind: "node"; id: string } | { kind: "edge"; id: string } | { kind: "title" }`
  - `BoardMode = { kind: "idle" } | { kind: "placing"; node: NodeKind } | { kind: "moving"; id: string } | { kind: "connecting"; from: string } | { kind: "typing"; target: TextRef }`
  - `NodeMenu = "more" | "resize" | "colour"`
  - `BoardOps`, `ListOps`, `BoardViewState { board; mode; menu; undoable; redoable }`
  - `boardContext(view, ops): ActionContext`, `nodeContext(node, view, ops): ActionContext`, `edgeContext(edge, board, ops): ActionContext`, `listContext(ops): ActionContext`, `noteContext(note, ops): ActionContext`

- [ ] **Step 1: Write the failing tests**

```ts
// src/modules/notes/__tests__/contexts.test.ts
import { describe, expect, it, vi } from "vitest";
import { addNode, connect, emptyBoard, type Board } from "../board";
import {
  boardContext,
  edgeContext,
  listContext,
  nodeContext,
  noteContext,
  type BoardMode,
  type BoardOps,
  type BoardViewState,
  type ListOps,
  type NodeMenu,
} from "../contexts";

/** An object whose every method is a spy, whatever is asked of it. */
function spies<T extends object>(): T & Record<string, ReturnType<typeof vi.fn>> {
  const made: Record<string, ReturnType<typeof vi.fn>> = {};
  return new Proxy(made, { get: (target, name: string) => (target[name] ??= vi.fn()) }) as never;
}

const two = (): Board => connect(addNode(addNode(emptyBoard("Plan"), "box", 0, 0, "a"), "box", 6, 0, "b"), "n1", "n2");

function view(extra: Partial<BoardViewState> = {}): BoardViewState {
  return { board: two(), mode: { kind: "idle" }, menu: null, undoable: 0, redoable: 0, ...extra };
}

const labels = (context: { actions: { label: string }[] }) => context.actions.map((action) => action.label);
const pick = (context: { actions: { label: string; execute: () => unknown }[] }, label: string) =>
  context.actions.find((action) => action.label === label)!.execute();

describe("board with nothing selected", () => {
  it("leads with adding shapes", () => {
    const context = boardContext(view(), spies<BoardOps>());
    expect(context.id).toBe("notes.board");
    expect(context.label).toBe("Plan");
    expect(labels(context)).toEqual(["Add box", "Add text", "Add sticky", "Add ellipse", "Undo", "Redo", "Rename", "Back to notes"]);
  });

  it("offers undo and redo only when there is something to take back or bring back", () => {
    const disabled = (v: BoardViewState, label: string) => boardContext(v, spies<BoardOps>()).actions.find((a) => a.label === label)?.disabled;
    expect(disabled(view(), "Undo")).toBe(true);
    expect(disabled(view({ undoable: 1 }), "Undo")).toBe(false);
    expect(disabled(view({ redoable: 1 }), "Redo")).toBe(false);
  });

  it("starts placing the chosen kind, and renames through the text field", () => {
    const ops = spies<BoardOps>();
    const context = boardContext(view(), ops);
    pick(context, "Add sticky");
    expect(ops.place).toHaveBeenCalledWith("sticky");
    pick(context, "Rename");
    expect(ops.editText).toHaveBeenCalledWith({ kind: "title" });
  });
});

describe("while something is in progress", () => {
  const modes: [BoardMode, string, string[]][] = [
    [{ kind: "placing", node: "sticky" }, "notes.board.placing", ["Cancel"]],
    [{ kind: "moving", id: "n1" }, "notes.board.moving", ["Cancel"]],
    [{ kind: "connecting", from: "n1" }, "notes.board.connecting", ["Cancel"]],
    [{ kind: "typing", target: { kind: "node", id: "n1" } }, "notes.board.typing", ["Done", "Cancel"]],
  ];

  it.each(modes)("%o offers only the way out", (mode, id, expected) => {
    const ops = spies<BoardOps>();
    const context = boardContext(view({ mode }), ops);
    expect(context.id).toBe(id);
    expect(labels(context)).toEqual(expected);
    pick(context, "Cancel");
    expect(ops.cancel).toHaveBeenCalled();
  });
});

describe("a selected shape", () => {
  const context = (menu: NodeMenu | null, ops = spies<BoardOps>(), board = two()) => nodeContext(board.nodes[0], view({ board, menu }), ops);

  it("offers the four things done most", () => {
    const ops = spies<BoardOps>();
    const selected = context(null, ops);
    expect(selected.id).toBe("notes.node.selected");
    expect(labels(selected)).toEqual(["Move", "Connect", "Edit text", "More"]);
    pick(selected, "Move");
    expect(ops.move).toHaveBeenCalledWith("n1");
    pick(selected, "Edit text");
    expect(ops.editText).toHaveBeenCalledWith({ kind: "node", id: "n1" });
    pick(selected, "More");
    expect(ops.openMenu).toHaveBeenCalledWith("more");
  });

  it("cannot connect when it is the only shape", () => {
    const alone = addNode(emptyBoard(), "box", 0, 0);
    expect(context(null, spies<BoardOps>(), alone).actions.find((a) => a.label === "Connect")?.disabled).toBe(true);
  });

  it("More holds the rest, and Delete asks first", () => {
    const more = context("more");
    expect(labels(more)).toEqual(["Resize", "Colour", "Duplicate", "Delete"]);
    expect(more.actions.find((a) => a.label === "Delete")?.danger).toBe(true);
  });

  it("Resize changes one cell at a time and disables what does not fit", () => {
    const ops = spies<BoardOps>();
    const edge = addNode(emptyBoard(), "box", 13, 7); // against the right and bottom edges
    const resize = context("resize", ops, edge);
    expect(labels(resize)).toEqual(["Wider", "Narrower", "Taller", "Shorter"]);
    expect(resize.actions.map((a) => Boolean(a.disabled))).toEqual([true, false, true, false]);
    pick(resize, "Narrower");
    expect(ops.resize).toHaveBeenCalledWith("n1", -1, 0);
  });

  it("Colour offers the palette by name", () => {
    const ops = spies<BoardOps>();
    const colour = context("colour", ops);
    expect(labels(colour)).toEqual(["Slate", "Red", "Amber", "Green", "Blue", "Violet"]);
    pick(colour, "Red");
    expect(ops.colour).toHaveBeenCalledWith("n1", "red");
  });
});

describe("a selected arrow", () => {
  it("can be reversed, labelled or removed", () => {
    const ops = spies<BoardOps>();
    const board = two();
    const context = edgeContext(board.edges[0], board, ops);
    expect(context.label).toBe("Arrow from “a” to “b”");
    expect(labels(context)).toEqual(["Reverse", "Label", "Delete"]);
    pick(context, "Label");
    expect(ops.editText).toHaveBeenCalledWith({ kind: "edge", id: "e1" });
  });
});

describe("the list of notes", () => {
  it("offers a new note when none is selected", () => {
    expect(labels(listContext(spies<ListOps>()))).toEqual(["New note", "Home"]);
  });

  it("offers everything for a note that can be read", () => {
    const ops = spies<ListOps>();
    const context = noteContext({ name: "a.board.json", title: "Plan", nodes: 2 }, ops);
    expect(labels(context)).toEqual(["Open", "Rename", "Duplicate", "Delete"]);
    pick(context, "Open");
    expect(ops.open).toHaveBeenCalledWith("a.board.json");
  });

  it("offers only Delete for a note that cannot be read", () => {
    const context = noteContext({ name: "b.board.json", title: "b", nodes: 0, error: "The note is not valid JSON" }, spies<ListOps>());
    expect(labels(context)).toEqual(["Delete"]);
    expect(context.detail).toBe("The note is not valid JSON");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/modules/notes/__tests__/contexts.test.ts`
Expected: FAIL, cannot resolve `../contexts`.

- [ ] **Step 3: Write `contexts.ts`**

```ts
// src/modules/notes/contexts.ts
import type { ActionContext, ContextAction } from "../../core/context/types";
import type { NoteSummary } from "../../core/notes/NotesStore";
import { PALETTE, resizeNode, type Board, type BoardEdge, type BoardNode, type NodeKind } from "./board";

export const NODE_PREFIX = "notes.node.";
export const EDGE_PREFIX = "notes.edge.";
export const CELL_PREFIX = "notes.cell.";
export const NOTE_PREFIX = "notes.note.";
export const PROMPT_ID = "notes.prompt";

/** Something on a board that carries text. */
export type TextRef = { kind: "node"; id: string } | { kind: "edge"; id: string } | { kind: "title" };

/** What the board is in the middle of. Anything but `idle` waits for one more choice. */
export type BoardMode =
  | { kind: "idle" }
  | { kind: "placing"; node: NodeKind }
  | { kind: "moving"; id: string }
  | { kind: "connecting"; from: string }
  | { kind: "typing"; target: TextRef };

/** Second-level menus a shape's actions can open. */
export type NodeMenu = "more" | "resize" | "colour";

/** Everything a board action can do. */
export interface BoardOps {
  place(kind: NodeKind): void;
  move(id: string): void;
  connect(id: string): void;
  editText(target: TextRef): void;
  submitText(): void;
  cancel(): void;
  openMenu(menu: NodeMenu | null): void;
  resize(id: string, dw: number, dh: number): void;
  colour(id: string, color: string): void;
  duplicate(id: string): void;
  remove(id: string): void;
  reverse(edgeId: string): void;
  removeEdge(edgeId: string): void;
  undo(): void;
  redo(): void;
  close(): void;
}

/** Everything an action in the list of notes can do. */
export interface ListOps {
  create(): void;
  open(name: string): void;
  rename(name: string): void;
  duplicate(name: string): void;
  remove(name: string): void;
  goHome(): void;
}

export interface BoardViewState {
  board: Board;
  mode: BoardMode;
  menu: NodeMenu | null;
  undoable: number;
  redoable: number;
}

const KIND_NAMES: Record<NodeKind, string> = { box: "box", ellipse: "ellipse", text: "text", sticky: "sticky note" };
const capital = (word: string) => word[0].toUpperCase() + word.slice(1);
const named = (node: BoardNode | undefined) => (node?.text ? `“${node.text}”` : `a ${node ? KIND_NAMES[node.kind] : "shape"}`);

/**
 * The board as a whole: what can be added to it, or, in the middle of
 * placing, moving, connecting or typing, how to back out.
 */
export function boardContext(view: BoardViewState, ops: BoardOps): ActionContext {
  const { mode, board } = view;
  const cancel: ContextAction = { id: "cancel", label: "Cancel", icon: "x", execute: ops.cancel };

  switch (mode.kind) {
    case "placing":
      return { id: "notes.board.placing", label: `Place the ${KIND_NAMES[mode.node]}`, detail: "Look at an empty spot", actions: [cancel] };
    case "moving":
      return { id: "notes.board.moving", label: "Move it", detail: "Look at an empty spot", actions: [cancel] };
    case "connecting":
      return { id: "notes.board.connecting", label: "Connect it", detail: "Look at the shape the arrow should point to", actions: [cancel] };
    case "typing":
      return {
        id: "notes.board.typing",
        label: "Type the text",
        actions: [{ id: "done", label: "Done", icon: "check", execute: ops.submitText }, cancel],
      };
  }

  return {
    id: "notes.board",
    label: board.title,
    detail: board.nodes.length ? "Look at a shape to change it" : "Add a shape to begin",
    actions: [
      { id: "add-box", label: "Add box", icon: "new", execute: () => ops.place("box") },
      { id: "add-text", label: "Add text", icon: "edit", execute: () => ops.place("text") },
      { id: "add-sticky", label: "Add sticky", icon: "pin", execute: () => ops.place("sticky") },
      { id: "add-ellipse", label: "Add ellipse", icon: "new", execute: () => ops.place("ellipse") },
      { id: "undo", label: "Undo", icon: "undo", disabled: view.undoable === 0, execute: ops.undo },
      { id: "redo", label: "Redo", icon: "run", disabled: view.redoable === 0, execute: ops.redo },
      { id: "rename", label: "Rename", icon: "edit", execute: () => ops.editText({ kind: "title" }) },
      { id: "close", label: "Back to notes", icon: "back", execute: ops.close },
    ],
  };
}

const RESIZES = [
  { id: "wider", label: "Wider", dw: 1, dh: 0 },
  { id: "narrower", label: "Narrower", dw: -1, dh: 0 },
  { id: "taller", label: "Taller", dw: 0, dh: 1 },
  { id: "shorter", label: "Shorter", dw: 0, dh: -1 },
];

/** A shape the user pointed at. */
export function nodeContext(node: BoardNode, view: BoardViewState, ops: BoardOps): ActionContext {
  const label = `${capital(KIND_NAMES[node.kind])} ${node.text ? `“${node.text}”` : ""}`.trim();
  const back = "Back returns to the shape's actions";

  switch (view.menu) {
    case "more":
      return {
        id: "notes.node.more",
        label,
        detail: back,
        actions: [
          { id: "resize", label: "Resize", icon: "move", execute: () => ops.openMenu("resize") },
          { id: "colour", label: "Colour", icon: "style", execute: () => ops.openMenu("colour") },
          { id: "duplicate", label: "Duplicate", icon: "new", execute: () => ops.duplicate(node.id) },
          { id: "delete", label: "Delete", icon: "delete", danger: true, execute: () => ops.remove(node.id) },
        ],
      };
    case "resize":
      return {
        id: "notes.node.resize",
        label: `Resize ${named(node)}`,
        detail: back,
        actions: RESIZES.map(({ id, label: name, dw, dh }) => ({
          id,
          label: name,
          // The model says whether it fits: a refused resize hands the board back.
          disabled: resizeNode(view.board, node.id, dw, dh) === view.board,
          execute: () => ops.resize(node.id, dw, dh),
        })),
      };
    case "colour":
      return {
        id: "notes.node.colour",
        label: `Colour ${named(node)}`,
        detail: back,
        actions: Object.keys(PALETTE).map((color) => ({ id: color, label: capital(color), execute: () => ops.colour(node.id, color) })),
      };
  }

  return {
    id: "notes.node.selected",
    label,
    actions: [
      { id: "move", label: "Move", icon: "move", execute: () => ops.move(node.id) },
      { id: "connect", label: "Connect", icon: "run", disabled: view.board.nodes.length < 2, execute: () => ops.connect(node.id) },
      { id: "text", label: "Edit text", icon: "edit", execute: () => ops.editText({ kind: "node", id: node.id }) },
      { id: "more", label: "More", icon: "more", execute: () => ops.openMenu("more") },
    ],
  };
}

/** An arrow the user pointed at. */
export function edgeContext(edge: BoardEdge, board: Board, ops: BoardOps): ActionContext {
  const end = (id: string) => named(board.nodes.find((node) => node.id === id));
  return {
    id: "notes.edge.selected",
    label: `Arrow from ${end(edge.from)} to ${end(edge.to)}`,
    actions: [
      { id: "reverse", label: "Reverse", icon: "retry", execute: () => ops.reverse(edge.id) },
      { id: "label", label: "Label", icon: "edit", execute: () => ops.editText({ kind: "edge", id: edge.id }) },
      { id: "delete", label: "Delete", icon: "delete", danger: true, execute: () => ops.removeEdge(edge.id) },
    ],
  };
}

/** The list of notes, with none selected. */
export function listContext(ops: ListOps): ActionContext {
  return {
    id: "notes.list",
    label: "Notes",
    detail: "Look at a note to open it",
    actions: [
      { id: "new", label: "New note", icon: "new", execute: ops.create },
      { id: "home", label: "Home", icon: "back", execute: ops.goHome },
    ],
  };
}

/** A note in the list. One that cannot be read can only be deleted. */
export function noteContext(note: NoteSummary, ops: ListOps): ActionContext {
  const remove: ContextAction = { id: "delete", label: "Delete", icon: "delete", danger: true, execute: () => ops.remove(note.name) };
  if (note.error) return { id: "notes.note.unreadable", label: `“${note.title}” can't be read`, detail: note.error, actions: [remove] };
  return {
    id: "notes.note.selected",
    label: `Note “${note.title}”`,
    detail: `${note.nodes} ${note.nodes === 1 ? "shape" : "shapes"}`,
    actions: [
      { id: "open", label: "Open", icon: "open", execute: () => ops.open(note.name) },
      { id: "rename", label: "Rename", icon: "edit", execute: () => ops.rename(note.name) },
      { id: "duplicate", label: "Duplicate", icon: "new", execute: () => ops.duplicate(note.name) },
      remove,
    ],
  };
}
```

- [ ] **Step 4: Run the tests and the type check**

Run: `npx vitest run src/modules/notes && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/modules/notes
git commit -m "Notes: the actions each state of a board offers"
```

---

### Task 4: The module on screen

There are no component tests in this repo (Vitest runs in `node`); this task is verified in the browser preview.

**Files:**
- Create: `src/assets/logos/note.svg`
- Create: `src/modules/notes/notesUi.ts`, `NoteList.tsx`, `BoardView.tsx`, `NotesApp.tsx`, `index.tsx`
- Modify: `src/index.css` (append)
- Modify: `src/modules/index.ts`
- Delete: `src/modules/demo/DemoApp.tsx`, `src/modules/demo/index.tsx`, `src/assets/logos/play.svg`
- Modify: `README.md:447-450`, `docs/architecture.md:428`

**Interfaces:**
- Consumes: everything Tasks 1–3 produce; `notesStore`, `contextEngine` from `src/core/runtime.ts`; `useFocusable`, `Focusable` from `src/core/focus/Focusable.tsx`; `FocusButton`, `TextTarget` from `src/components/ui/controls.tsx`; `useContextProvider`, `useContextState` from `src/hooks/useContextActions.ts`; `pushBackHandler` from `src/core/shell/shell.ts`; `inputEngine` from `src/core/input/InputEngine.ts`; `notify` from `src/stores/notificationStore.ts`.
- Produces: `useNotesUi` (state `{ notes, open, history, mode, menu, draft }`), `refreshNotes()`, `openNote(name)`, `closeNote()`, `apply(edit)`, `chooseCell(col, row)`, `chooseNode(id)`, `selectedNode()`, `boardOps: BoardOps`, `listOps: ListOps`, `notesModule`.

- [ ] **Step 1: Add the logo**

```svg
<!-- src/assets/logos/note.svg -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" data-slot="icon">
  <path d="M5.625 1.5A1.875 1.875 0 0 0 3.75 3.375v17.25c0 1.035.84 1.875 1.875 1.875h12.75a1.875 1.875 0 0 0 1.875-1.875V9.75l-6-8.25H5.625ZM8.25 12a.75.75 0 0 0 0 1.5h7.5a.75.75 0 0 0 0-1.5h-7.5Zm0 3.75a.75.75 0 0 0 0 1.5h4.5a.75.75 0 0 0 0-1.5h-4.5Z"/>
  <path d="M15.75 1.94v5.185c0 .207.168.375.375.375h4.02l-4.395-5.56Z"/>
</svg>
```

- [ ] **Step 2: Write `notesUi.ts`**

```ts
// src/modules/notes/notesUi.ts
import { create } from "zustand";
import { inputEngine } from "../../core/input/InputEngine";
import type { NoteSummary } from "../../core/notes/NotesStore";
import { contextEngine, notesStore } from "../../core/runtime";
import { notify } from "../../stores/notificationStore";
import {
  addNode,
  commit,
  connect,
  deleteNode,
  disconnect,
  duplicateNode,
  moveNode,
  redo,
  resizeNode,
  reverseEdge,
  setColor,
  setEdgeLabel,
  setText,
  setTitle,
  startHistory,
  undo,
  type Board,
  type BoardNode,
  type History,
} from "./board";
import { NODE_PREFIX, type BoardMode, type BoardOps, type ListOps, type NodeMenu } from "./contexts";

interface NotesUi {
  notes: NoteSummary[];
  /** File name of the note on screen; null shows the list. */
  open: string | null;
  history: History | null;
  mode: BoardMode;
  menu: NodeMenu | null;
  /** What is in the text field. */
  draft: string;
}

const IDLE: BoardMode = { kind: "idle" };
const CLOSED = { open: null, history: null, mode: IDLE, menu: null, draft: "" };

export const useNotesUi = create<NotesUi>(() => ({ notes: [], ...CLOSED }));
const ui = useNotesUi;

export async function refreshNotes(): Promise<void> {
  ui.setState({ notes: await notesStore.list() });
}

export async function openNote(name: string): Promise<void> {
  const board = await notesStore.load(name);
  if (typeof board === "string") return notify("This note can't be opened", board, "warning");
  contextEngine.setEntity(null);
  ui.setState({ ...CLOSED, open: name, history: startHistory(board) });
}

export async function closeNote(): Promise<void> {
  contextEngine.setEntity(null);
  ui.setState(CLOSED);
  await notesStore.flush();
  await refreshNotes();
}

function setHistory(history: History): void {
  const { open } = ui.getState();
  ui.setState({ history });
  if (open) notesStore.save(open, history.present);
}

/** Applies one edit to the open board, as one undo step, and saves it. */
export function apply(edit: (board: Board) => Board): void {
  const { history } = ui.getState();
  if (!history) return;
  const next = commit(history, edit(history.present));
  if (next !== history) setHistory(next);
}

/** The shape contextual actions currently apply to, if any. */
export function selectedNode(): BoardNode | null {
  const id = contextEngine.getState().entityId;
  if (!id?.startsWith(NODE_PREFIX)) return null;
  return ui.getState().history?.present.nodes.find((node) => node.id === id.slice(NODE_PREFIX.length)) ?? null;
}

/** An empty cell was chosen while placing or moving. */
export function chooseCell(col: number, row: number): void {
  const { mode } = ui.getState();
  if (mode.kind === "placing") {
    let created = "";
    apply((board) => {
      const next = addNode(board, mode.node, col, row);
      created = next.nodes[next.nodes.length - 1].id;
      return next;
    });
    ui.setState({ mode: IDLE });
    // The new shape is the subject: its actions (Edit text first among them) come up.
    if (created) contextEngine.setEntity(`${NODE_PREFIX}${created}`);
  } else if (mode.kind === "moving") {
    apply((board) => moveNode(board, mode.id, col, row));
    ui.setState({ mode: IDLE });
  }
}

/** A shape was chosen: the end of an arrow while connecting, otherwise the selection. */
export function chooseNode(id: string): void {
  const { mode } = ui.getState();
  if (mode.kind === "connecting") {
    apply((board) => connect(board, mode.from, id));
    ui.setState({ mode: IDLE });
  } else if (mode.kind === "idle") {
    contextEngine.setEntity(`${NODE_PREFIX}${id}`);
  }
}

export const boardOps: BoardOps = {
  place: (node) => {
    contextEngine.setEntity(null);
    ui.setState({ mode: { kind: "placing", node }, menu: null });
  },
  move: (id) => ui.setState({ mode: { kind: "moving", id }, menu: null }),
  connect: (from) => ui.setState({ mode: { kind: "connecting", from }, menu: null }),
  editText: (target) => {
    const board = ui.getState().history?.present;
    if (!board) return;
    const current =
      target.kind === "node"
        ? board.nodes.find((node) => node.id === target.id)?.text
        : target.kind === "edge"
          ? board.edges.find((edge) => edge.id === target.id)?.label
          : board.title;
    ui.setState({ mode: { kind: "typing", target }, menu: null, draft: current ?? "" });
  },
  submitText: () => {
    const { mode, draft } = ui.getState();
    if (mode.kind !== "typing") return;
    const text = draft.trim();
    const { target } = mode;
    apply((board) =>
      target.kind === "node"
        ? setText(board, target.id, text)
        : target.kind === "edge"
          ? setEdgeLabel(board, target.id, text)
          : text
            ? setTitle(board, text)
            : board,
    );
    ui.setState({ mode: IDLE, draft: "" });
  },
  cancel: () => ui.setState({ mode: IDLE, draft: "" }),
  openMenu: (menu) => ui.setState({ menu }),
  resize: (id, dw, dh) => apply((board) => resizeNode(board, id, dw, dh)),
  colour: (id, color) => {
    apply((board) => setColor(board, id, color));
    ui.setState({ menu: null });
  },
  duplicate: (id) => {
    apply((board) => duplicateNode(board, id));
    ui.setState({ menu: null });
  },
  remove: (id) => {
    contextEngine.setEntity(null);
    apply((board) => deleteNode(board, id));
    ui.setState({ menu: null });
  },
  reverse: (edgeId) => apply((board) => reverseEdge(board, edgeId)),
  removeEdge: (edgeId) => {
    contextEngine.setEntity(null);
    apply((board) => disconnect(board, edgeId));
  },
  undo: () => {
    const { history } = ui.getState();
    if (history && history.past.length) setHistory(undo(history));
  },
  redo: () => {
    const { history } = ui.getState();
    if (history && history.future.length) setHistory(redo(history));
  },
  close: () => void closeNote(),
};

export const listOps: ListOps = {
  create: () =>
    void notesStore.create().then((name) => {
      if (name) return openNote(name);
      notify("The note could not be created", undefined, "warning");
    }),
  open: (name) => void openNote(name),
  rename: (name) => void openNote(name).then(() => boardOps.editText({ kind: "title" })),
  duplicate: (name) => void notesStore.duplicate(name).then(refreshNotes),
  remove: (name) => {
    contextEngine.setEntity(null);
    void notesStore.remove(name).then(refreshNotes);
  },
  goHome: () => void inputEngine.dispatch({ type: "HOME" }, "system"),
};
```

- [ ] **Step 3: Write `NoteList.tsx`**

```tsx
// src/modules/notes/NoteList.tsx
import { Plus } from "lucide-react";
import { FocusButton } from "../../components/ui/controls";
import { Focusable } from "../../core/focus/Focusable";
import { contextEngine } from "../../core/runtime";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { NOTE_PREFIX, listContext, noteContext } from "./contexts";
import { listOps, useNotesUi } from "./notesUi";

/** Every note as a tile. Looking at one selects it; its actions open, rename, copy or delete it. */
export function NoteList() {
  const notes = useNotesUi((s) => s.notes);
  const { entityId } = useContextState();

  useContextProvider("notes.list", () => listContext(listOps), []);
  useContextProvider(
    "notes.note",
    ({ entityId: id }) => {
      const note = id?.startsWith(NOTE_PREFIX) ? notes.find((item) => item.name === id.slice(NOTE_PREFIX.length)) : undefined;
      return note ? noteContext(note, listOps) : null;
    },
    [notes],
    10,
  );

  return (
    <div className="scroll-y h-full pr-2">
      <div className="mb-5 flex items-center justify-between gap-6">
        <p className="max-w-[46rem] text-[1.1rem] leading-relaxed text-muted">
          {notes.length ? "Look at a note, then choose what to do with it." : "Nothing here yet. A note is a board for text, shapes and arrows."}
        </p>
        <FocusButton id="notes.new" label="New note" icon={<Plus />} size="lg" priority={notes.length ? 0 : 2} onSelect={listOps.create} />
      </div>

      <div className="grid grid-cols-4 gap-[1.2rem]">
        {notes.map((note) => {
          const id = `${NOTE_PREFIX}${note.name}`;
          return (
            <Focusable
              key={note.name}
              id={id}
              actions={["select-entity"]}
              active={entityId === id}
              onSelect={() => contextEngine.setEntity(id)}
              className="fx-ring preview-hit panel note-tile"
            >
              <span className="font-display text-[1.3rem] font-light leading-tight">{note.title}</span>
              <span className="text-[0.95rem] text-muted">
                {note.error ? "Can't be read" : `${note.nodes} ${note.nodes === 1 ? "shape" : "shapes"}`}
              </span>
            </Focusable>
          );
        })}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Write `BoardView.tsx`**

```tsx
// src/modules/notes/BoardView.tsx
import { useEffect, useRef, useState, type CSSProperties, type Dispatch, type PointerEvent, type RefObject, type SetStateAction } from "react";
import { TextTarget } from "../../components/ui/controls";
import { Focusable, useFocusable } from "../../core/focus/Focusable";
import { inputEngine } from "../../core/input/InputEngine";
import { contextEngine } from "../../core/runtime";
import { pushBackHandler } from "../../core/shell/shell";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { COLS, DEFAULT_SIZE, PALETTE, ROWS, edgePoints, freeCells, moveNode, type BoardNode, type History } from "./board";
import { CELL_PREFIX, EDGE_PREFIX, NODE_PREFIX, PROMPT_ID, boardContext, edgeContext, nodeContext, type BoardViewState } from "./contexts";
import { apply, boardOps, chooseCell, chooseNode, useNotesUi } from "./notesUi";

const percent = (cells: number, of: number) => `${(cells / of) * 100}%`;

/** Where a run of cells sits on the board. */
function cellBox(col: number, row: number, w: number, h: number): CSSProperties {
  return { position: "absolute", left: percent(col, COLS), top: percent(row, ROWS), width: percent(w, COLS), height: percent(h, ROWS) };
}

const setDraft: Dispatch<SetStateAction<string>> = (next) =>
  useNotesUi.setState((ui) => ({ draft: typeof next === "function" ? next(ui.draft) : next }));

/**
 * One shape. It is a focus target like any other, so every input source can
 * select it; a pointer can also drag it, snapping to cells when let go.
 */
function Shape({ node, active, grid }: { node: BoardNode; active: boolean; grid: RefObject<HTMLDivElement | null> }) {
  const { ref, props } = useFocusable<HTMLDivElement>({
    id: `${NODE_PREFIX}${node.id}`,
    actions: ["select-entity"],
    onSelect: () => chooseNode(node.id),
  });
  const [drag, setDrag] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);

  const drop = () => {
    const box = grid.current?.getBoundingClientRect();
    if (drag && box) {
      const cols = Math.round(drag.dx / (box.width / COLS));
      const rows = Math.round(drag.dy / (box.height / ROWS));
      if (cols || rows) apply((board) => moveNode(board, node.id, node.col + cols, node.row + rows));
    }
    setDrag(null);
  };

  return (
    <div
      ref={ref}
      {...props}
      data-active={active || undefined}
      className={`fx preview-hit note-node note-${node.kind}`}
      style={
        {
          ...cellBox(node.col, node.row, node.w, node.h),
          "--note-color": PALETTE[node.color ?? "slate"],
          transform: drag ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined,
        } as CSSProperties
      }
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ x: event.clientX, y: event.clientY, dx: 0, dy: 0 });
      }}
      onPointerMove={(event) => drag && setDrag({ ...drag, dx: event.clientX - drag.x, dy: event.clientY - drag.y })}
      onPointerUp={drop}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={() => boardOps.editText({ kind: "node", id: node.id })}
    >
      <span>{node.text}</span>
    </div>
  );
}

/**
 * A note: shapes on a 16 by 9 grid, arrows drawn beneath them. While
 * something is being placed or moved, the empty cells become targets too.
 */
export function BoardView({ history }: { history: History }) {
  const mode = useNotesUi((s) => s.mode);
  const menu = useNotesUi((s) => s.menu);
  const draft = useNotesUi((s) => s.draft);
  const { entityId } = useContextState();
  const grid = useRef<HTMLDivElement>(null);
  const board = history.present;

  const view: BoardViewState = { board, mode, menu, undoable: history.past.length, redoable: history.future.length };

  useContextProvider("notes.board", () => boardContext(view, boardOps), [history, mode, menu]);
  useContextProvider(
    "notes.shape",
    ({ entityId: id }) => {
      // In the middle of placing, moving, connecting or typing, only the way out is offered.
      if (mode.kind !== "idle" || !id) return null;
      if (id.startsWith(NODE_PREFIX)) {
        const node = board.nodes.find((item) => item.id === id.slice(NODE_PREFIX.length));
        return node ? nodeContext(node, view, boardOps) : null;
      }
      if (id.startsWith(EDGE_PREFIX)) {
        const edge = board.edges.find((item) => item.id === id.slice(EDGE_PREFIX.length));
        return edge ? edgeContext(edge, board, boardOps) : null;
      }
      return null;
    },
    [history, mode, menu],
    10,
  );

  // The text field takes the focus as soon as there is something to type.
  useEffect(() => {
    if (mode.kind === "typing") inputEngine.dispatch({ type: "FOCUS", target: PROMPT_ID }, "system");
  }, [mode]);

  // A shape's sub-menu belongs to that shape.
  useEffect(() => useNotesUi.setState({ menu: null }), [entityId]);

  // Back steps out one level at a time: what is in progress, a sub-menu, the selection, the note.
  useEffect(
    () =>
      pushBackHandler(() => {
        const ui = useNotesUi.getState();
        if (ui.mode.kind !== "idle") boardOps.cancel();
        else if (ui.menu) boardOps.openMenu(ui.menu === "more" ? null : "more");
        else if (contextEngine.getState().entityId) contextEngine.setEntity(null);
        else boardOps.close();
        return true;
      }),
    [],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const id = contextEngine.getState().entityId;
      if (event.key !== "Delete" || !id || useNotesUi.getState().mode.kind !== "idle") return;
      if (id.startsWith(NODE_PREFIX)) boardOps.remove(id.slice(NODE_PREFIX.length));
      else if (id.startsWith(EDGE_PREFIX)) boardOps.removeEdge(id.slice(EDGE_PREFIX.length));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const arrows = board.edges.flatMap((edge) => {
    const from = board.nodes.find((node) => node.id === edge.from);
    const to = board.nodes.find((node) => node.id === edge.to);
    return from && to ? [{ edge, ...edgePoints(from, to) }] : [];
  });

  const moving = mode.kind === "moving" ? board.nodes.find((node) => node.id === mode.id) : undefined;
  const size = mode.kind === "placing" ? DEFAULT_SIZE[mode.node] : moving;
  const cells = size ? freeCells(board, size, moving?.id) : [];

  return (
    <div className="relative h-full">
      <div className="absolute inset-0 grid place-items-center" style={{ containerType: "size" }}>
        <div
          ref={grid}
          className="note-board"
          style={{ aspectRatio: `${COLS} / ${ROWS}`, width: `min(100cqw, 100cqh * ${COLS / ROWS})` }}
        >
          <svg className="note-edges" viewBox={`0 0 ${COLS} ${ROWS}`}>
            <defs>
              <marker id="note-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0 10 5 0 10z" />
              </marker>
            </defs>
            {arrows.map(({ edge, x1, y1, x2, y2 }) => (
              <line
                key={edge.id}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                markerEnd="url(#note-arrow)"
                data-active={entityId === `${EDGE_PREFIX}${edge.id}` || undefined}
              />
            ))}
          </svg>

          {board.nodes.map((node) => (
            <Shape key={node.id} node={node} grid={grid} active={entityId === `${NODE_PREFIX}${node.id}`} />
          ))}

          {mode.kind === "idle" &&
            arrows.map(({ edge, x1, y1, x2, y2 }) => {
              const id = `${EDGE_PREFIX}${edge.id}`;
              return (
                <Focusable
                  key={edge.id}
                  id={id}
                  actions={["select-entity"]}
                  active={entityId === id}
                  onSelect={() => contextEngine.setEntity(id)}
                  className="preview-hit note-edge-handle"
                  style={{ left: percent((x1 + x2) / 2, COLS), top: percent((y1 + y2) / 2, ROWS) }}
                >
                  {edge.label}
                </Focusable>
              );
            })}

          {cells.map(({ col, row }) => (
            <Focusable
              key={`${col}.${row}`}
              id={`${CELL_PREFIX}${col}.${row}`}
              onSelect={() => chooseCell(col, row)}
              className="note-cell"
              style={cellBox(col, row, 1, 1)}
            />
          ))}
        </div>
      </div>

      {mode.kind === "typing" && (
        <div className="absolute inset-x-0 bottom-[1.1rem] z-10 flex justify-center">
          <TextTarget
            id={PROMPT_ID}
            value={draft}
            onChange={setDraft}
            onSubmit={boardOps.submitText}
            placeholder={mode.target.kind === "title" ? "Name this note" : "Type the text"}
            className="scene-prompt w-[44rem] max-w-[90%]"
          />
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Write `NotesApp.tsx` and `index.tsx`**

```tsx
// src/modules/notes/NotesApp.tsx
import { useEffect } from "react";
import { notesStore } from "../../core/runtime";
import { BoardView } from "./BoardView";
import { NoteList } from "./NoteList";
import { refreshNotes, useNotesUi } from "./notesUi";

/** Notes: a list of boards, and the board that is open. */
export default function NotesApp() {
  const history = useNotesUi((s) => s.history);

  useEffect(() => {
    void refreshNotes();
    // Leaving the module must not lose the last edit.
    return () => void notesStore.flush();
  }, []);

  return history ? <BoardView history={history} /> : <NoteList />;
}
```

```tsx
// src/modules/notes/index.tsx
import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/note.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const notesModule = defineModule({
  id: "notes",
  name: "Notes",
  description: "Boards for notes and diagrams, drawn by eye or by the assistant",
  category: "create",
  order: 80,
  accent: "#ff9f6b",
  icon: <LogoIcon svg={logoSvg} />,
  component: lazyModule(() => import("./NotesApp")),
  permissions: ["fs:read", "fs:write"],
  artwork: <LogoArt svg={logoSvg} />,
});
```

Before saving `index.tsx`, run `grep -h "category:" src/modules/*/index.tsx` and use the category the Code and 3D modules use if it is not `create`.

- [ ] **Step 6: Append the styles to `src/index.css`**

```css
/* ---------------------------------------------------------------------------
   Notes: a board of shapes on a 16 by 9 grid. Sizes follow the board, so a
   shape reads the same on any screen.
--------------------------------------------------------------------------- */
.note-board {
  position: relative;
  container-type: size;
  border-radius: 1rem;
  background-color: var(--panel);
  /* One dot per grid cell. */
  background-image: radial-gradient(circle, var(--line-strong) 1px, transparent 1.5px);
  background-size: calc(100% / 16) calc(100% / 9);
}

.note-edges {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  color: var(--muted);
}

.note-edges line {
  stroke: currentColor;
  stroke-width: 0.04;
}

.note-edges line[data-active="true"] {
  color: var(--sig-ssvep);
}

.note-edges marker path {
  fill: var(--muted);
}

.note-node {
  display: grid;
  place-items: center;
  overflow: hidden;
  /* A transparent border is the gap between neighbours; the fill stops short of it. */
  border: 0.35rem solid transparent;
  background-clip: padding-box;
  background-color: color-mix(in srgb, var(--note-color) 20%, var(--ink-high));
  box-shadow: inset 0 0 0 0.12rem var(--note-color);
  border-radius: 0.9rem;
  padding: 0.3rem 0.7rem;
  color: var(--text);
  font-size: clamp(0.75rem, 2.4cqh, 1.2rem);
  line-height: 1.2;
  text-align: center;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.note-ellipse {
  border-radius: 50%;
}

.note-text {
  background-color: transparent;
  box-shadow: none;
  font-size: clamp(1rem, 3.6cqh, 1.8rem);
  font-weight: 600;
}

.note-sticky {
  border-radius: 0.25rem;
  background-color: color-mix(in srgb, var(--note-color) 82%, var(--ink));
  box-shadow: none;
  color: var(--ink);
  font-weight: 600;
}

/* The handle in the middle of an arrow: what you look at to select it. */
.note-edge-handle {
  position: absolute;
  transform: translate(-50%, -50%);
  min-width: 1.5rem;
  min-height: 1.5rem;
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
  background: var(--ink-high);
  border: 1px solid var(--line-strong);
  color: var(--muted);
  font-size: 0.85rem;
  white-space: nowrap;
}

/* An empty cell, offered while something is being placed or moved. */
.note-cell {
  border: 0.2rem solid transparent;
  background-clip: padding-box;
  background-color: color-mix(in srgb, var(--focus) 8%, transparent);
  border-radius: 0.6rem;
}

.note-cell[data-hovered="true"],
.note-cell[data-gazed="true"],
.note-cell[data-focused="true"] {
  background-color: color-mix(in srgb, var(--focus) 40%, transparent);
}

.note-tile {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 1.2rem;
  min-height: 9rem;
  padding: 1.3rem 1.4rem;
}
```

- [ ] **Step 7: Register Notes and remove the Demo tile**

In `src/modules/index.ts`: replace `import { demoModule } from "./demo";` with `import { notesModule } from "./notes";` (keeping the imports alphabetical: after `./files`), and replace `demoModule,` in the array with `notesModule,`.

```bash
git rm -r src/modules/demo src/assets/logos/play.svg
grep -rn "modules/demo\|demoModule\|play.svg" src
```

Expected: the `grep` prints nothing. `DemoConsole`, `useDemoControls` and `core/demo/demoDirector` are untouched: the F2 console still has every trigger.

- [ ] **Step 8: Update the docs**

In `README.md`, in the "Simulators" list: change `- **Context actions** group (console and Demo module):` to `- **Context actions** group (in the console):`, and delete the line `- **Demo module** has the same controls as focus targets.`

In `docs/architecture.md:428`, change `Demo console (F2) / Demo module, "Context actions"` to `Demo console (F2), "Context actions"`.

In `README.md`, directly before the line `Tests: \`npm test\` (unit)…`, add:

```markdown
For the Notes module: nothing to install. Open Notes, choose **New note**,
then **Add box** and look at an empty spot on the board. Look at a shape to
move it, connect it, or change its text. Notes are kept in `~/BrainOS/notes`.
```

- [ ] **Step 9: Check and verify in the browser**

Run: `npm run typecheck && npm test`
Expected: clean, all suites pass.

Start the dev server (`npm run dev`, http://localhost:1420) and confirm each of these, fixing what fails before going on:

1. Home shows a **Notes** tile and no **Demo** tile; F2 still opens the demo console.
2. Notes opens on an empty list. **New note** opens an empty dotted board titled "Untitled note".
3. Action bar shows Add box · Add text · Add sticky · Add ellipse. Choosing **Add box** lights up the empty cells; clicking one places a box and selects it; the bar now shows Move · Connect · Edit text · More.
4. **Edit text** shows the text field; typing and Enter puts the text in the box.
5. Add a second box. On the first: **Connect**, then click the second. An arrow with a head appears, ending at the border of the second box.
6. Clicking the arrow's handle offers Reverse · Label · Delete.
7. **More → Resize → Wider** grows the box by a cell; **More → Colour → Red** recolours it; **More → Delete** asks to confirm, then removes the box and its arrow.
8. Dragging a shape with the mouse moves it and snaps to the grid; double-click edits its text; the Delete key removes the selection.
9. Undo and Redo walk back and forward through all of the above.
10. Escape steps out one level at a time and finally returns to the list, where the note shows its title and shape count. Reloading the page keeps it.
11. With developer mode's gaze simulation (or the F2 console's "Gaze → next entity"), shapes and cells take gaze like any other target.

- [ ] **Step 10: Commit**

```bash
git add -A src README.md docs/architecture.md
git commit -m "Notes: boards for notes and diagrams, in place of the Demo tile"
```

---

# Phase 2: the agent

### Task 5: What the agent and the suggestion model are told

**Files:**
- Create: `src/modules/notes/situation.ts`, `src/modules/notes/islandView.ts`
- Test: `src/modules/notes/__tests__/situation.test.ts`, `src/modules/notes/__tests__/islandView.test.ts`

**Interfaces:**
- Consumes: `Board`, `BoardNode`, `COLS`, `ROWS`, `KINDS`, `PALETTE` from `./board`; `Move` from `src/core/suggest/types.ts`; `SessionState`, `TimelineItem`, `EMPTY_SESSION` from `src/core/agent/sessionState.ts`; `currentTurn`, `friendlyError`, `lastReply`, `plainReply`, `progressOf`, `stepsOf`, `IslandView` from `src/components/agent/islandModel.ts`.
- Produces:
  - `taskContext(name: string, board: Board, selected: BoardNode | null): string`
  - `TIDY_TASK: string`
  - `boardSituation(board: Board, selected: BoardNode | null): string`
  - `labelSituation(board: Board, node: BoardNode): string`
  - `labelMove(run: (text: string) => void): Move`
  - `islandView(input: IslandInput): IslandView` with `IslandInput { agentAvailable: boolean; session: SessionState; title: string; selectedText: string | null; nodeCount: number }`

- [ ] **Step 1: Write the failing tests**

```ts
// src/modules/notes/__tests__/situation.test.ts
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
```

```ts
// src/modules/notes/__tests__/islandView.test.ts
import { describe, expect, it } from "vitest";
import { EMPTY_SESSION, type SessionState } from "../../../core/agent/sessionState";
import { friendlyStep, islandView, type IslandInput } from "../islandView";

const input = (session: Partial<SessionState> = {}, extra: Partial<IslandInput> = {}): IslandInput => ({
  agentAvailable: true,
  session: { ...EMPTY_SESSION, ...session },
  title: "Plan",
  selectedText: null,
  nodeCount: 2,
  ...extra,
});

describe("notes status island", () => {
  it("at rest names the note and what is on it", () => {
    expect(islandView(input())).toMatchObject({ kind: "idle", title: "Plan", detail: "2 shapes. Look at one to change it." });
    expect(islandView(input({}, { nodeCount: 0 })).detail).toBe("Add a shape, or say what to draw.");
  });

  it("names the selection", () => {
    expect(islandView(input({}, { selectedText: "Camera" }))).toMatchObject({ kind: "idle", title: "“Camera” selected" });
  });

  it("stays usable without the assistant", () => {
    expect(islandView(input({}, { agentAvailable: false }))).toMatchObject({ kind: "idle", title: "Plan" });
  });

  it("shows the task while the assistant works", () => {
    const view = islandView(input({ status: "working", lastTask: { text: "Draw a flowchart", mode: "build" } }));
    expect(view).toMatchObject({ kind: "working", detail: "Draw a flowchart" });
  });

  it("asks for an OK, and reports a problem in plain words", () => {
    expect(islandView(input({ status: "waiting" })).title).toBe("Needs your OK");
    expect(islandView(input({ status: "error", error: { message: "boom", retryable: true } })).title).toBe("That didn't work");
  });

  it("describes file tools as work on the board", () => {
    const tool = (name: string) => friendlyStep({ kind: "tool", tool: name } as never);
    expect(tool("read")).toBe("Reading the board");
    expect(tool("edit")).toBe("Updating the board");
    expect(tool("write")).toBe("Updating the board");
    expect(tool("bash")).toBe("Working on the note");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/modules/notes`
Expected: FAIL, cannot resolve `../situation` and `../islandView`.

- [ ] **Step 3: Write `situation.ts`**

```ts
// src/modules/notes/situation.ts
import type { Move } from "../../core/suggest/types";
import { COLS, KINDS, PALETTE, ROWS, type Board, type BoardNode } from "./board";

const quoted = (values: readonly string[]) => values.map((value) => `"${value}"`).join(" | ");
const named = (node: BoardNode | undefined) => (node ? node.text || `(unnamed ${node.kind})` : "(missing)");

/**
 * Background sent with every task: where the board is, what a valid one
 * looks like, and what is on it now. The agent changes the file; BrainOS
 * reads it back and refuses anything that is not a board.
 */
export function taskContext(name: string, board: Board, selected: BoardNode | null): string {
  return [
    `You are editing a note for the user: a board of shapes and arrows. The board is the file "${name}" in the current folder. Make the change by rewriting that file, and change no other file.`,
    [
      "The file is JSON in exactly this form:",
      `{"version": 1, "title": string, "nodes": [{"id": string, "kind": ${quoted(KINDS)}, "col": integer, "row": integer, "w": integer, "h": integer, "text": string, "color"?: ${quoted(Object.keys(PALETTE))}}], "edges": [{"id": string, "from": node id, "to": node id, "label"?: string}]}`,
    ].join("\n"),
    `The grid is ${COLS} columns by ${ROWS} rows. "col" and "row" are a shape's top-left cell, counted from 0; "w" and "h" are its size in cells. Every shape must lie wholly inside the grid, shapes must not overlap, ids must be unique, and an arrow must join two different shapes that exist. Keep the ids of shapes that stay. Keep text short enough to fit its shape. Leave a row or column free between connected shapes so the arrow can be seen.`,
    "Reply with one short sentence in plain words about what you changed. Do not show JSON, file names or code.",
    `The board now:\n${JSON.stringify(board)}`,
    selected
      ? `The user is pointing at the ${selected.kind} "${selected.text || selected.id}" (id ${selected.id}). "It" means that shape.`
      : "Nothing is selected.",
  ].join("\n\n");
}

/** The whole of the Tidy action: make it neat, change nothing it says. */
export const TIDY_TASK =
  "Tidy this board: align the shapes, space them evenly, fix spelling mistakes, and move shapes so no arrow crosses a shape. Do not add, remove or rename anything, and do not change what any text means.";

const LISTED = 30;

/** What the user is doing in Notes, for the suggestion model. */
export function boardSituation(board: Board, selected: BoardNode | null): string {
  const byId = (id: string) => named(board.nodes.find((node) => node.id === id));
  return [
    `Module: Notes. The user builds a board of shapes and arrows called "${board.title}" by asking an assistant to change it.`,
    board.nodes.length
      ? `On the board: ${board.nodes.slice(0, LISTED).map((node) => `${named(node)} (${node.kind})`).join(", ")}`
      : "The board is empty.",
    board.edges.length ? `Arrows: ${board.edges.slice(0, LISTED).map((edge) => `${byId(edge.from)} → ${byId(edge.to)}`).join(", ")}` : "",
    selected
      ? `The user is pointing at the ${selected.kind} "${named(selected)}". Suggest changes to that shape only.`
      : "Nothing is selected. Suggest what to add to or change about the board as a whole.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Asked while a shape's text is being entered: what might it say? */
export function labelSituation(board: Board, node: BoardNode): string {
  const neighbours = board.edges
    .filter((edge) => edge.from === node.id || edge.to === node.id)
    .map((edge) => named(board.nodes.find((other) => other.id === (edge.from === node.id ? edge.to : edge.from))));
  return [
    `Module: Notes. The user is naming a ${node.kind} on a board called "${board.title}" and cannot type easily.`,
    `Other shapes: ${board.nodes.filter((other) => other !== node && other.text).map((other) => other.text).join(", ") || "none yet"}`,
    neighbours.length ? `It is connected to: ${neighbours.join(", ")}` : "",
    "Suggest the text most likely to belong in it.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Text for the shape being named, put in with one selection. */
export function labelMove(run: (text: string) => void): Move {
  return {
    id: "label",
    describe: "sets the text of the shape being named; arg is the text, at most three words",
    accepts: (arg) => arg.trim().length > 0 && arg.length <= 40,
    run,
  };
}
```

- [ ] **Step 4: Write `islandView.ts`**

```ts
// src/modules/notes/islandView.ts
import {
  currentTurn,
  friendlyError,
  lastReply,
  plainReply,
  progressOf,
  stepsOf,
  type IslandView,
} from "../../components/agent/islandModel";
import type { SessionState, TimelineItem } from "../../core/agent/sessionState";

export interface IslandInput {
  agentAvailable: boolean;
  session: SessionState;
  /** The note's title. */
  title: string;
  /** Text of the shape the user has selected, if any. */
  selectedText: string | null;
  nodeCount: number;
}

/** A file tool call, described as what it does to the note. */
export function friendlyStep(item: TimelineItem): string | null {
  switch (item.kind) {
    case "thinking":
      return "Thinking it through";
    case "tool": {
      const tool = item.tool.toLowerCase();
      if (/read|list|glob|grep/.test(tool)) return "Reading the board";
      if (/edit|write|patch/.test(tool)) return "Updating the board";
      return "Working on the note";
    }
    case "command":
    case "test":
      return "Running a step";
    default:
      return null;
  }
}

/** What the Notes status island says, in plain language. */
export function islandView(input: IslandInput): IslandView {
  const { session } = input;
  const turn = currentTurn(session.timeline);
  const steps = stepsOf(turn, friendlyStep);

  if (input.agentAvailable) {
    if (session.status === "error") {
      return { kind: "error", title: "That didn't work", detail: friendlyError(session.error?.message), steps };
    }
    if (session.status === "waiting") {
      const question = session.request?.reason === "question";
      return {
        kind: "waiting",
        title: question ? "The assistant has a question" : "Needs your OK",
        detail: question ? session.request?.title : "The assistant wants to change the note. Allow it below.",
        steps,
      };
    }
    if (session.status === "working") {
      return { kind: "working", ...progressOf(turn, steps), detail: session.lastTask?.text, steps };
    }
    const reply = lastReply(turn);
    if (reply) return { kind: "done", title: "Done", detail: plainReply(reply), steps };
  }

  // The board works without the assistant, so at rest it is simply the note.
  if (input.selectedText !== null) {
    return { kind: "idle", title: `“${input.selectedText || "Shape"}” selected`, detail: "Pick an action below, or say what to change", steps: [] };
  }
  return {
    kind: "idle",
    title: input.title,
    detail: input.nodeCount
      ? `${input.nodeCount} ${input.nodeCount === 1 ? "shape" : "shapes"}. Look at one to change it.`
      : "Add a shape, or say what to draw.",
    steps: [],
  };
}
```

- [ ] **Step 5: Run the tests and the type check**

Run: `npx vitest run src/modules/notes && npm run typecheck`
Expected: PASS, clean.

- [ ] **Step 6: Commit**

```bash
git add src/modules/notes
git commit -m "Notes: what the assistant is told about a board, and how its work is described"
```

---

### Task 6: A scripted notes task for the mock agent

**Files:**
- Modify: `src/core/agent/MockCodingAgent.ts` (`MockAgentOptions`, `sendTask`, `run`)
- Modify: `src/core/runtime.ts` (`createAgent`)
- Test: `src/core/agent/__tests__/mockNotes.test.ts`

**Interfaces:**
- Consumes: `MockCodingAgent`, `AgentEvent`; the context line `The board is the file "<name>"` written by `taskContext` (Task 5).
- Produces: `MockAgentOptions.notes?: { read(name: string): Promise<string | null>; write(name: string, content: string): Promise<boolean> }`. When it is set and the task's context names a board file, the mock edits that note instead of `index.html`: a task containing `tidy` lays the shapes out in rows, one containing `broken` writes an invalid file, anything else adds a sticky carrying the task's first 40 characters.

- [ ] **Step 1: Write the failing test**

```ts
// src/core/agent/__tests__/mockNotes.test.ts
import { describe, expect, it } from "vitest";
import { MockCodingAgent } from "../MockCodingAgent";
import type { AgentEvent } from "../types";

const NAME = "note-1.board.json";
const CONTEXT = `You are editing a note. The board is the file "${NAME}" in the current folder.`;
const START = JSON.stringify({
  version: 1,
  title: "T",
  nodes: [
    { id: "n1", kind: "box", col: 9, row: 5, w: 3, h: 2, text: "a" },
    { id: "n2", kind: "box", col: 2, row: 6, w: 3, h: 2, text: "b" },
  ],
  edges: [],
});

/** Runs one task to the end of the turn and returns the note and the events. */
async function run(text: string, context: string | undefined = CONTEXT) {
  const files: Record<string, string> = { [NAME]: START };
  const agent = new MockCodingAgent({
    stepMs: 0,
    notes: { read: async (name) => files[name] ?? null, write: async (name, content) => ((files[name] = content), true) },
  });
  const events: AgentEvent[] = [];
  const done = new Promise<void>((resolve) =>
    agent.subscribe((event) => {
      events.push(event);
      if (event.type === "completed" || event.type === "error") resolve();
    }),
  );
  const session = await agent.startSession({ name: "Notes", path: "/mock/notes" });
  await agent.sendTask(session.id, { text, context });
  await done;
  return { note: files[NAME], events };
}

describe("mock agent on a note", () => {
  it("adds a sticky carrying the request, and offers follow-ups", async () => {
    const { note, events } = await run("Add a title");
    const board = JSON.parse(note);
    expect(board.nodes).toHaveLength(3);
    expect(board.nodes[2]).toMatchObject({ kind: "sticky", text: "Add a title", w: 2, h: 2 });
    expect(events.some((event) => event.type === "file_changed" && event.path === NAME)).toBe(true);
    const reply = events.filter((event) => event.type === "message" && event.role === "assistant").pop();
    expect(reply).toMatchObject({ text: expect.stringContaining("NEXT:") });
    expect(events[events.length - 1].type).toBe("completed");
  });

  it("tidying lines the shapes up and keeps every one of them", async () => {
    const board = JSON.parse((await run("Tidy this board: align the shapes")).note);
    expect(board.nodes.map((node: { id: string; col: number; row: number }) => [node.id, node.col, node.row])).toEqual([
      ["n1", 0, 0],
      ["n2", 4, 0],
    ]);
  });

  it("can be told to write a broken file, to rehearse the rollback", async () => {
    const { note } = await run("make it broken");
    expect(() => JSON.parse(note)).toThrow();
  });

  it("leaves notes alone when the task is not about one", async () => {
    expect((await run("Add a title", "no board here")).note).toBe(START);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/core/agent/__tests__/mockNotes.test.ts`
Expected: FAIL: `notes` is not a known option (type error) and the note is unchanged.

- [ ] **Step 3: Teach the mock**

In `src/core/agent/MockCodingAgent.ts`:

Add to `MockAgentOptions`:

```ts
  /**
   * Where notes are kept. With it, a task whose context names a board file
   * edits that note rather than the mock site.
   */
  notes?: { read(name: string): Promise<string | null>; write(name: string, content: string): Promise<boolean> };
```

In `sendTask`, pass the context through: change

```ts
    void this.run(session, task.text, task.mode ?? "build").finally(() => {
```

to

```ts
    void this.run(session, task.text, task.mode ?? "build", task.context).finally(() => {
```

Change the signature of `run` to `private async run(session: MockSession, text: string, mode: TaskMode, context?: string): Promise<void>` and, inside it, directly after the `if (/\berror\b/i.test(text)) { … return; }` block, add:

```ts
      const note = /The board is the file "([^"]+)"/.exec(context ?? "")?.[1];
      if (note && this.options.notes) {
        await this.editNote(session, turn, note, text);
        return;
      }
```

Add the method next to `run`:

```ts
  /**
   * The notes script: "tidy" lines the shapes up in rows, "broken" writes a
   * file that is not a board, anything else pins the request on as a sticky.
   */
  private async editNote(session: MockSession, turn: number, name: string, text: string): Promise<void> {
    const id = session.info.id;
    const notes = this.options.notes!;
    const tool = { id: `edit${turn}`, tool: "edit", title: `Edit ${name}` };
    this.emit(id, { type: "tool_started", ...tool });
    await this.step(session);

    const board = JSON.parse((await notes.read(name)) ?? "null") as {
      nodes: { id: string; col: number; row: number; w: number; h: number; [key: string]: unknown }[];
    } | null;
    if (!board) {
      this.emit(id, { type: "error", message: `Mock agent: ${name} is not there`, retryable: false });
      return;
    }

    let reply = "Added a sticky note with your request.";
    if (/\bbroken\b/i.test(text)) {
      await notes.write(name, "{ not a board");
    } else {
      if (/\btidy\b/i.test(text)) {
        // Four to a row, three rows apart: room for the default sizes and their arrows.
        board.nodes.forEach((node, index) => {
          node.col = Math.min((index % 4) * 4, 16 - node.w);
          node.row = Math.min(Math.floor(index / 4) * 3, 9 - node.h);
        });
        reply = "Lined the shapes up.";
      } else {
        board.nodes.push({ id: `m${turn}`, kind: "sticky", col: 0, row: 0, w: 2, h: 2, text: text.slice(0, 40) });
      }
      await notes.write(name, `${JSON.stringify(board, null, 2)}\n`);
    }

    this.emit(id, { type: "file_changed", path: name, additions: 1, deletions: 1 });
    this.emit(id, { type: "tool_finished", ...tool, ok: true });
    this.emit(id, {
      type: "message",
      id: `a${turn}`,
      role: "assistant",
      text: `${reply}\nNEXT: Tidy the board | Add a title | Connect the shapes`,
      streaming: false,
    });
    this.emit(id, { type: "completed", mode: "build" });
  }
```

- [ ] **Step 4: Run the mock's tests, old and new**

Run: `npx vitest run src/core/agent`
Expected: PASS, including the existing `agent.test.ts` (its tasks carry no board context, so nothing changed for them).

- [ ] **Step 5: Give the real mock the notes**

In `src/core/runtime.ts`, in `createAgent`, change

```ts
  if (agent.backend === "mock") return new MockCodingAgent();
```

to

```ts
  if (agent.backend === "mock") return new MockCodingAgent({ notes: { read: system.readNote, write: system.writeNote } });
```

- [ ] **Step 6: Check and commit**

Run: `npm run typecheck && npm test`
Expected: clean, all pass.

```bash
git add src/core/agent src/core/runtime.ts
git commit -m "Mock agent: a scripted task that edits a note"
```

---

### Task 7: Agent actions

**Files:**
- Modify: `src/modules/notes/contexts.ts`
- Modify: `src/modules/notes/__tests__/contexts.test.ts`

**Interfaces:**
- Consumes: `SessionState` from `src/core/agent/sessionState.ts`; `AgentAvailability`, `PermissionReply` from `src/core/agent/types.ts`.
- Produces:
  - `AgentOps { ask(): void; tidy(): void; send(task: string): void; retry(): void; stop(): void; respond(reply: PermissionReply, answer?: string): void; dismissError(): void; reconnect(): void; useMockAgent(): void; pickModel(): void; toggleDetails(): void; goHome(): void; say(title: string, detail?: string): void }`
  - `AgentViewState { availability: AgentAvailability | null; session: SessionState }`
  - `agentContext(agent: AgentViewState, ops: AgentOps): ActionContext | null`: non-null only while the assistant is working, waiting or in error.
  - `boardContext(view, ops, agent?: { state: AgentViewState; ops: AgentOps })`: with `agent`, the idle board also offers the assistant.

- [ ] **Step 1: Add the failing tests**

Append to `src/modules/notes/__tests__/contexts.test.ts` (and add `agentContext`, `type AgentOps`, `type AgentViewState` to its import from `../contexts`, and `import { EMPTY_SESSION, type SessionState } from "../../../core/agent/sessionState";` at the top):

```ts
const agentState = (session: Partial<SessionState> = {}, available = true): AgentViewState => ({
  availability: { available, detail: available ? "Mock agent" : "no server", models: [] },
  session: { ...EMPTY_SESSION, sessionId: "s", ...session },
});

describe("the board with the assistant", () => {
  it("offers Ask agent in the fourth slot and Tidy on the second page", () => {
    const ops = spies<AgentOps>();
    const context = boardContext(view(), spies<BoardOps>(), { state: agentState(), ops });
    expect(labels(context)).toEqual([
      "Add box", "Add text", "Add sticky", "Ask agent",
      "Add ellipse", "Tidy", "Undo", "Redo",
      "Rename", "Back to notes",
    ]);
    pick(context, "Tidy");
    expect(ops.tidy).toHaveBeenCalled();
  });

  it("has nothing to tidy on an empty board", () => {
    const context = boardContext(view({ board: emptyBoard() }), spies<BoardOps>(), { state: agentState(), ops: spies<AgentOps>() });
    expect(context.actions.find((a) => a.label === "Tidy")?.disabled).toBe(true);
  });

  it("leads with the assistant's own suggestions when it has some", () => {
    const ops = spies<AgentOps>();
    const context = boardContext(view(), spies<BoardOps>(), { state: agentState({ suggestions: ["Add a title"] }), ops });
    expect(labels(context).slice(0, 2)).toEqual(["Add a title", "Add box"]);
    pick(context, "Add a title");
    expect(ops.send).toHaveBeenCalledWith("Add a title");
  });

  it("offers a way back to the assistant when it is not available", () => {
    const context = boardContext(view(), spies<BoardOps>(), { state: agentState({}, false), ops: spies<AgentOps>() });
    expect(labels(context)).toContain("Try again");
    expect(labels(context)).toContain("Use mock agent");
    expect(labels(context)).not.toContain("Ask agent");
  });
});

describe("while the assistant has the board", () => {
  it("stays out of the way at rest and before the first connection", () => {
    expect(agentContext(agentState(), spies<AgentOps>())).toBeNull();
    expect(agentContext({ availability: null, session: EMPTY_SESSION }, spies<AgentOps>())).toBeNull();
  });

  it("working: Stop is in reach", () => {
    const context = agentContext(agentState({ status: "working" }), spies<AgentOps>());
    expect(context?.id).toBe("notes.agent.working");
    expect(labels(context!)).toEqual(["Status", "Stop", "Details", "Background"]);
  });

  it("waiting for permission: Allow, Always allow, Reject, Stop", () => {
    const ops = spies<AgentOps>();
    const context = agentContext(agentState({ status: "waiting" }), ops);
    expect(labels(context!)).toEqual(["Allow", "Always allow", "Reject", "Stop"]);
    pick(context!, "Allow");
    expect(ops.respond).toHaveBeenCalledWith("once");
  });

  it("error: Retry, Change model, Details, Dismiss", () => {
    const context = agentContext(agentState({ status: "error" }), spies<AgentOps>());
    expect(labels(context!)).toEqual(["Retry", "Change model", "Details", "Dismiss"]);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/modules/notes/__tests__/contexts.test.ts`
Expected: FAIL, `agentContext` is not exported.

- [ ] **Step 3: Extend `contexts.ts`**

Add the imports:

```ts
import type { SessionState } from "../../core/agent/sessionState";
import type { AgentAvailability, PermissionReply } from "../../core/agent/types";
```

Add after `ListOps`:

```ts
/** Everything an action that involves the assistant can do. */
export interface AgentOps {
  /** Moves to the prompt, to say what to change. */
  ask(): void;
  tidy(): void;
  /** Hands the assistant a task, with the board and the selection as context. */
  send(task: string): void;
  retry(): void;
  stop(): void;
  respond(reply: PermissionReply, answer?: string): void;
  dismissError(): void;
  reconnect(): void;
  useMockAgent(): void;
  pickModel(): void;
  toggleDetails(): void;
  goHome(): void;
  say(title: string, detail?: string): void;
}

export interface AgentViewState {
  /** null until the first connection attempt has finished. */
  availability: AgentAvailability | null;
  session: SessionState;
}
```

Change the signature of `boardContext` and its idle return. The signature becomes:

```ts
export function boardContext(view: BoardViewState, ops: BoardOps, agent?: { state: AgentViewState; ops: AgentOps }): ActionContext {
```

and the final `return { id: "notes.board", … }` becomes:

```ts
  const add = (id: string, label: string, icon: string, kind: NodeKind): ContextAction => ({ id, label, icon, execute: () => ops.place(kind) });
  const ready = agent?.state.availability?.available ?? false;
  const suggestions = ready ? agent!.state.session.suggestions : [];

  return {
    id: "notes.board",
    label: board.title,
    detail: board.nodes.length ? "Look at a shape to change it" : "Add a shape to begin",
    actions: [
      // The assistant's idea for what next leads; adding by hand stays within reach.
      ...suggestions.slice(0, 1).map((suggestion) => ({
        id: "suggestion-0",
        label: suggestion,
        icon: "sparkles",
        description: "Suggested by the assistant",
        execute: () => agent!.ops.send(suggestion),
      })),
      add("add-box", "Add box", "new", "box"),
      add("add-text", "Add text", "edit", "text"),
      add("add-sticky", "Add sticky", "pin", "sticky"),
      ...(ready ? [{ id: "ask", label: "Ask agent", icon: "sparkles", execute: agent!.ops.ask }] : []),
      add("add-ellipse", "Add ellipse", "new", "ellipse"),
      ...(ready
        ? [{ id: "tidy", label: "Tidy", icon: "fix", disabled: board.nodes.length === 0, description: "The assistant lines things up and fixes spelling", execute: agent!.ops.tidy }]
        : []),
      { id: "undo", label: "Undo", icon: "undo", disabled: view.undoable === 0, execute: ops.undo },
      { id: "redo", label: "Redo", icon: "run", disabled: view.redoable === 0, execute: ops.redo },
      { id: "rename", label: "Rename", icon: "edit", execute: () => ops.editText({ kind: "title" }) },
      { id: "close", label: "Back to notes", icon: "back", execute: ops.close },
      // The board works without the assistant; these bring it back.
      ...(agent && agent.state.availability && !ready
        ? [
            { id: "reconnect", label: "Try again", icon: "retry", description: agent.state.availability.detail, execute: agent.ops.reconnect },
            { id: "mock", label: "Use mock agent", icon: "sparkles", execute: agent.ops.useMockAgent },
          ]
        : []),
    ],
  };
```

Add at the end of the file:

```ts
/**
 * While the assistant is working on the board, waiting for an answer, or has
 * failed: its actions replace the board's, so Stop and Allow stay in reach.
 * Null at rest, which leaves the board to `boardContext`.
 */
export function agentContext(agent: AgentViewState, ops: AgentOps): ActionContext | null {
  const { session } = agent;
  if (!agent.availability?.available) return null;

  switch (session.status) {
    case "working":
      return {
        id: "notes.agent.working",
        label: "The assistant is working on the note",
        detail: session.lastTask?.text,
        actions: [
          { id: "status", label: "Status", icon: "info", execute: () => ops.say("The assistant is working on the note", session.lastTask?.text) },
          { id: "stop", label: "Stop", icon: "stop", execute: ops.stop },
          { id: "details", label: "Details", icon: "explain", execute: ops.toggleDetails },
          { id: "background", label: "Background", icon: "back", execute: ops.goHome },
        ],
      };

    case "waiting": {
      const request = session.request;
      if (request?.reason === "question") {
        return {
          id: "notes.agent.question",
          label: request.title,
          actions: [
            ...(request.options ?? []).slice(0, 3).map((option, index) => ({
              id: `answer-${index}`,
              label: option,
              execute: () => ops.respond("once", option),
            })),
            { id: "skip", label: "Skip", icon: "x", execute: () => ops.respond("reject") },
          ],
        };
      }
      return {
        id: "notes.agent.permission",
        label: "The assistant needs your OK",
        detail: request?.detail,
        actions: [
          { id: "allow", label: "Allow", icon: "permit", execute: () => ops.respond("once") },
          { id: "always", label: "Always allow", icon: "check", execute: () => ops.respond("always") },
          { id: "reject", label: "Reject", icon: "x", execute: () => ops.respond("reject") },
          { id: "stop", label: "Stop", icon: "stop", execute: ops.stop },
        ],
      };
    }

    case "error":
      return {
        id: "notes.agent.error",
        label: "The assistant ran into a problem",
        detail: session.error?.message,
        actions: [
          { id: "retry", label: "Retry", icon: "retry", disabled: !session.lastTask, execute: ops.retry },
          { id: "model", label: "Change model", icon: "model", execute: ops.pickModel },
          { id: "details", label: "Details", icon: "info", execute: () => ops.say("Agent error", session.error?.message) },
          { id: "dismiss", label: "Dismiss", icon: "x", execute: ops.dismissError },
        ],
      };

    default:
      return null;
  }
}
```

- [ ] **Step 4: Run all the notes tests**

Run: `npx vitest run src/modules/notes && npm run typecheck`
Expected: PASS. The Task 3 test "leads with adding shapes" still passes, because without `agent` the idle list is unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/modules/notes
git commit -m "Notes: actions for asking the assistant, and for while it works"
```

---

### Task 8: The assistant on the board

Verified in the browser preview with the mock agent, then once in the desktop app with OpenCode.

**Files:**
- Modify: `src/stores/agentStore.ts` (append)
- Modify: `src/core/runtime.ts` (after `notesStore`)
- Modify: `src/modules/notes/notesUi.ts`
- Modify: `src/modules/notes/BoardView.tsx`
- Modify: `README.md`

**Interfaces:**
- Consumes: `AgentController` and its `workspace` option; `createAgentStore`; `taskContext`, `TIDY_TASK`, `boardSituation`, `labelSituation`, `labelMove` (Task 5); `islandView` (Task 5); `agentContext`, `AgentOps` (Task 7); `Island`, `Sheet`, `ModelPicker` from `src/components/agent/`; `askMove` from `src/core/suggest/moves.ts`; `useSuggestions` from `src/hooks/useSuggestions.ts`; `SUGGESTION_INSTRUCTIONS` from `src/core/agent/suggestions.ts`.
- Produces: `useNotesAgentStore`, `notesAgentController`, `connectNotesAgent()`; in `notesUi.ts`: state fields `taskBase: Board | null`, `details: boolean`, `modelPicker: boolean`; `sendToAgent(task)`, `finishAgentTask()`, `agentOps: AgentOps`.

- [ ] **Step 1: Add the store**

Append to `src/stores/agentStore.ts`:

```ts
/** The Notes module's agent: a separate session that edits board files. */
export const useNotesAgentStore = createAgentStore();
```

- [ ] **Step 2: Add the controller**

In `src/core/runtime.ts`, extend the store import to `import { useAgentStore, useNotesAgentStore, useSceneAgentStore } from "../stores/agentStore";` and add after `notesStore`:

```ts
/** Where the notes are on disk; known once the Notes agent has connected. */
let notesFolder = "";

/**
 * The Notes module's agent: the same kind of agent in its own session,
 * working in the notes folder. It edits board files; BrainOS reads them back.
 */
export const notesAgentController = new AgentController({
  createAgent,
  getView: () => useNotesAgentStore.getState(),
  setView: (patch) => useNotesAgentStore.setState(patch),
  getPreferences: () => useSettings.getState().agent,
  report: reportProblem,
  // A browser has no notes folder; there only the mock agent can reach the notes.
  workspace: (projectsRoot) => ({ name: "Notes", path: notesFolder || projectsRoot }),
});

/** Connects the Notes agent, once it is known which folder it works in. */
export async function connectNotesAgent(): Promise<void> {
  notesFolder = await system.notesDir();
  await notesAgentController.connect();
}
```

- [ ] **Step 3: Add the agent operations to `notesUi.ts`**

Extend the imports:

```ts
import { SUGGESTION_INSTRUCTIONS } from "../../core/agent/suggestions";
import { connectNotesAgent, contextEngine, notesAgentController, notesStore } from "../../core/runtime";
import { system } from "../../core/system";
import { useNotesAgentStore } from "../../stores/agentStore";
import { useSettings } from "../../stores/settingsStore";
import { parseBoard } from "./board"; // add to the existing ./board import list
import { NODE_PREFIX, PROMPT_ID, type AgentOps, type BoardMode, type BoardOps, type ListOps, type NodeMenu } from "./contexts";
import { TIDY_TASK, taskContext } from "./situation";
```

Extend the state. Add to `NotesUi`:

```ts
  /** The board as it was when the assistant was given its task; null when it has none. */
  taskBase: Board | null;
  details: boolean;
  modelPicker: boolean;
```

and change `CLOSED` and the initial state:

```ts
const CLOSED = { open: null, history: null, mode: IDLE, menu: null, draft: "", taskBase: null };

export const useNotesUi = create<NotesUi>(() => ({ notes: [], details: false, modelPicker: false, ...CLOSED }));
```

Make `apply` refuse edits while the assistant has the board, so the file has one writer at a time. Its first lines become:

```ts
export function apply(edit: (board: Board) => Board): void {
  const { history, taskBase } = ui.getState();
  if (!history || taskBase) return;
```

Guard `undo` and `redo` in `boardOps` the same way: add `if (ui.getState().taskBase) return;` as the first line of each.

Add at the end of the file:

```ts
/** Gives the assistant a task about the open board, telling it what is selected. */
export async function sendToAgent(task: string): Promise<void> {
  const { open, history, taskBase } = ui.getState();
  const text = task.trim();
  if (!open || !history || taskBase || !text) return;
  const context = `${taskContext(open, history.present, selectedNode())}\n\n${SUGGESTION_INSTRUCTIONS}`;
  // From here on the task is the subject: show the agent's state, not the shape's actions.
  contextEngine.setEntity(null);
  ui.setState({ draft: "", menu: null, mode: IDLE, taskBase: history.present });
  // The assistant reads the file, so it must hold what is on screen.
  notesStore.save(open, history.present);
  const saved = await notesStore.flush();
  if (!saved || !(await notesAgentController.sendTask(text, "build", context))) ui.setState({ taskBase: null });
}

/**
 * The assistant's turn is over, however it ended: read the file back. A
 * valid board becomes one undo step; anything else is thrown away and the
 * board from before the task is written back.
 */
export async function finishAgentTask(): Promise<void> {
  const { open, history, taskBase } = ui.getState();
  if (!open || !history || !taskBase) return;
  const text = await system.readNote(open);
  const board = text === null ? "The note is no longer there" : parseBoard(text);
  if (ui.getState().open !== open) return; // the note was closed meanwhile

  if (typeof board === "string") {
    ui.setState({ taskBase: null });
    notesStore.save(open, taskBase);
    await notesStore.flush();
    return notify("The change could not be applied", `${board}. The note is as it was.`, "warning");
  }
  // An unchanged file is not an undo step.
  const changed = JSON.stringify(board) !== JSON.stringify(taskBase);
  ui.setState({ taskBase: null, history: changed ? commit(history, board) : history });
}

export const agentOps: AgentOps = {
  ask: () => inputEngine.dispatch({ type: "FOCUS", target: PROMPT_ID }, "system"),
  tidy: () => void sendToAgent(TIDY_TASK),
  send: (task) => void sendToAgent(task),
  retry: () => {
    // The retried task works on the board as it is now.
    const present = ui.getState().history?.present ?? null;
    ui.setState({ taskBase: present });
    void notesAgentController.retry().then((sent) => !sent && ui.setState({ taskBase: null }));
  },
  stop: () => void notesAgentController.stop(),
  respond: (reply, answer) => void notesAgentController.respond(reply, answer),
  dismissError: () => notesAgentController.dismissError(),
  reconnect: () => void connectNotesAgent(),
  useMockAgent: () => useSettings.getState().patch("agent", { backend: "mock" }),
  pickModel: () => ui.setState({ modelPicker: true }),
  toggleDetails: () => ui.setState((state) => ({ details: !state.details })),
  goHome: () => void inputEngine.dispatch({ type: "HOME" }, "system"),
  say: (title, detail) => notify(title, detail),
};
```

`closeNote` must not leave a task running against a closed note. Make it:

```ts
export async function closeNote(): Promise<void> {
  if (ui.getState().taskBase) await notesAgentController.stop();
  contextEngine.setEntity(null);
  ui.setState(CLOSED);
  await notesStore.flush();
  await refreshNotes();
}
```

- [ ] **Step 4: Put the assistant on the board**

In `src/modules/notes/BoardView.tsx`:

Extend the imports:

```tsx
import { ArrowUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type Dispatch, type PointerEvent, type RefObject, type SetStateAction } from "react";
import { Island } from "../../components/agent/Island";
import { ModelPicker } from "../../components/agent/ModelPicker";
import { Sheet } from "../../components/agent/Sheet";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { EMPTY_SESSION } from "../../core/agent/sessionState";
import { connectNotesAgent, contextEngine } from "../../core/runtime";
import { askMove } from "../../core/suggest/moves";
import { useSuggestions } from "../../hooks/useSuggestions";
import { useNotesAgentStore } from "../../stores/agentStore";
import { useSettings } from "../../stores/settingsStore";
import { CELL_PREFIX, EDGE_PREFIX, NODE_PREFIX, PROMPT_ID, agentContext, boardContext, edgeContext, nodeContext, type BoardViewState } from "./contexts";
import { islandView } from "./islandView";
import { agentOps, apply, boardOps, chooseCell, chooseNode, finishAgentTask, sendToAgent, useNotesUi } from "./notesUi";
import { boardSituation, labelMove, labelSituation } from "./situation";
```

Above `BoardView`, add:

```tsx
/** Starting points, offered until the assistant has suggestions of its own. */
const STARTERS = ["Draw a flowchart of my morning", "Add a title", "Make a pros and cons list"];

const ASK = askMove((text) => void sendToAgent(text));
const LABEL = labelMove((text) => {
  setDraft(text);
  boardOps.submitText();
});
```

Inside `BoardView`, after `const board = history.present;`, add:

```tsx
  const agent = useNotesAgentStore();
  const details = useNotesUi((s) => s.details);
  const modelPicker = useNotesUi((s) => s.modelPicker);
  const backend = useSettings((s) => s.agent.backend);
  const { session } = agent;
  const busy = session.status === "working" || session.status === "waiting";
  const ready = agent.availability?.available ?? false;
  const selected = entityId?.startsWith(NODE_PREFIX) ? (board.nodes.find((node) => node.id === entityId.slice(NODE_PREFIX.length)) ?? null) : null;
  const namingId = mode.kind === "typing" && mode.target.kind === "node" ? mode.target.id : null;
  const naming = namingId ? board.nodes.find((node) => node.id === namingId) : undefined;

  // Connect on arrival, and again when the settings switch to another agent.
  useEffect(() => {
    if (useNotesAgentStore.getState().connecting) return;
    void connectNotesAgent();
  }, [backend]);

  // When the assistant's turn ends, however it ends, take in what it wrote.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) void finishAgentTask();
    wasBusy.current = busy;
  }, [busy]);

  // What fits this board right now: labels while a shape is being named,
  // otherwise things to ask for. Until the model has answered, the
  // assistant's own follow-ups (or the starters) stand in.
  const ideas = useSuggestions(
    busy ? null : naming ? { text: labelSituation(board, naming), moves: [LABEL] } : ready ? { text: boardSituation(board, selected), moves: [ASK] } : null,
  );
  const chips = ideas.length
    ? ideas
    : mode.kind === "typing"
      ? []
      : (session.suggestions.length ? session.suggestions : STARTERS).map((label) => ({ label, run: () => void sendToAgent(label) }));

  const toggleDetails = useCallback((open: boolean) => useNotesUi.setState({ details: open }), []);
  const closePicker = useCallback(() => useNotesUi.setState({ modelPicker: false }), []);
```

Replace the `notes.board` provider with one that knows about the assistant, and add the provider for while it works:

```tsx
  const agentState = { availability: agent.availability, session };

  useContextProvider("notes.board", () => boardContext(view, boardOps, { state: agentState, ops: agentOps }), [history, mode, menu, agent]);
  // While the assistant has the board, Stop and Allow must stay in reach.
  useContextProvider("notes.agent", () => agentContext(agentState, agentOps), [agent], 20);
```

Replace the text field block at the bottom of the JSX (`{mode.kind === "typing" && ( … )}`) with the island, the prompt and the model picker:

```tsx
      {!modelPicker && (
        <Island
          id="notes.island"
          view={islandView({ agentAvailable: ready, session, title: board.title, selectedText: selected ? selected.text : null, nodeCount: board.nodes.length })}
          idle={islandView({ agentAvailable: ready, session: EMPTY_SESSION, title: board.title, selectedText: selected ? selected.text : null, nodeCount: board.nodes.length })}
          open={details}
          onToggle={toggleDetails}
        />
      )}

      {/* One field: text for a shape while typing, a request to the assistant otherwise. */}
      {!modelPicker && !busy && (mode.kind === "typing" || (ready && mode.kind === "idle")) && (
        <div className="absolute inset-x-0 bottom-[1.1rem] z-10 flex flex-col items-center gap-[0.7rem]">
          {!draft && chips.length > 0 && (
            <div className="flex flex-wrap justify-center gap-2">
              {chips.slice(0, 3).map((chip, index) => (
                <FocusButton key={chip.label} id={`notes.suggest.${index}`} label={chip.label} onSelect={chip.run} className="scene-chip" />
              ))}
            </div>
          )}
          <div className="flex w-[44rem] max-w-[90%] gap-2">
            <TextTarget
              id={PROMPT_ID}
              value={draft}
              onChange={setDraft}
              onSubmit={() => (mode.kind === "typing" ? boardOps.submitText() : void sendToAgent(draft))}
              placeholder={
                mode.kind === "typing"
                  ? mode.target.kind === "title"
                    ? "Name this note"
                    : "Type the text"
                  : selected
                    ? `Say what to do with ${selected.text ? `“${selected.text}”` : "this shape"}`
                    : "Say what to draw or change"
              }
              className="scene-prompt flex-1"
            />
            {mode.kind === "idle" && (
              <FocusButton
                id="notes.send"
                label="Send"
                icon={<ArrowUp />}
                disabled={!draft.trim()}
                onSelect={() => void sendToAgent(draft)}
                className="scene-chip !min-h-[3.6rem]"
              />
            )}
          </div>
        </div>
      )}

      {modelPicker && (
        <Sheet title="Assistant model" aside={agent.agentName} onClose={closePicker}>
          <ModelPicker idPrefix="notes.model" availability={agent.availability} onClose={closePicker} />
        </Sheet>
      )}
```

`Island` and `ModelPicker` take exactly these props (`ThreeDApp.tsx` passes the same ones); the model choice is shared by every module.

The shape provider must also stand down while the assistant is busy, so a selection made mid-task cannot hide Stop. In the `notes.shape` provider change the first guard to:

```tsx
      if (mode.kind !== "idle" || busy || !id) return null;
```

and add `busy` to its dependency list.

- [ ] **Step 5: Describe it in the README**

Replace the Notes paragraph added in Task 4 with:

```markdown
For the Notes module: nothing to install. Open Notes, choose **New note**,
then **Add box** and look at an empty spot on the board. Look at a shape to
move it, connect it, or change its text. With the coding agent available,
say what to draw ("flowchart of the gaze pipeline"), point at a shape and
say what to change, or choose **Tidy** to have the board lined up and its
spelling fixed. Every change by the assistant is one **Undo**. Notes are
kept in `~/BrainOS/notes`.
```

- [ ] **Step 6: Check and verify with the mock agent**

Run: `npm run typecheck && npm test`
Expected: clean, all pass.

Start the dev server (`npm run dev`). In Settings → Coding agent choose **Mock**. Then, in Notes, confirm each of these:

1. An open board shows the status island (the note's title, shape count), the prompt, and three starter chips.
2. Typing "Add a title" and Enter: the island shows the assistant working, the action bar shows Status · Stop · Details · Background, then a sticky reading "Add a title" appears and the island says "Done".
3. The chips now read "Tidy the board", "Add a title", "Connect the shapes". Choosing **Tidy** from the action bar's second page lines the shapes up in a row.
4. **Undo** takes back the tidy in one step; **Undo** again takes back the sticky.
5. Typing "make it broken": a warning "The change could not be applied" appears and the board is exactly as before. Reload the page: the note still opens.
6. Selecting a shape and typing a request: the prompt's placeholder names the shape, and the task runs.
7. While the mock is working, dragging a shape does not move it.
8. Without hands: **Add box**, look at a cell, **Edit text**, **Done**. In typing mode the action bar offers Done · Cancel.
9. Settings → Coding agent → OpenCode with no server running: the board still works, the prompt is hidden, and the action bar's last page offers **Try again** and **Use mock agent**.

- [ ] **Step 7: Verify once with the real agent (desktop)**

Run: `npm run app`, with OpenCode installed and a provider signed in.

1. Open Notes, create a note, and send "Draw a three-step flowchart: Capture, Filter, Decode".
2. Expected: three connected shapes appear, inside the grid, not overlapping. `~/BrainOS/notes/note-1.board.json` holds the same board.
3. Select "Filter" and send "make it red". Expected: only that shape changes.
4. **Undo** twice returns to the empty board, and the file on disk follows.

If the agent writes a board that `parseBoard` refuses, the warning names the reason; put that reason into the rules paragraph of `taskContext` in `situation.ts` as one more plain sentence, update its test, and try again.

- [ ] **Step 8: Commit**

```bash
git add -A src README.md
git commit -m "Notes: the assistant draws, corrects and tidies a board"
```

---

## Self-review

**Spec coverage**

| Spec section | Task |
|---|---|
| Demo module removed, console kept, docs updated | 4 (steps 7, 8) |
| Data: `Board`, grid, `parseBoard` | 1 |
| Module layout | 1, 3, 4, 5 (`notesUi.ts` added, see departures) |
| Note list: tiles, New note, Open, Rename, Duplicate, Delete | 3, 4 |
| Board screen: canvas, island, prompt, chips | 4 (canvas), 8 (island, prompt, chips) |
| Hands-free editing table, every row | 3 (actions), 4 (cells, connect, typing) |
| Mouse: click, drag, double-click, Delete | 4 |
| Placement targets only while placing or moving | 4 (`cells` is empty in other modes) |
| Agent: controller, context, Build, Correct, Tidy | 5, 7, 8 |
| Validate on reload, roll back, one undo step | 8 (`finishAgentTask`) |
| Board usable without the agent; Try again, Use mock agent | 7, 8 |
| Mock notes task | 6 |
| Persistence: commands, bridge, debounce, flush on leave | 2, 4 (`NotesApp` cleanup) |
| Errors: unreadable note, failed save, plain-word agent errors | 2, 3, 5 |
| Tests: board, contexts, situation, Rust | 1, 3, 5, 2 |

**Known limits, left as they are**

- A note opened in the browser preview cannot be edited by OpenCode, which works on the disk; the mock agent can. The desktop app has no such limit.
- Placement targets are the shape's top-left cell, so a 3 × 2 box is placed by looking at where its corner goes.
- More than 200 notes: `list_dir` stops at 200 entries.
