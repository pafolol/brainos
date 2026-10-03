import { describe, expect, it } from "vitest";
import { EMPTY_SESSION, reduceSession, taskSent } from "../../sessionState";
import type { AgentEvent } from "../../types";
import recorded from "../__fixtures__/edit-task.json";
import { EXIT_MARKER, OpenCodeEventMapper, withExitMarker, type OpenCodeEvent } from "../OpenCodeEventMapper";

/**
 * `edit-task.json` is a real `/global/event` stream recorded from OpenCode
 * 1.14.46 while it changed a heading and ran `npm test`, followed by a test
 * run started through `/shell`. Paths are anonymised; long strings trimmed.
 */
const events = recorded as OpenCodeEvent[];
const ROOT = "C:\\Users\\dev\\BrainOS\\projects\\hello-site";
const SESSION = (events.find((e) => e.type === "session.status")?.properties as { sessionID: string }).sessionID;

function replay(until?: (event: OpenCodeEvent, index: number) => boolean) {
  const mapper = new OpenCodeEventMapper(ROOT, () => 1);
  mapper.beginTurn(SESSION, "build");
  const out: AgentEvent[] = [];
  for (const [index, event] of events.entries()) {
    if (until?.(event, index)) break;
    out.push(...mapper.map(event));
  }
  return { mapper, out };
}

const firstIdle = events.findIndex((e) => e.type === "session.idle");
const agentTurn = () => replay((_, index) => index > firstIdle).out;
const types = (list: AgentEvent[]) => list.map((e) => e.type);

describe("OpenCode event normalisation (recorded stream)", () => {
  it("emits only BrainOS event types", () => {
    const allowed = new Set([
      "thinking", "message", "tool_started", "tool_finished", "file_read", "file_changed",
      "command_started", "command_output", "command_finished", "test_started", "test_result",
      "error", "waiting_for_user", "completed", "cancelled",
    ]);
    for (const event of replay().out) {
      expect(allowed.has(event.type), event.type).toBe(true);
      expect(event.sessionId).toBe(SESSION);
    }
  });

  it("reports the user's task once, as a user message", () => {
    const users = agentTurn().filter((e) => e.type === "message" && e.role === "user");
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ streaming: false });
    expect((users[0] as { text: string }).text).toContain("index.html");
  });

  it("streams assistant text and marks the final version as finished", () => {
    const assistant = agentTurn().filter((e) => e.type === "message" && e.role === "assistant");
    expect(assistant.length).toBeGreaterThan(2);
    const last = assistant[assistant.length - 1] as Extract<AgentEvent, { type: "message" }>;
    expect(last.streaming).toBe(false);
    expect(last.text).toContain("BrainOS");
  });

  it("reports reading the file with a project-relative path", () => {
    const turn = agentTurn();
    expect(turn).toContainEqual(expect.objectContaining({ type: "file_read", path: "index.html" }));
    expect(turn).toContainEqual(expect.objectContaining({ type: "tool_started", tool: "read", title: "Read index.html" }));
    expect(turn).toContainEqual(expect.objectContaining({ type: "tool_finished", tool: "read", ok: true }));
  });

  it("reports the edit as a changed file, with counts once the diff arrives", () => {
    const changed = agentTurn().filter((e) => e.type === "file_changed") as Extract<AgentEvent, { type: "file_changed" }>[];
    expect(changed.every((e) => e.path === "index.html")).toBe(true);
    expect(changed.some((e) => e.additions === 1 && e.deletions === 1)).toBe(true);
    expect(agentTurn()).toContainEqual(expect.objectContaining({ type: "tool_started", tool: "apply_patch", title: "Edit index.html" }));
  });

  it("recognises the agent's own `npm test` as a test run with a result", () => {
    const turn = agentTurn();
    expect(turn).toContainEqual(expect.objectContaining({ type: "test_started", command: "npm test" }));
    const result = turn.find((e) => e.type === "test_result") as Extract<AgentEvent, { type: "test_result" }>;
    expect(result).toMatchObject({ passed: true, summary: "5 passed, 0 failed" });
    // A test is not also reported as a plain command.
    expect(types(turn)).not.toContain("command_started");
  });

  it("starts and finishes each tool exactly once despite repeated updates", () => {
    const turn = agentTurn();
    const ids = (type: string) => turn.filter((e) => e.type === type).map((e) => (e as { id: string }).id);
    expect(new Set(ids("tool_started")).size).toBe(ids("tool_started").length);
    expect(new Set(ids("tool_finished")).size).toBe(ids("tool_finished").length);
    expect(ids("test_started")).toHaveLength(1);
    expect(ids("test_result")).toHaveLength(1);
  });

  it("ends the turn with exactly one completed event", () => {
    const turn = agentTurn();
    expect(types(turn).filter((t) => t === "completed")).toHaveLength(1);
    expect(turn[turn.length - 1]).toMatchObject({ type: "completed", mode: "build" });
  });

  it("does not report an idle it did not start a turn for", () => {
    const mapper = new OpenCodeEventMapper(ROOT);
    expect(mapper.map({ type: "session.idle", properties: { sessionID: SESSION } })).toEqual([]);
  });

  it("drives the session reducer to a reviewable state", () => {
    let state = taskSent({ ...EMPTY_SESSION, sessionId: SESSION }, "task", "build");
    for (const event of agentTurn()) state = reduceSession(state, event);
    expect(state.status).toBe("tests_passed");
    expect(Object.keys(state.changes)).toEqual(["index.html"]);
    expect(state.lastTest).toMatchObject({ passed: true });
  });
});

