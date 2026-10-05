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

  it("loads and lists the board of a failed save, not the stale copy on disk", async () => {
    const bridge = fakeBridge({ "a.board.json": serializeBoard(emptyBoard("old")) });
    const store = new NotesStore(bridge, vi.fn());
    bridge.failWrites = true;
    store.save("a.board.json", addNode(emptyBoard("kept"), "box", 0, 0));
    expect(await store.flush()).toBe(false);
    expect(await store.load("a.board.json")).toMatchObject({ title: "kept", nodes: [{ kind: "box" }] });
    expect(await store.list()).toEqual([{ name: "a.board.json", title: "kept", nodes: 1 }]);
    bridge.failWrites = false;
    await store.flush();
    expect(await store.load("a.board.json")).toMatchObject({ title: "kept" });
  });

  it("saves two notes edited within the delay, each with its own board", async () => {
    const bridge = fakeBridge();
    const store = new NotesStore(bridge);
    store.save("a.board.json", emptyBoard("A"));
    store.save("b.board.json", emptyBoard("B"));
    await vi.advanceTimersByTimeAsync(400);
    expect(JSON.parse(bridge.files["a.board.json"]).title).toBe("A");
    expect(JSON.parse(bridge.files["b.board.json"]).title).toBe("B");
  });

  it("keeps a note whose save failed when another note is saved", async () => {
    const bridge = fakeBridge();
    const store = new NotesStore(bridge, vi.fn());
    bridge.failWrites = true;
    store.save("a.board.json", emptyBoard("A"));
    expect(await store.flush()).toBe(false);
    store.save("b.board.json", emptyBoard("B"));
    await vi.advanceTimersByTimeAsync(400);
    expect(bridge.files).toEqual({});
    bridge.failWrites = false;
    expect(await store.flush()).toBe(true);
    expect(JSON.parse(bridge.files["a.board.json"]).title).toBe("A");
    expect(JSON.parse(bridge.files["b.board.json"]).title).toBe("B");
  });

  it("never creates over a note the listing does not show", async () => {
    const bridge = fakeBridge({ "note-1.board.json": serializeBoard(emptyBoard("Mine")) });
    bridge.listNotes = async () => [];
    const store = new NotesStore(bridge);
    expect(await store.create("New")).toBe("note-2.board.json");
    expect(JSON.parse(bridge.files["note-1.board.json"]).title).toBe("Mine");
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
