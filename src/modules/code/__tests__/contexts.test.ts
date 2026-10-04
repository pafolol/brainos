import { describe, expect, it, vi } from "vitest";
import { EMPTY_SESSION, type SessionState } from "../../../core/agent/sessionState";
import type { PreviewElement } from "../codeUi";
import { agentContext, changeContext, elementContext, type CodeOps, type CodeView } from "../contexts";

function ops(): CodeOps & Record<string, ReturnType<typeof vi.fn>> {
  const names = [
    "compose", "send", "retry", "stop", "respond", "runTests", "undo", "accept", "dismissError", "newSession",
    "continueLatest", "show", "showChange", "toggleDetails", "pickModel", "reconnect", "useMockAgent", "goHome", "say",
  ];
  return Object.fromEntries(names.map((name) => [name, vi.fn()])) as CodeOps & Record<string, ReturnType<typeof vi.fn>>;
}

function view(session: Partial<SessionState> = {}, extra: Partial<CodeView> = {}): CodeView {
  return {
    availability: { available: true, detail: "OpenCode 1.14.46", models: [] },
    connecting: false,
    agentName: "OpenCode",
    projectName: "hello-site",
    hasProjects: true,
    hasEarlierSessions: true,
    testCommand: "npm test",
    session: { ...EMPTY_SESSION, sessionId: "s", ...session },
    ...extra,
  };
}

const labels = (v: CodeView) => agentContext(v, ops())?.actions.map((action) => action.label);
const changes = { "index.html": { path: "index.html", additions: 1, deletions: 1 } };

describe("Code contexts follow the agent's state", () => {
  it("offers nothing while connecting", () => {
    expect(agentContext(view({}, { connecting: true }), ops())).toBeNull();
    expect(agentContext(view({}, { availability: null }), ops())).toBeNull();
  });

  it("offers recovery when the agent is unavailable", () => {
    const context = agentContext(view({}, { availability: { available: false, detail: "not running", models: [] } }), ops());
    expect(context?.id).toBe("code.agent.unavailable");
    expect(context?.actions.map((a) => a.id)).toEqual(["reconnect", "mock", "home"]);
  });

  it("ready for a task", () => {
    const context = agentContext(view(), ops());
    expect(context?.id).toBe("code.project");
    expect(context?.actions.slice(0, 4).map((a) => a.label)).toEqual(["New task", "Continue", "Plan first", "Projects"]);
  });

  it("agent working", () => {
    expect(labels(view({ status: "working" }))).toEqual(["Status", "Stop", "Details", "Background"]);
  });

  it("agent asks permission", () => {
    const waiting = view({
      status: "waiting",
      request: { requestId: "per1", reason: "permission", title: "Run a command?", detail: "npm test" },
    });
    expect(labels(waiting)).toEqual(["Allow", "Always allow", "Reject", "Stop"]);
    expect(agentContext(waiting, ops())?.detail).toBe("npm test");
  });

  it("agent asks a question: its options become the actions", () => {
    const o = ops();
    const context = agentContext(
      view({ status: "waiting", request: { requestId: "que1", reason: "question", title: "Which colour?", options: ["Blue", "Green"] } }),
      o,
    );
    expect(context?.actions.map((a) => a.label)).toEqual(["Blue", "Green", "Skip"]);
    void context?.actions[1].execute();
    expect(o.respond).toHaveBeenCalledWith("once", "Green");
  });

  it("agent proposes a plan", () => {
    expect(labels(view({ status: "plan_ready" }))).toEqual(["Accept", "Modify", "Explain", "Cancel"]);
  });

  it("agent changed code", () => {
    const context = agentContext(view({ status: "changed", changes }), ops());
    expect(context?.label).toBe("1 change to review");
    expect(context?.actions.map((a) => a.label)).toEqual(["Accept", "Test", "Modify", "Undo"]);
    expect(context?.actions.find((a) => a.id === "undo")?.danger).toBe(true);
  });

  it("tests failed", () => {
    const failed = view({ status: "tests_failed", changes, lastTest: { passed: false, summary: "4 passed, 1 failed", output: "FAIL has a nav" } });
    expect(labels(failed)).toEqual(["Fix", "Show", "Rollback", "Ignore"]);
    const o = ops();
    void agentContext(failed, o)?.actions[0].execute();
    expect(o.send).toHaveBeenCalledWith(expect.stringContaining("FAIL has a nav"), "build");
  });

  it("tests passed", () => {
    expect(labels(view({ status: "tests_passed", changes }))).toEqual(["Accept", "Modify", "What changed", "Undo"]);
  });

  it("agent error", () => {
    const context = agentContext(
      view({ status: "error", error: { message: "model unavailable", retryable: false }, lastTask: { text: "x", mode: "build" } }),
      ops(),
    );
    expect(context?.actions.map((a) => a.label)).toEqual(["Retry", "Change model", "Details", "Dismiss"]);
    expect(context?.detail).toBe("model unavailable");
  });

  it("disables Test when the project has no test script, and Continue when there is no earlier session", () => {
    const context = agentContext(view({}, { testCommand: null, hasEarlierSessions: false }), ops());
    expect(context?.actions.find((a) => a.id === "test")?.disabled).toBe(true);
    expect(context?.actions.find((a) => a.id === "continue")?.disabled).toBe(true);
  });

  it("every state yields a different context id", () => {
    const statuses: SessionState["status"][] = ["idle", "working", "plan_ready", "changed", "tests_passed", "tests_failed", "error"];
    const ids = statuses.map((status) => agentContext(view({ status }), ops())?.id);
    expect(new Set(ids).size).toBe(statuses.length);
  });
});

