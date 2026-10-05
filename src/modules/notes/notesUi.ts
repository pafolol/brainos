import { create } from "zustand";
import { SUGGESTION_INSTRUCTIONS } from "../../core/agent/suggestions";
import { inputEngine } from "../../core/input/InputEngine";
import type { NoteSummary } from "../../core/notes/NotesStore";
import { connectNotesAgent, contextEngine, notesAgentController, notesStore } from "../../core/runtime";
import { system } from "../../core/system";
import { useNotesAgentStore } from "../../stores/agentStore";
import { notify } from "../../stores/notificationStore";
import { useSettings } from "../../stores/settingsStore";
import {
  addNode,
  commit,
  connect,
  deleteNode,
  disconnect,
  duplicateNode,
  moveNode,
  parseBoard,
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
import { NODE_PREFIX, PROMPT_ID, type AgentOps, type BoardMode, type BoardOps, type ListOps, type NodeMenu } from "./contexts";
import { TIDY_TASK, taskContext } from "./situation";

interface NotesUi {
  notes: NoteSummary[];
  /** File name of the note on screen; null shows the list. */
  open: string | null;
  history: History | null;
  mode: BoardMode;
  menu: NodeMenu | null;
  /** What is in the text field. */
  draft: string;
  /** The board as it was when the assistant was given its task; null when it has none. */
  taskBase: Board | null;
  /** The note the assistant was last given a task about: its follow-up suggestions belong to that note only. */
  taskNote: string | null;
  details: boolean;
  modelPicker: boolean;
}

const IDLE: BoardMode = { kind: "idle" };
const CLOSED = { open: null, history: null, mode: IDLE, menu: null, draft: "", taskBase: null };

export const useNotesUi = create<NotesUi>(() => ({ notes: [], details: false, modelPicker: false, taskNote: null, ...CLOSED }));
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
  // A task in flight is ended and checked while the note is still open, so a half-written file is rolled back.
  if (ui.getState().taskBase) {
    await notesAgentController.stop();
    await finishAgentTask();
  }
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
  const { history, taskBase } = ui.getState();
  if (!history || taskBase) return;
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
    if (ui.getState().taskBase) return;
    const { history } = ui.getState();
    if (history && history.past.length) setHistory(undo(history));
  },
  redo: () => {
    if (ui.getState().taskBase) return;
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

/** Set from the moment a task is claimed until the agent has taken it, so the watch below leaves it alone. */
let starting = false;

/** Gives the assistant a task about the open board, telling it what is selected. */
export async function sendToAgent(task: string): Promise<void> {
  const { open, history, taskBase } = ui.getState();
  const text = task.trim();
  if (!open || !history || taskBase || starting || !text) return;
  const base = history.present;
  // What was typed comes back if the task never starts, so it can be sent again.
  const typed = ui.getState().draft.trim() === text;
  const context = `${taskContext(open, base, selectedNode())}\n\n${SUGGESTION_INSTRUCTIONS}`;
  starting = true;
  try {
    // From here on the task is the subject: show the agent's state, not the shape's actions.
    contextEngine.setEntity(null);
    ui.setState({ draft: "", menu: null, mode: IDLE, taskBase: base, taskNote: open });
    // The assistant reads the file, so it must hold what is on screen.
    notesStore.save(open, base);
    const saved = await notesStore.flush();
    // The note may have been closed while that was written; then there is no task.
    const mine = () => ui.getState().open === open && ui.getState().taskBase === base;
    if (!mine()) return;
    if (!saved || !(await notesAgentController.sendTask(text, "build", context))) {
      if (mine()) ui.setState({ taskBase: null, ...(typed && !ui.getState().draft ? { draft: text } : {}) });
    } else if (!mine()) {
      // Closed while the agent was taking the task: call it off.
      void notesAgentController.stop();
    }
  } finally {
    starting = false;
  }
}

/**
 * The assistant's turn is over, however it ended: read the file back. A
 * valid board becomes one undo step; anything else is thrown away and the
 * board from before the task is written back.
 */
export function finishAgentTask(): Promise<void> {
  // One at a time: the watch below and a closing note may both ask.
  finishing ??= readBack().finally(() => (finishing = null));
  return finishing;
}

let finishing: Promise<void> | null = null;

async function readBack(): Promise<void> {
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

const isBusy = (status: string) => status === "working" || status === "waiting";

// When the assistant's turn ends, however it ends, take in what it wrote. This lives
// here, not in the view: the user may have left the board while the assistant worked.
let wasBusy = false;
useNotesAgentStore.subscribe((state) => {
  const busy = isBusy(state.session.status);
  // Also when a reconnect has swept the session away under a task.
  if ((wasBusy && !busy) || (!busy && !starting && ui.getState().taskBase)) void finishAgentTask();
  wasBusy = busy;
});

/** Connects the assistant on first use; a change of settings reconnects it (see the runtime). */
export function ensureNotesAgent(): void {
  const { connecting, availability } = useNotesAgentStore.getState();
  if (availability === null && !connecting) void connectNotesAgent();
}

export const agentOps: AgentOps = {
  ask: () => inputEngine.dispatch({ type: "FOCUS", target: PROMPT_ID }, "system"),
  tidy: () => void sendToAgent(TIDY_TASK),
  send: (task) => void sendToAgent(task),
  retry: () => {
    const text = useNotesAgentStore.getState().session.lastTask?.text;
    notesAgentController.dismissError();
    // As a new task: the board is saved again and the assistant told what is on it.
    if (text) void finishAgentTask().then(() => sendToAgent(text));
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
