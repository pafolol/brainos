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
      ? `The user is pointing at the ${selected.kind} ${JSON.stringify(selected.text || selected.id)} (id ${selected.id}). "It" means that shape.`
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

/** How many notes the suggestions are told about. */
const NOTES_LISTED = 40;

/** The list of notes, for the suggestion model. */
export function listSituation(notes: { name: string; title: string; nodes: number; error?: string }[]): string {
  const readable = notes.filter((note) => !note.error).slice(0, NOTES_LISTED);
  return [
    "Module: Notes, the list of the user's notes. A note is a board of text, shapes and arrows.",
    readable.length
      ? `Notes: ${readable.map((note) => `${note.name} "${note.title}" (${note.nodes} shapes)`).join("; ")}`
      : "There are no notes yet.",
    "Suggest which note to open, or starting a new one, going by what the user has been doing.",
  ].join("\n");
}

export function listMoves(notes: { name: string; error?: string }[], ops: { open(name: string): void; create(): void }): Move[] {
  return [
    {
      id: "open_note",
      describe: "opens a note; arg is its file name exactly as listed",
      accepts: (arg) => notes.some((note) => note.name === arg && !note.error),
      run: ops.open,
    },
    {
      id: "new_note",
      describe: "starts an empty note; arg is ignored, pass an empty string",
      accepts: () => true,
      run: () => ops.create(),
    },
  ];
}
