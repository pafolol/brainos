import { describe, expect, it } from "vitest";
import { EMPTY_SESSION, type SessionState, type TimelineItem } from "../../../core/agent/sessionState";
import { friendlyError, friendlyStep, islandView, plainReply, type IslandInput } from "../islandView";

const user: TimelineItem = { kind: "message", id: "u", role: "user", text: "make it red", streaming: false };
const tool = (id: string, name: string, state: "running" | "done" = "done"): TimelineItem => ({
  kind: "tool",
  id,
  tool: name,
  title: name,
  state,
});
const reply = (text: string, streaming = false): TimelineItem => ({ kind: "message", id: "a", role: "assistant", text, streaming });

function input(session: Partial<SessionState> = {}, extra: Partial<IslandInput> = {}): IslandInput {
  return {
    blenderConnected: true,
    blenderConnecting: false,
    agentAvailable: true,
    session: { ...EMPTY_SESSION, sessionId: "s", ...session },
    selectedName: null,
    objectCount: 3,
    ...extra,
  };
}

const working = (timeline: TimelineItem[]) =>
  islandView(input({ status: "working", timeline, lastTask: { text: "make it red", mode: "build" } }));

describe("plain language", () => {
  it("never shows a tool name", () => {
    expect(friendlyStep(tool("1", "blender_get_scene_info"))).toBe("Looking at the scene");
    expect(friendlyStep(tool("2", "blender_get_viewport_screenshot"))).toBe("Looking at the scene");
    expect(friendlyStep(tool("3", "blender_execute_blender_code"))).toBe("Making the change");
    expect(friendlyStep(tool("4", "blender_download_polyhaven_asset"))).toBe("Fetching a model or texture");
    expect(friendlyStep(tool("5", "something_unknown"))).toBe("Working in Blender");
    expect(friendlyStep({ kind: "thinking", id: "t", text: "..." })).toBe("Thinking it through");
    expect(friendlyStep(user)).toBeNull();
  });

  it("turns provider errors into something to do", () => {
    expect(friendlyError("The 'gpt-5.4-mini' model is not supported when using Codex")).toMatch(/Change model/);
    expect(friendlyError("An active OpenCode Go subscription is required")).toMatch(/Change model/);
    expect(friendlyError("fetch failed")).toMatch(/Couldn't reach the assistant/);
    expect(friendlyError("weird internal thing 0x12")).toMatch(/Something went wrong/);
    expect(friendlyError(undefined)).toMatch(/Something went wrong/);
  });

  it("strips markdown from the reply and keeps it short", () => {
    expect(plainReply("`Cube` is now **bright red**.")).toBe("Cube is now bright red.");
    const long = plainReply(`I changed the material of the cube to a glossy red finish. ${"Then I checked the result in the viewport and it looks right. ".repeat(4)}`);
    expect(long.length).toBeLessThanOrEqual(111);
    expect(long.endsWith(".") || long.endsWith("…")).toBe(true);
  });
});

describe("island states", () => {
  it("says when Blender is closed, and when it is starting", () => {
    expect(islandView(input({}, { blenderConnected: false }))).toMatchObject({ kind: "offline", title: "Blender isn't open" });
    expect(islandView(input({}, { blenderConnected: false, blenderConnecting: true }))).toMatchObject({
      kind: "working",
      title: "Opening Blender",
    });
    expect(islandView(input({}, { agentAvailable: false })).title).toBe("The assistant isn't available");
  });

  it("rests on what is selected", () => {
    expect(islandView(input())).toMatchObject({ kind: "idle", title: "Ready" });
    expect(islandView(input()).detail).toContain("3 objects");
    expect(islandView(input({}, { selectedName: "Cube" })).title).toBe("Cube selected");
  });

  it("moves the progress bar forward as real steps happen", () => {
    const start = working([user]);
    const looking = working([user, tool("1", "blender_get_scene_info", "running")]);
    const changing = working([user, tool("1", "blender_get_scene_info"), tool("2", "blender_execute_blender_code", "running")]);
    const checking = working([user, tool("1", "blender_get_scene_info"), tool("2", "blender_execute_blender_code")]);
    const wrapping = working([user, tool("1", "blender_get_scene_info"), tool("2", "blender_execute_blender_code"), reply("The cube is", true)]);

    expect(start).toMatchObject({ kind: "working", title: "Getting started" });
    expect(looking.title).toBe("Looking at the scene");
    expect(changing.title).toBe("Making the change");
    expect(checking.title).toBe("Checking the result");
    expect(wrapping.title).toBe("Almost done");

    const progress = [start, looking, changing, checking, wrapping].map((v) => v.progress as number);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
    expect(progress[0]).toBeLessThan(0.2);
    expect(progress[4]).toBeGreaterThan(0.9);
    expect(Math.max(...progress)).toBeLessThan(1);
    expect(start.detail).toBe("make it red");
  });

  it("lists the steps of the current task only, without repeats", () => {
    const earlier: TimelineItem[] = [{ ...user, id: "u0" }, tool("0", "blender_download_polyhaven_asset"), reply("ok")];
    const view = working([
      ...earlier,
      user,
      tool("1", "blender_get_scene_info"),
      tool("2", "blender_get_object_info"),
      tool("3", "blender_execute_blender_code", "running"),
    ]);
    expect(view.steps).toEqual(["Looking at the scene", "Making the change"]);
  });

  it("announces the result in the agent's own words", () => {
    const view = islandView(input({ status: "answered", timeline: [user, tool("1", "x"), reply("`Cube` is now bright red.")] }));
    expect(view).toMatchObject({ kind: "done", title: "Done", detail: "Cube is now bright red." });
  });

  it("asks for an OK in plain words", () => {
    const view = islandView(
      input({ status: "waiting", request: { requestId: "p", reason: "permission", title: "Run a command?", detail: "rm -rf" } }),
    );
    expect(view).toMatchObject({ kind: "waiting", title: "Needs your OK" });
    expect(view.detail).not.toContain("rm -rf");
  });

  it("explains a failure without the raw error", () => {
    const view = islandView(input({ status: "error", error: { message: "APIError 426: free tier requires OpenCode 1.18.0", retryable: false } }));
    expect(view).toMatchObject({ kind: "error", title: "That didn't work" });
    expect(view.detail).not.toContain("426");
  });
});
