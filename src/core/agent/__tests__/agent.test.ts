import { describe, expect, it } from "vitest";
import { AgentController, nextProjectName, type AgentView } from "../AgentController";
import { MockCodingAgent } from "../MockCodingAgent";
import {
  EMPTY_SESSION,
  changesAccepted,
  changesUndone,
  reduceSession,
  taskSent,
  type SessionState,
} from "../sessionState";
import type { AgentEvent, AgentProject, CodingAgent } from "../types";
import { isTestCommand, summariseTestOutput } from "../types";

const project: AgentProject = { name: "site", path: "/p/site" };
let clock = 0;
const event = (body: Record<string, unknown>, sessionId = "s1"): AgentEvent =>
  ({ ...body, sessionId, at: ++clock }) as AgentEvent;
const fold = (state: SessionState, ...bodies: Record<string, unknown>[]) =>
  bodies.reduce((current, body) => reduceSession(current, event(body)), state);
const started = () => fold(EMPTY_SESSION, { type: "session_started", project, title: "t", resumed: false });

describe("session reducer", () => {
  it("starts a session clean", () => {
    expect(started()).toMatchObject({ sessionId: "s1", status: "idle", project });
  });

  it("ends a turn that changed files in review", () => {
    const state = fold(
      taskSent(started(), "edit", "build"),
      { type: "file_changed", path: "index.html", additions: 1, deletions: 1 },
      { type: "completed", mode: "build" },
    );
    expect(state.status).toBe("changed");
    expect(state.changes["index.html"]).toMatchObject({ additions: 1, deletions: 1 });
  });

  it("ends a turn that changed nothing as answered, and a plan turn as a plan", () => {
    expect(fold(taskSent(started(), "why?", "build"), { type: "completed", mode: "build" }).status).toBe("answered");
    expect(fold(taskSent(started(), "plan", "plan"), { type: "completed", mode: "plan" }).status).toBe("plan_ready");
  });

  it("reports test results when the turn ends", () => {
    const run = (passed: boolean) =>
      fold(
        taskSent(started(), "edit", "build"),
        { type: "file_changed", path: "a" },
        { type: "test_started", id: "t", command: "npm test" },
        { type: "test_result", id: "t", passed, summary: passed ? "ok" : "1 failed", output: "out" },
        { type: "completed", mode: "build" },
      );
    expect(run(true).status).toBe("tests_passed");
    expect(run(false)).toMatchObject({ status: "tests_failed", lastTest: { passed: false, summary: "1 failed" } });
  });

  it("discards a test result once the files change again", () => {
    const state = fold(
      taskSent(started(), "edit", "build"),
      { type: "test_started", id: "t", command: "npm test" },
      { type: "test_result", id: "t", passed: false, summary: "1 failed", output: "" },
      { type: "file_changed", path: "a" },
      { type: "completed", mode: "build" },
    );
    expect(state.status).toBe("changed");
  });

  it("waits for the user, then clears the request", () => {
    const waiting = fold(taskSent(started(), "x", "build"), {
      type: "waiting_for_user",
      reason: "permission",
      requestId: "per1",
      title: "Run a command?",
      detail: "npm test",
    });
    expect(waiting).toMatchObject({ status: "waiting", request: { requestId: "per1", detail: "npm test" } });
    expect(fold(waiting, { type: "completed", mode: "build" }).request).toBeNull();
  });

  it("keeps an error when the idle that follows it arrives", () => {
    const state = fold(
      taskSent(started(), "x", "build"),
      { type: "error", message: "model unavailable", retryable: false },
      { type: "completed", mode: "build" },
    );
    expect(state).toMatchObject({ status: "error", error: { message: "model unavailable" } });
    expect(state.lastTask).toEqual({ text: "x", mode: "build" });
  });

  it("returns to review after a cancel if files were already written", () => {
    const working = taskSent(started(), "x", "build");
    expect(fold(working, { type: "cancelled" }).status).toBe("idle");
    expect(fold(working, { type: "file_changed", path: "a" }, { type: "cancelled" }).status).toBe("changed");
  });

  it("replaces a streamed message instead of duplicating it", () => {
    const state = fold(
      started(),
      { type: "message", id: "m", role: "assistant", text: "Up", streaming: true },
      { type: "message", id: "m", role: "assistant", text: "Updated", streaming: false },
    );
    expect(state.timeline).toHaveLength(1);
    expect(state.timeline[0]).toMatchObject({ text: "Updated", streaming: false });
  });

  it("tracks a command through output to completion", () => {
    const state = fold(
      started(),
      { type: "command_started", id: "c", command: "ls" },
      { type: "command_output", id: "c", text: "a\nb" },
      { type: "command_finished", id: "c", command: "ls", exitCode: 0, ok: true },
    );
    expect(state.timeline[0]).toMatchObject({ kind: "command", output: "a\nb", state: "done", exitCode: 0 });
  });

  it("ignores events from another session", () => {
    const state = started();
    expect(reduceSession(state, event({ type: "error", message: "x", retryable: false }, "other"))).toBe(state);
  });

  it("clears pending changes on accept and on undo", () => {
    const changed = fold(taskSent(started(), "x", "build"), { type: "file_changed", path: "a" }, { type: "completed", mode: "build" });
    expect(changesAccepted(changed)).toMatchObject({ status: "idle", changes: {} });
    expect(changesUndone(changed)).toMatchObject({ status: "idle", changes: {} });
  });
});

