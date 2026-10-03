/**
 * End-to-end test of the OpenCode adapter against a real server and model.
 *
 *   npm run sample            # creates ~/BrainOS/projects/hello-site
 *   opencode serve            # or let BrainOS start it
 *   npm run test:live
 *
 * Environment:
 *   OPENCODE_URL    server address   (default http://127.0.0.1:4096)
 *   OPENCODE_MODEL  provider/model   (default: the server's own default)
 *
 * It edits and restores a real file, so it is kept out of `npm test`.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentEvent, AgentProject } from "../../types";
import { DEFAULT_OPENCODE_URL, OpenCodeAgent } from "../OpenCodeAgent";

const baseUrl = process.env.OPENCODE_URL ?? DEFAULT_OPENCODE_URL;
const model = process.env.OPENCODE_MODEL || undefined;
const projectPath = join(homedir(), "BrainOS", "projects", "hello-site");
const heading = () => /<h1>(.*?)<\/h1>/.exec(readFileSync(join(projectPath, "index.html"), "utf8"))?.[1];

const agent = new OpenCodeAgent({ baseUrl });
const events: AgentEvent[] = [];
let project: AgentProject;

/** Resolves with the first event (after `from`) that matches. */
function waitFor(match: (event: AgentEvent) => boolean, from = events.length, timeoutMs = 200_000): Promise<AgentEvent> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const found = events.slice(from).find(match);
      if (found) {
        clearInterval(timer);
        resolve(found);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`timed out; saw ${events.slice(from).map((e) => e.type).join(", ")}`));
      }
    }, 100);
  });
}

beforeAll(async () => {
  agent.subscribe((event) => events.push(event));
  const availability = await agent.connect();
  if (!availability.available) throw new Error(availability.detail);
  const { projects } = await agent.listProjects();
  const found = projects.find((p) => p.name === "hello-site");
  if (!found) throw new Error('Run "npm run sample" first');
  project = found;
});

afterAll(() => agent.dispose());

describe("OpenCodeAgent against a real server", () => {
  it("reports the server, its models and the project", async () => {
    const availability = await agent.connect();
    expect(availability.detail).toMatch(/^OpenCode \d/);
    expect(availability.models.length).toBeGreaterThan(0);
    expect(project.path).toContain("hello-site");
    expect(await agent.readFile(project, "package.json")).toContain('"test"');
    expect(await agent.readFile(project, "does-not-exist.txt")).toBeNull();
  });

  it("asks permission, edits the file, reports the diff, runs tests and undoes", async () => {
    const original = heading();
    const session = await agent.startSession(project, { askBeforeCommands: true });
    expect(events.at(-1)).toMatchObject({ type: "session_started", sessionId: session.id, resumed: false });
    expect(await agent.getState(session.id)).toBe("idle");

    const mark = events.length;
    await agent.sendTask(session.id, {
      text: "In index.html change the text of the <h1> to 'BrainOS Live'. Change nothing else. Then run `npm test` once.",
      model,
    });

    // The session was created with "ask before commands", so the agent must stop and ask.
    const request = (await waitFor((e) => e.type === "waiting_for_user" || e.type === "completed" || e.type === "error", mark)) as AgentEvent;
    expect(request.type).toBe("waiting_for_user");
    if (request.type !== "waiting_for_user") return;
    expect(request.reason).toBe("permission");
    expect(await agent.getState(session.id)).toBe("busy");
    await agent.respond(session.id, request.requestId, "once");

    const end = await waitFor((e) => e.type === "completed" || e.type === "error", mark);
    expect(end.type).toBe("completed");

    // The change is real.
    expect(heading()).toBe("BrainOS Live");
    const turn = events.slice(mark).map((e) => e.type);
    expect(turn).toEqual(expect.arrayContaining(["message", "tool_started", "tool_finished", "file_changed", "test_result"]));
    const changes = await agent.getChanges(session.id);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ path: "index.html" });
    expect(changes[0].patch).toContain("BrainOS Live");

    // Tests run on request, with a real pass/fail.
    const testMark = events.length;
    await agent.runTests(session.id, "npm test");
    const result = await waitFor((e) => e.type === "test_result", testMark);
    expect(result).toMatchObject({ type: "test_result", passed: true });
    await waitFor((e) => e.type === "completed", testMark);

    // The session can be found again and its history replayed.
    expect((await agent.listSessions(project)).some((s) => s.id === session.id)).toBe(true);
    const replayMark = events.length;
    await agent.continueSession(project, session.id);
    const replay = events.slice(replayMark);
    expect(replay[0]).toMatchObject({ type: "session_started", resumed: true });
    expect(replay.some((e) => e.type === "message" && e.role === "user")).toBe(true);
    expect(replay.some((e) => e.type === "file_changed" && e.path === "index.html")).toBe(true);

    // Undo puts the file back.
    await agent.undo(session.id);
    expect(heading()).toBe(original);
  });

  it("reports a provider error as an error event, not an exception", async () => {
    const session = await agent.startSession(project);
    const mark = events.length;
    await agent.sendTask(session.id, { text: "Say OK.", model: "no-such-provider/no-such-model" });
    const end = await waitFor((e) => e.type === "error" || e.type === "completed", mark, 60_000);
    expect(end.type).toBe("error");
    expect(events.slice(mark).some((e) => e.type === "completed")).toBe(false);
  });

  it("cancels a running task", async () => {
    const session = await agent.startSession(project);
    const mark = events.length;
    await agent.sendTask(session.id, {
      text: "Write a 2000-word essay about the history of typography. Do not use any tools or change any files.",
      model,
    });
    await waitFor((e) => e.type === "message" && e.role === "assistant", mark, 90_000);
    await agent.cancel(session.id);
    const end = await waitFor((e) => e.type === "cancelled" || e.type === "completed" || e.type === "error", mark, 60_000);
    expect(end.type).toBe("cancelled");
    expect(await agent.getState(session.id)).toBe("idle");
  });
});
