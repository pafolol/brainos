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