describe("test command helpers", () => {
  it("recognises test commands", () => {
    for (const command of ["npm test", "npm run test", "pnpm test", "pytest -q", "cargo test", "node test.mjs"]) {
      expect(isTestCommand(command), command).toBe(true);
    }
    for (const command of ["npm install", "ls", "git status"]) expect(isTestCommand(command), command).toBe(false);
  });

  it("summarises output from its last meaningful line", () => {
    expect(summariseTestOutput("ok a\nFAIL b\n\n1 passed, 1 failed\n", false)).toBe("1 passed, 1 failed");
    expect(summariseTestOutput("", true)).toBe("Tests passed");
  });
});

// ---- mock agent and controller ---------------------------------------------

function harness(agent: CodingAgent, preferences = { model: "", askBeforeCommands: false }) {
  let view: AgentView = {
    agentName: "",
    availability: null,
    connecting: false,
    projectsRoot: "",
    projects: [],
    project: null,
    sessions: [],
    session: EMPTY_SESSION,
    diffs: [],
    previewHtml: null,
    previewVersion: 0,
    testCommand: null,
  };
  const reports: string[] = [];
  const controller = new AgentController({
    createAgent: () => agent,
    getView: () => view,
    setView: (patch) => {
      view = { ...view, ...patch };
    },
    getPreferences: () => preferences,
    report: (title) => reports.push(title),
  });
  /** Waits until the session reaches one of the given statuses. */
  const until = async (...statuses: SessionState["status"][]) => {
    for (let i = 0; i < 400; i++) {
      if (statuses.includes(view.session.status)) return view.session;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`still ${view.session.status}, wanted ${statuses.join("/")}`);
  };
  return { controller, view: () => view, until, reports };
}

const fast = () => new MockCodingAgent({ stepMs: 1 });

