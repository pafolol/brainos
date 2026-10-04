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
    // A title starts empty (the field says "Name this note"); a shape's text or an arrow's label is edited in place.
    const current =
      target.kind === "node"
        ? board.nodes.find((node) => node.id === target.id)?.text
        : target.kind === "edge"
          ? board.edges.find((edge) => edge.id === target.id)?.label
          : "";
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
