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
