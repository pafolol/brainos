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
async function run(
  text: string,
  context: string | undefined = CONTEXT,
  files: Record<string, string> = { [NAME]: START },
) {
  const agent = new MockCodingAgent({
    stepMs: 0,
    notes: { read: async (name) => files[name] ?? null, write: async (name, content) => ((files[name] = content), true) },
  });
  const events: AgentEvent[] = [];
  const done = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the turn never ended")), 1000);
    agent.subscribe((event) => {
      events.push(event);
      if (event.type === "completed" || event.type === "error") {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  const session = await agent.startSession({ name: "Notes", path: "/mock/notes" });
  await agent.sendTask(session.id, { text, context });
  await done;
  return { note: files[NAME], events };
}

/** Ids are unique and every shape sits inside the 16 x 9 grid. */
function expectValid(note: string) {
  const nodes: { id: string; col: number; row: number; w: number; h: number }[] = JSON.parse(note).nodes;
  expect(new Set(nodes.map((node) => node.id)).size).toBe(nodes.length);
  for (const { col, row, w, h } of nodes) {
    expect(col).toBeGreaterThanOrEqual(0);
    expect(row).toBeGreaterThanOrEqual(0);
    expect(col + w).toBeLessThanOrEqual(16);
    expect(row + h).toBeLessThanOrEqual(9);
  }
}

describe("mock agent on a note", () => {
  it("adds a sticky carrying the request, and offers follow-ups", async () => {
    const { note, events } = await run("Add a title");
    const board = JSON.parse(note);
    expectValid(note);
    expect(board.nodes).toHaveLength(3);
    expect(board.nodes[2]).toMatchObject({ kind: "sticky", text: "Add a title", w: 2, h: 2 });
    expect(events.some((event) => event.type === "file_changed" && event.path === NAME)).toBe(true);
    const reply = events.filter((event) => event.type === "message" && event.role === "assistant").pop();
    expect(reply).toMatchObject({ text: expect.stringContaining("NEXT:") });
    expect(events[events.length - 1].type).toBe("completed");
  });

  it("tidying lines the shapes up and keeps every one of them", async () => {
    const { note } = await run("Tidy this board: align the shapes");
    expectValid(note);
    const board = JSON.parse(note);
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

  it("keeps ids unique when a fresh agent adds to a note that already has its sticky", async () => {
    const files = { [NAME]: START };
    await run("Add a title", CONTEXT, files);
    await run("Add a subtitle", CONTEXT, files);
    expect(JSON.parse(files[NAME]).nodes).toHaveLength(4);
    expectValid(files[NAME]);
  });

  it("ends the turn with an error when the note is not JSON", async () => {
    const { events } = await run("Add a title", CONTEXT, { [NAME]: "{ not a board" });
    expect(events[events.length - 1].type).toBe("error");
    expect(events.some((event) => event.type === "tool_finished" && !event.ok)).toBe(true);
  });

  it("ends the turn with an error when the note has no shapes", async () => {
    const { events } = await run("Tidy up", CONTEXT, { [NAME]: "{}" });
    expect(events[events.length - 1].type).toBe("error");
  });
});
