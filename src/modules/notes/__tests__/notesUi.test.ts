import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_SESSION, type SessionState } from "../../../core/agent/sessionState";
import { SUGGESTION_INSTRUCTIONS } from "../../../core/agent/suggestions";
import { connectNotesAgent, contextEngine, notesAgentController, notesStore } from "../../../core/runtime";
import { useNotesAgentStore } from "../../../stores/agentStore";
import { notify } from "../../../stores/notificationStore";
import { addNode, emptyBoard, serializeBoard } from "../board";
import { agentOps, apply, boardOps, closeNote, ensureNotesAgent, finishAgentTask, openNote, sendToAgent, useNotesUi } from "../notesUi";

// The real notesUi.ts runs against fakes for what it reaches outside the module:
// the notes folder, the Notes agent and the notification toasts.
const fake = vi.hoisted(() => {
  const state = { files: {} as Record<string, string>, failWrites: false };
  const bridge = {
    listNotes: async () => Object.keys(state.files),
    readNote: async (name: string) => state.files[name] ?? null,
    writeNote: async (name: string, content: string) => (state.failWrites ? false : ((state.files[name] = content), true)),
    deleteNote: async (name: string) => delete state.files[name],
  };
  return { state, bridge };
});

vi.mock("../../../core/system", () => ({ system: fake.bridge }));
vi.mock("../../../stores/notificationStore", () => ({ notify: vi.fn() }));
vi.mock("../../../stores/settingsStore", () => ({ useSettings: { getState: () => ({ patch: () => undefined }) } }));
vi.mock("../../../core/runtime", async () => {
  const { NotesStore } = await import("../../../core/notes/NotesStore");
  const { useNotesAgentStore } = await import("../../../stores/agentStore");
  const { EMPTY_SESSION } = await import("../../../core/agent/sessionState");
  const session = (patch: Partial<SessionState>) => useNotesAgentStore.setState({ session: { ...useNotesAgentStore.getState().session, ...patch } });
  return {
    contextEngine: { setEntity: vi.fn(), getState: () => ({ entityId: null }) },
    connectNotesAgent: vi.fn(async () => undefined),
    notesStore: new NotesStore(fake.bridge, () => undefined),
    // Taking a task makes the session busy; stopping ends the turn, as the real controller does.
    notesAgentController: {
      sendTask: vi.fn(async (text: string) => (session({ ...EMPTY_SESSION, status: "working", lastTask: { text, mode: "build" } }), true)),
      stop: vi.fn(async () => session({ status: "idle" })),
      dismissError: vi.fn(() => session({ status: "idle", error: null })),
      respond: vi.fn(),
    },
  };
});

const NAME = "note-1.board.json";
const BASE = addNode(emptyBoard("Plan"), "box", 0, 0, "a");
const CHANGED = addNode(BASE, "box", 6, 0, "b");

/** What the agent's turn looks like from outside: the session going busy, then idle (or failing). */
const setSession = (patch: Partial<SessionState>) =>
  useNotesAgentStore.setState({ session: { ...useNotesAgentStore.getState().session, ...patch } });

const present = () => useNotesUi.getState().history!.present;
const undoSteps = () => useNotesUi.getState().history!.past.length;
const onDisk = () => fake.state.files[NAME];

/** The agent has the task; `file` is what it wrote while working. */
async function taskInFlight(file?: string): Promise<void> {
  await sendToAgent("do it");
  if (file !== undefined) fake.state.files[NAME] = file;
}

beforeEach(async () => {
  vi.clearAllMocks();
  fake.state.files = { [NAME]: serializeBoard(BASE) };
  fake.state.failWrites = false;
  useNotesUi.setState({ open: null, history: null, taskBase: null, taskNote: null, draft: "", mode: { kind: "idle" }, menu: null });
  useNotesAgentStore.setState({ session: EMPTY_SESSION, availability: null, connecting: false });
  await openNote(NAME);
});

afterEach(async () => {
  fake.state.failWrites = false;
  await notesStore.remove(NAME); // drops a save that failed and is still waiting
});

describe("a task that ends with a valid, changed file", () => {
  it("is one undo step, and the board is the user's again", async () => {
    await taskInFlight(serializeBoard(CHANGED));
    expect(useNotesUi.getState().taskBase).toEqual(BASE);
    expect(notesAgentController.sendTask).toHaveBeenCalledWith("do it", "build", expect.stringContaining(`The board is the file "${NAME}"`));

    setSession({ status: "idle" });
    await finishAgentTask();

    expect(present()).toEqual(CHANGED);
    expect(undoSteps()).toBe(1);
    expect(useNotesUi.getState().taskBase).toBeNull();
    boardOps.undo();
    expect(present()).toEqual(BASE);
    expect(notify).not.toHaveBeenCalled();
  });

  it("is told what the board holds when the task is sent, and the file holds it too", async () => {
    await sendToAgent("do it");
    const context = vi.mocked(notesAgentController.sendTask).mock.calls[0][2]!;
    expect(context).toContain(JSON.stringify(BASE));
    expect(context).toContain(SUGGESTION_INSTRUCTIONS);
    expect(JSON.parse(onDisk())).toEqual(BASE);
  });
});

