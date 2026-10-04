// src/modules/notes/__tests__/contexts.test.ts
import { describe, expect, it, vi } from "vitest";
import { addNode, connect, emptyBoard, type Board } from "../board";
import { EMPTY_SESSION, type SessionState } from "../../../core/agent/sessionState";
import {
  agentContext,
  boardContext,
  edgeContext,
  listContext,
  nodeContext,
  noteContext,
  type AgentOps,
  type AgentViewState,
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
