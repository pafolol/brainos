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
    if (color !== undefined && !(typeof color === "string" && Object.prototype.hasOwnProperty.call(PALETTE, color))) return `Shape "${id}" has an unknown colour`;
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
  const next = change(edge);
  if (next === edge) return board;
  return { ...board, edges: board.edges.map((item) => (item === edge ? next : item)) };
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
  if (!Object.prototype.hasOwnProperty.call(PALETTE, color)) return board;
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
    if ((edge.label ?? "") === label) return edge;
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
