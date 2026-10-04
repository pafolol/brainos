import { describe, expect, it } from "vitest";
import { EMPTY_SESSION, type SessionState, type TimelineItem } from "../../../core/agent/sessionState";
import { codeIslandView, friendlyStep, type CodeIslandInput } from "../islandView";

const user: TimelineItem = { kind: "message", id: "u", role: "user", text: "Change the heading", streaming: false };
const tool = (id: string, name: string, state: "running" | "done" = "done"): TimelineItem => ({
  kind: "tool",
  id,
  tool: name,
  title: `${name} index.html`,
  state,
});
const reply = (text: string): TimelineItem => ({ kind: "message", id: "a", role: "assistant", text, streaming: false });
const changes = { "index.html": { path: "index.html", additions: 1, deletions: 1 } };

function input(session: Partial<SessionState> = {}, extra: Partial<CodeIslandInput> = {}): CodeIslandInput {
  return {
    connecting: false,
    agentAvailable: true,
    projectName: "hello-site",
    session: { ...EMPTY_SESSION, sessionId: "s", ...session },
    selectedLabel: null,
    ...extra,
  };
}

describe("Code island wording", () => {
  it("describes coding tools without naming them", () => {
    expect(friendlyStep(tool("1", "read"))).toBe("Reading the page");
    expect(friendlyStep(tool("2", "apply_patch"))).toBe("Making the change");
    expect(friendlyStep(tool("3", "edit"))).toBe("Making the change");
    expect(friendlyStep(tool("4", "grep"))).toBe("Looking through the project");
    expect(friendlyStep({ kind: "command", id: "c", command: "git diff", output: "", state: "done", exitCode: 0 })).toBe("Running a step");
    expect(friendlyStep({ kind: "test", id: "t", command: "npm test", state: "passed", summary: "", output: "" })).toBe(
      "Checking it still works",
    );
  });

  it("covers the states before work can start", () => {
    expect(codeIslandView(input({}, { connecting: true })).title).toBe("Connecting to the assistant");
    expect(codeIslandView(input({}, { agentAvailable: false }))).toMatchObject({ kind: "offline", title: "The assistant isn't available" });
    expect(codeIslandView(input({}, { projectName: null })).title).toBe("Choose a project");
  });

  it("rests on what is selected or on the project", () => {
    expect(codeIslandView(input())).toMatchObject({ kind: "idle", title: "Ready" });
    expect(codeIslandView(input({}, { selectedLabel: "Heading “Hello World”" })).title).toBe("Heading “Hello World” selected");
  });

  it("shows plain steps and progress while working", () => {
    const view = codeIslandView(
      input({
        status: "working",
        lastTask: { text: "Change the heading", mode: "build" },
        timeline: [user, tool("1", "grep"), tool("2", "read"), tool("3", "apply_patch", "running")],
      }),
    );
    expect(view).toMatchObject({ kind: "working", title: "Making the change", detail: "Change the heading" });
    expect(view.steps).toEqual(["Looking through the project", "Reading the page", "Making the change"]);
    expect(view.progress).toBeGreaterThan(0.3);
    expect(view.progress).toBeLessThan(0.9);
    expect(JSON.stringify(view)).not.toMatch(/apply_patch|grep|index\.html/);
  });

  it("announces the result, then rests on what needs a decision", () => {
    const done = { status: "changed" as const, changes, timeline: [user, tool("1", "edit"), reply("Updated the heading in `index.html` to `BrainOS`.")] };
    expect(codeIslandView(input(done))).toMatchObject({
      kind: "done",
      title: "Done",
      detail: "Updated the heading in index.html to BrainOS.",
    });
    expect(codeIslandView(input(done), true)).toMatchObject({ kind: "idle", title: "1 change to review" });
  });

  it("says when the checks pass, and what to do when they fail", () => {
    const passed = codeIslandView(input({ status: "tests_passed", changes, timeline: [user, reply("All good.")] }));
    expect(passed.title).toBe("Done, and the checks pass");
    const failed = codeIslandView(
      input({ status: "tests_failed", changes, lastTest: { passed: false, summary: "4 passed, 1 failed", output: "FAIL has a nav" } }),
    );
    expect(failed).toMatchObject({ kind: "error", title: "The checks found a problem" });
    expect(failed.detail).toContain("4 passed, 1 failed");
    expect(failed.detail).toContain("Fix");
    expect(failed.detail).not.toContain("FAIL has a nav");
  });

  it("presents a plan as something to decide on", () => {
    const view = codeIslandView(input({ status: "plan_ready", timeline: [user, reply("1. Update the page.\n2. Run the checks.")] }));
    expect(view).toMatchObject({ kind: "waiting", title: "Here is the plan" });
    expect(view.detail).toContain("Update the page");
  });

  it("asks for an OK and explains failures without technical text", () => {
    const waiting = codeIslandView(
      input({ status: "waiting", request: { requestId: "p", reason: "permission", title: "Run a command?", detail: "npm test" } }),
    );
    expect(waiting).toMatchObject({ kind: "waiting", title: "Needs your OK" });
    expect(waiting.detail).not.toContain("npm");
    const failed = codeIslandView(input({ status: "error", error: { message: "APIError 400: model not supported", retryable: false } }));
    expect(failed).toMatchObject({ kind: "error", title: "That didn't work" });
    expect(failed.detail).not.toContain("400");
  });
});