describe("AgentController with the mock agent", () => {
  it("connects, selects the only project and loads its preview and test command", async () => {
    const { controller, view } = harness(fast());
    const availability = await controller.connect();
    expect(availability.available).toBe(true);
    expect(view().project?.name).toBe("mock-site");
    expect(view().previewHtml).toContain("<h1>Hello World</h1>");
    expect(view().testCommand).toBe("npm test");
  });

  it("creates a project under the next free name and opens it", async () => {
    expect(nextProjectName(["site-1", "hello-site", "site-3"])).toBe("site-2");
    const { controller, view } = harness(fast());
    await controller.connect();
    expect(await controller.createProject()).toBe(true);
    expect(view().projects.map((project) => project.name)).toEqual(["mock-site", "site-1"]);
    expect(view().project?.name).toBe("site-1");
    expect(view().previewHtml).toContain("<h1>");
  });

  it("runs a task end to end: the file really changes and tests are reported", async () => {
    const { controller, view, until } = harness(fast());
    await controller.connect();
    expect(await controller.sendTask("Change the heading to BrainOS")).toBe(true);
    expect(view().session.status).toBe("working");

    const done = await until("tests_passed");
    expect(Object.keys(done.changes)).toEqual(["index.html"]);
    expect(done.timeline.map((item) => item.kind)).toEqual(
      expect.arrayContaining(["message", "thinking", "tool", "test"]),
    );
    await controller.refreshArtifacts();
    expect(view().previewHtml).toContain("<h1>BrainOS</h1>");
    expect(view().diffs[0]).toMatchObject({ path: "index.html" });
    expect(view().diffs[0].patch).toContain("+      <h1>BrainOS</h1>");
  });

  it("undoes the change on disk", async () => {
    const { controller, view, until } = harness(fast());
    await controller.connect();
    await controller.sendTask("Change the heading to BrainOS");
    await until("tests_passed");
    await controller.undo();
    expect(view().session).toMatchObject({ status: "idle", changes: {} });
    expect(view().previewHtml).toContain("<h1>Hello World</h1>");
  });

  it("accept keeps the change and clears what was pending", async () => {
    const { controller, view, until } = harness(fast());
    await controller.connect();
    await controller.sendTask("Change the heading to Kept");
    await until("tests_passed");
    controller.accept();
    expect(view().session.status).toBe("idle");
    await controller.refreshArtifacts();
    expect(view().previewHtml).toContain("<h1>Kept</h1>");
  });

  it("proposes a plan without touching files, then builds it", async () => {
    const { controller, view, until } = harness(fast());
    await controller.connect();
    await controller.sendTask("Add a footer", "plan");
    const plan = await until("plan_ready");
    expect(plan.changes).toEqual({});
    expect(view().previewHtml).not.toContain("Add a footer");
    await controller.sendTask("Go ahead", "build");
    expect((await until("tests_passed")).changes["index.html"]).toBeDefined();
  });

  it("reports failing tests and lets a follow-up fix them", async () => {
    const { controller, until } = harness(fast());
    await controller.connect();
    await controller.sendTask("Make it fail");
    expect((await until("tests_failed")).lastTest).toMatchObject({ passed: false });
    await controller.sendTask("fix the tests");
    await until("tests_passed");
  });

  it("runs tests on request", async () => {
    const { controller, until, view } = harness(fast());
    await controller.connect();
    await controller.newSession();
    await controller.runTests();
    expect(view().session.status).toBe("working");
    expect((await until("tests_passed")).lastTest?.summary).toBe("2 passed, 0 failed");
  });

  it("waits for permission and continues or stops according to the answer", async () => {
    for (const [reply, expected] of [
      ["once", "tests_passed"],
      ["reject", "changed"],
    ] as const) {
      const { controller, until } = harness(fast(), { model: "", askBeforeCommands: true });
      await controller.connect();
      await controller.sendTask("Change the heading to X");
      const waiting = await until("waiting");
      expect(waiting.request).toMatchObject({ reason: "permission", detail: "npm test" });
      await controller.respond(reply);
      await until(expected);
    }
  });

  it("cancels a running task", async () => {
    const { controller, until, view } = harness(new MockCodingAgent({ stepMs: 40 }));
    await controller.connect();
    await controller.sendTask("Change the heading to Slow");
    await controller.stop();
    await until("idle");
    expect(view().session.timeline.some((item) => item.kind === "notice" && item.text === "Stopped")).toBe(true);
    // The agent is usable again afterwards.
    await controller.sendTask("Change the heading to Again");
    await until("tests_passed");
  });

  it("surfaces a provider error and can retry the same task", async () => {
    const { controller, until, view } = harness(fast());
    await controller.connect();
    await controller.sendTask("trigger an error");
    const failed = await until("error");
    expect(failed.error?.message).toMatch(/unavailable/);
    expect(failed.lastTask?.text).toBe("trigger an error");
    controller.dismissError();
    expect(view().session.status).toBe("idle");
  });

  it("reports an unavailable agent without throwing", async () => {
    const { controller, view } = harness(new MockCodingAgent({ unavailable: true }));
    const availability = await controller.connect();
    expect(availability.available).toBe(false);
    expect(view().projects).toEqual([]);
    expect(await controller.sendTask("anything")).toBe(false);
  });

  it("refuses a second task while one is running", async () => {
    const { controller, until } = harness(new MockCodingAgent({ stepMs: 20 }));
    await controller.connect();
    await controller.sendTask("Change the heading to One");
    expect(await controller.sendTask("Change the heading to Two")).toBe(false);
    await until("tests_passed");
  });

  it("switches between sessions, restoring what each one changed", async () => {
    const { controller, view, until } = harness(fast());
    await controller.connect();
    await controller.sendTask("Change the heading to First");
    await until("tests_passed");
    const first = view().session.sessionId as string;

    await controller.newSession();
    const second = view().session.sessionId as string;
    expect(second).not.toBe(first);
    expect(view().session).toMatchObject({ status: "idle", changes: {} });
    expect(view().sessions.map((s) => s.id).sort()).toEqual([first, second].sort());

    expect(await controller.resumeSession(first)).toBe(true);
    expect(view().session).toMatchObject({ sessionId: first, status: "changed" });
    expect(Object.keys(view().session.changes)).toEqual(["index.html"]);
  });
});