describe("OpenCode event normalisation (edge cases)", () => {
  const mapper = () => {
    const m = new OpenCodeEventMapper(ROOT, () => 1);
    m.beginTurn("s", "build");
    return m;
  };
  const bash = (command: string, output: string, extra: Record<string, unknown> = {}) => ({
    type: "message.part.updated",
    properties: {
      part: {
        id: "p1", messageID: "m1", sessionID: "s", type: "tool", tool: "bash", callID: "c1",
        state: { status: "completed", input: { command }, output, metadata: { output }, ...extra },
      },
    },
  });

  it("maps a provider failure to an error and suppresses the completed that would follow", () => {
    const m = mapper();
    // Shape observed from OpenCode when the model rejects the request.
    const failure = m.map({
      type: "session.error",
      properties: {
        sessionID: "s",
        error: { name: "APIError", data: { message: "OpenCode 1.18.0 or newer is required to use the free tier", statusCode: 426, isRetryable: false } },
      },
    });
    expect(failure).toEqual([expect.objectContaining({ type: "error", retryable: false, message: expect.stringContaining("1.18.0") })]);
    expect(m.map({ type: "session.idle", properties: { sessionID: "s" } })).toEqual([]);
  });

  it("maps an abort to cancelled, not to an error", () => {
    const m = mapper();
    expect(m.map({ type: "session.error", properties: { sessionID: "s", error: { name: "MessageAbortedError", data: { message: "Aborted" } } } })).toEqual([]);
    expect(m.map({ type: "session.idle", properties: { sessionID: "s" } })).toEqual([expect.objectContaining({ type: "cancelled" })]);
  });

  it("reports cancelled when BrainOS asked for the stop", () => {
    const m = mapper();
    m.markCancelled("s");
    expect(types(m.map({ type: "session.idle", properties: { sessionID: "s" } }))).toEqual(["cancelled"]);
  });

  it("maps a permission request and a question to waiting_for_user", () => {
    const m = mapper();
    expect(
      m.map({ type: "permission.asked", properties: { id: "per_1", sessionID: "s", permission: "bash", patterns: ["npm test"], metadata: {}, always: [] } }),
    ).toEqual([expect.objectContaining({ type: "waiting_for_user", reason: "permission", requestId: "per_1", title: "Run a command?", detail: "npm test" })]);
    expect(
      m.map({
        type: "question.asked",
        properties: { id: "que_1", sessionID: "s", questions: [{ question: "Which colour?", header: "Colour", options: [{ label: "Blue" }, { label: "Green" }] }] },
      }),
    ).toEqual([expect.objectContaining({ type: "waiting_for_user", reason: "question", title: "Which colour?", options: ["Blue", "Green"] })]);
  });

  it("recovers the exit code BrainOS appended to its own test command", () => {
    const command = withExitMarker("npm test");
    expect(command).toBe(`npm test; echo ${EXIT_MARKER}$?`);
    const failing = mapper().map(bash(command, `FAIL has a nav\n\n4 passed, 1 failed\n${EXIT_MARKER}1\n`));
    expect(failing).toEqual([
      expect.objectContaining({ type: "test_started", command: "npm test" }),
      expect.objectContaining({ type: "test_result", passed: false, summary: "4 passed, 1 failed" }),
    ]);
    expect((failing[1] as { output: string }).output).not.toContain(EXIT_MARKER);

    const passing = mapper().map(bash(command, `5 passed, 0 failed\n${EXIT_MARKER}0\n`));
    expect(passing[1]).toMatchObject({ type: "test_result", passed: true });
  });

  it("uses the exit code OpenCode reports for the agent's own commands", () => {
    const failed = mapper().map(bash("ls missing", "No such file", { metadata: { output: "No such file", exit: 2 } }));
    expect(failed).toContainEqual(expect.objectContaining({ type: "command_finished", command: "ls missing", exitCode: 2, ok: false }));
  });

  it("reports a tool error as a failed tool", () => {
    const out = mapper().map({
      type: "message.part.updated",
      properties: { part: { id: "p", messageID: "m", sessionID: "s", type: "tool", tool: "edit", callID: "c", state: { status: "error", input: { filePath: `${ROOT}\\a.txt` }, error: "oldString not found" } } },
    });
    expect(out).toContainEqual(expect.objectContaining({ type: "tool_finished", ok: false, detail: "oldString not found" }));
    expect(types(out)).not.toContain("file_changed");
  });

  it("holds text until it knows who said it", () => {
    const m = mapper();
    const part = { id: "p", messageID: "m9", sessionID: "s", type: "text", text: "do the thing" };
    expect(m.map({ type: "message.part.updated", properties: { part } })).toEqual([]);
    expect(m.map({ type: "message.updated", properties: { info: { id: "m9", role: "user", sessionID: "s" } } })).toEqual([
      expect.objectContaining({ type: "message", role: "user", text: "do the thing" }),
    ]);
  });

  it("ignores text OpenCode wrote for its own bookkeeping", () => {
    const m = mapper();
    m.map({ type: "message.updated", properties: { info: { id: "m", role: "user", sessionID: "s" } } });
    const part = { id: "p", messageID: "m", sessionID: "s", type: "text", text: "The following tool was executed by the user", synthetic: true };
    expect(m.map({ type: "message.part.updated", properties: { part } })).toEqual([]);
  });
});