describe("a task that ends with a file that is not a board", () => {
  it("is not shown: the board from before is written back, with a warning", async () => {
    await taskInFlight("{ broken");
    setSession({ status: "idle" });
    await finishAgentTask();

    expect(present()).toEqual(BASE);
    expect(undoSteps()).toBe(0);
    expect(JSON.parse(onDisk())).toEqual(BASE);
    expect(notify).toHaveBeenCalledWith("The change could not be applied", expect.stringContaining("The note is as it was"), "warning");
    expect(useNotesUi.getState().taskBase).toBeNull();
  });

  it("also covers a turn that failed", async () => {
    await taskInFlight("{ broken");
    setSession({ status: "error", error: { message: "boom", retryable: true } });
    await finishAgentTask();
    expect(JSON.parse(onDisk())).toEqual(BASE);
    expect(useNotesUi.getState().taskBase).toBeNull();
  });
});

describe("a task that changes nothing", () => {
  it("adds no undo step", async () => {
    await taskInFlight();
    const before = useNotesUi.getState().history;
    setSession({ status: "idle" });
    await finishAgentTask();

    expect(useNotesUi.getState().history).toBe(before);
    expect(undoSteps()).toBe(0);
    expect(useNotesUi.getState().taskBase).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("while the assistant has the board", () => {
  it("refuses manual edits, undo and redo, and takes them again afterwards", async () => {
    apply((board) => addNode(board, "box", 3, 3, "mine"));
    expect(undoSteps()).toBe(1);
    const mine = present();

    await taskInFlight();
    apply((board) => addNode(board, "box", 9, 3, "late"));
    boardOps.undo();
    expect(present()).toBe(mine);
    expect(undoSteps()).toBe(1);

    setSession({ status: "idle" });
    await finishAgentTask();
    boardOps.undo();
    expect(undoSteps()).toBe(0);
  });

  it("takes only one task at a time", async () => {
    await taskInFlight();
    await sendToAgent("another");
    expect(notesAgentController.sendTask).toHaveBeenCalledTimes(1);
  });
});

describe("closing the note in the middle of a task", () => {
  it("stops the assistant and takes in what it wrote before closing", async () => {
    await taskInFlight(serializeBoard(CHANGED));
    await closeNote();

    expect(notesAgentController.stop).toHaveBeenCalled();
    expect(useNotesUi.getState()).toMatchObject({ open: null, history: null, taskBase: null });
    expect(JSON.parse(onDisk())).toEqual(CHANGED);
    await openNote(NAME);
    expect(present()).toEqual(CHANGED);
  });

  it("puts the board from before back when what it wrote is not a board", async () => {
    await taskInFlight("{ broken");
    await closeNote();

    expect(notesAgentController.stop).toHaveBeenCalled();
    expect(JSON.parse(onDisk())).toEqual(BASE);
    expect(notify).toHaveBeenCalledWith("The change could not be applied", expect.any(String), "warning");
    expect(useNotesUi.getState()).toMatchObject({ open: null, taskBase: null });
  });
});

describe("retrying a failed task", () => {
  it("goes through the whole send path again, with the board and the instructions", async () => {
    await taskInFlight();
    setSession({ status: "error", error: { message: "boom", retryable: true } });
    await finishAgentTask();

    agentOps.retry();
    await vi.waitFor(() => expect(notesAgentController.sendTask).toHaveBeenCalledTimes(2));

    expect(notesAgentController.dismissError).toHaveBeenCalled();
    const [text, mode, context] = vi.mocked(notesAgentController.sendTask).mock.calls[1];
    expect([text, mode]).toEqual(["do it", "build"]);
    expect(context).toContain(`The board is the file "${NAME}"`);
    expect(context).toContain(JSON.stringify(BASE));
    expect(context).toContain(SUGGESTION_INSTRUCTIONS);
    expect(useNotesUi.getState().taskBase).toEqual(BASE);
  });
});

describe("a task that cannot start", () => {
  it("gives the typed request back when the board could not be saved first", async () => {
    fake.state.failWrites = true;
    useNotesUi.setState({ draft: "draw a cat" });
    await sendToAgent("draw a cat");

    expect(notesAgentController.sendTask).not.toHaveBeenCalled();
    expect(useNotesUi.getState()).toMatchObject({ draft: "draw a cat", taskBase: null });
  });

  it("does not put a chip's words in the field", async () => {
    fake.state.failWrites = true;
    await sendToAgent("a suggestion");
    expect(useNotesUi.getState().draft).toBe("");
  });
});

describe("follow-ups belong to the note they were made for", () => {
  it("records which note the last task was for", async () => {
    expect(useNotesUi.getState().taskNote).toBeNull();
    await sendToAgent("do it");
    expect(useNotesUi.getState().taskNote).toBe(NAME);
    await closeNote();
    expect(useNotesUi.getState().taskNote).toBe(NAME);
  });
});

describe("connecting the assistant", () => {
  it("connects once, on first use only", () => {
    ensureNotesAgent();
    expect(connectNotesAgent).toHaveBeenCalledTimes(1);
    useNotesAgentStore.setState({ connecting: true });
    ensureNotesAgent();
    useNotesAgentStore.setState({ connecting: false, availability: { available: true, detail: "", models: [] } });
    ensureNotesAgent();
    expect(connectNotesAgent).toHaveBeenCalledTimes(1);
  });

  it("a reconnect that sweeps the session away under a task still ends the turn", async () => {
    await taskInFlight(serializeBoard(CHANGED));
    useNotesAgentStore.setState({ session: EMPTY_SESSION });
    await finishAgentTask();
    expect(present()).toEqual(CHANGED);
    expect(useNotesUi.getState().taskBase).toBeNull();
    expect(contextEngine.setEntity).toHaveBeenCalled();
  });
});