describe("entity contexts", () => {
  const element: PreviewElement = {
    id: "code.preview.el.2",
    tag: "h1",
    text: "Hello World",
    selector: "body > section.hero > h1",
    rect: { left: 0, top: 0, width: 10, height: 10 },
  };

  it("what leads depends on the kind of element", () => {
    const image = { ...element, tag: "img", text: "" };
    expect(elementContext(element, false, ops()).actions.slice(0, 3).map((a) => a.label)).toEqual([
      "Change text colour", "Make it bigger", "Rewrite it",
    ]);
    expect(elementContext(image, false, ops()).actions.slice(0, 3).map((a) => a.label)).toEqual([
      "Change image", "Find new image", "Make it bigger",
    ]);
  });

  it("treats a link styled as a button as a button", () => {
    const link = { ...element, tag: "a", selector: "body > nav > a:nth-of-type(2)" };
    const cta = { ...element, tag: "a", selector: "body > section.hero > a.button" };
    expect(elementContext(link, false, ops()).actions[1].label).toBe("Rename it");
    expect(elementContext(cta, false, ops()).actions[2].label).toBe("Change the label");
  });

  it("the assistant's suggestions for that kind replace the built-in ones, and name the element", () => {
    const o = ops();
    const said = { heading: ["Use the brand blue", "Shorten it"], image: ["Find new image"] };
    const context = elementContext(element, false, o, said);
    expect(context.actions.map((a) => a.label)).toEqual([
      "Use the brand blue", "Shorten it", "Edit", "Restyle", "Move up", "Ask agent", "Delete",
    ]);
    void context.actions[0].execute();
    const prompt = (o.send as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(prompt).toContain("Use the brand blue");
    expect(prompt).toContain("body > section.hero > h1");
  });

  it("a page element also offers edit, restyle, move and ask, with delete last", () => {
    const context = elementContext(element, false, ops());
    expect(context.id).toBe("code.preview.element.selected");
    expect(context.label).toBe("Heading “Hello World”");
    expect(context.actions.slice(3).map((a) => a.label)).toEqual(["Edit", "Restyle", "Move up", "Ask agent", "Delete"]);
    expect(context.actions.find((a) => a.id === "delete")?.danger).toBe(true);
  });

  it("tells the agent exactly which element is meant", () => {
    const o = ops();
    void elementContext(element, false, o).actions.find((a) => a.id === "restyle")?.execute();
    const prompt = (o.send as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(prompt).toContain("<h1>");
    expect(prompt).toContain('"Hello World"');
    expect(prompt).toContain("body > section.hero > h1");
  });

  it("disables element actions while the agent is busy", () => {
    expect(elementContext(element, true, ops()).actions.every((a) => a.disabled)).toBe(true);
  });

  it("a changed file can be opened, discussed, undone or accepted", () => {
    const o = ops();
    const context = changeContext("index.html", false, o);
    expect(context.actions.map((a) => a.label)).toEqual(["Open", "Ask agent", "Undo all", "Accept"]);
    void context.actions[0].execute();
    expect(o.showChange).toHaveBeenCalledWith("index.html");
  });
});
