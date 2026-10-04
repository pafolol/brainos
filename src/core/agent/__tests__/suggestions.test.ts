import { describe, expect, it, vi } from "vitest";
import { EMPTY_SESSION, changesUndone, reduceSession, taskSent, type SessionState } from "../sessionState";
import { SUGGESTION_INSTRUCTIONS, extractSuggestions, targetSuggestionInstructions } from "../suggestions";
import type { AgentEvent } from "../types";
import { agentContext, type CodeOps, type CodeView } from "../../../modules/code/contexts";
import { sceneAgentContext, type SceneOps, type SceneViewState } from "../../../modules/three-d/contexts";

describe("extractSuggestions", () => {
  it("separates the reply from its suggestions line", () => {
    const parsed = extractSuggestions("Updated the heading to BrainOS.\nNEXT: Add a footer | Make it darker | Bigger heading");
    expect(parsed.text).toBe("Updated the heading to BrainOS.");
    expect(parsed.suggestions).toEqual(["Add a footer", "Make it darker", "Bigger heading"]);
  });

  it("leaves a reply without the line untouched", () => {
    expect(extractSuggestions("All done.")).toEqual({ text: "All done.", suggestions: [], byTarget: {} });
  });

  it("tolerates the formatting models add", () => {
    const parsed = extractSuggestions('Done.\n\n  NEXT: "Add a footer" | *Make it darker*. | 3) Bigger heading\n');
    expect(parsed.suggestions).toEqual(["Add a footer", "Make it darker", "Bigger heading"]);
    expect(parsed.text).toBe("Done.");
  });

  it("keeps at most three, drops duplicates, empties and anything too long for a button", () => {
    const parsed = extractSuggestions(
      "Ok.\nNEXT: Add a footer | add a footer | | Rewrite the entire page with a completely different layout and palette | Darker | Lighter | More",
    );
    expect(parsed.suggestions).toEqual(["Add a footer", "Darker", "Lighter"]);
  });

  it("only treats the marker as a suggestions line when it starts the last line", () => {
    const text = "What comes NEXT: nothing. That is all.";
    expect(extractSuggestions(text)).toEqual({ text, suggestions: [], byTarget: {} });
    expect(extractSuggestions("NEXT: a thing\nand then more text").suggestions).toEqual([]);
  });

  it("hides a half-typed marker while the reply is streaming, and only then", () => {
    expect(extractSuggestions("Done.\nNEX", true).text).toBe("Done.");
    expect(extractSuggestions("Done.\nNEXT: Add a fo", true)).toMatchObject({ text: "Done.", suggestions: ["Add a fo"] });
    expect(extractSuggestions("Done.\nFOR ima", true).text).toBe("Done.");
    expect(extractSuggestions("Done.\nNEX", false).text).toBe("Done.\nNEX");
  });

  it("reads a line per kind of thing, in any order, and hides them all", () => {
    const parsed = extractSuggestions(
      "Added a hero image.\nFOR Image: Find new image | Round the corners\nFOR heading: Change text colour\nNEXT: Add a footer",
    );
    expect(parsed.text).toBe("Added a hero image.");
    expect(parsed.suggestions).toEqual(["Add a footer"]);
    expect(parsed.byTarget).toEqual({ image: ["Find new image", "Round the corners"], heading: ["Change text colour"] });
    expect(extractSuggestions("Ok.\nNEXT: One thing\nFOR button: Make it bigger").byTarget).toEqual({ button: ["Make it bigger"] });
  });

  it("leaves prose that merely starts with the same word alone", () => {
    const text = "FOR example: this is prose.\nAnd it goes on.";
    expect(extractSuggestions(text)).toEqual({ text, suggestions: [], byTarget: {} });
  });

  it("asks for the per-kind lines by name", () => {
    const asked = targetSuggestionInstructions(["heading", "image"], "image: Find new image | Make it bigger");
    expect(asked).toContain("heading, image");
    expect(asked).toContain("FOR image: Find new image | Make it bigger");
    expect(asked).toContain("NEXT: first | second | third");
  });

  it("tells the assistant exactly what line to write", () => {
    expect(SUGGESTION_INSTRUCTIONS).toContain("NEXT: first | second | third");
  });
});

describe("suggestions in the session", () => {
  const event = (body: Record<string, unknown>): AgentEvent => ({ ...body, sessionId: "s", at: 1 }) as AgentEvent;
  const started: SessionState = { ...EMPTY_SESSION, sessionId: "s" };

  it("stores them and shows the reply without the line", () => {
    const state = reduceSession(
      started,
      event({ type: "message", id: "a", role: "assistant", text: "Heading updated.\nNEXT: Add a footer | Make it darker", streaming: false }),
    );
    expect(state.suggestions).toEqual(["Add a footer", "Make it darker"]);
    expect(state.timeline[0]).toMatchObject({ text: "Heading updated." });
  });

  it("never reads suggestions out of what the user wrote", () => {
    const state = reduceSession(started, event({ type: "message", id: "u", role: "user", text: "do it\nNEXT: a | b", streaming: false }));
    expect(state.suggestions).toEqual([]);
    expect(state.timeline[0]).toMatchObject({ text: "do it\nNEXT: a | b" });
  });

  it("keeps them when a later message has none, and clears them when a new task starts", () => {
    let state = reduceSession(started, event({ type: "message", id: "a", role: "assistant", text: "Ok.\nNEXT: One thing | Another", streaming: false }));
    state = reduceSession(state, event({ type: "message", id: "b", role: "assistant", text: "Also this.", streaming: false }));
    expect(state.suggestions).toEqual(["One thing", "Another"]);
    expect(taskSent(state, "next", "build").suggestions).toEqual([]);
  });

  it("remembers what was said per kind, updating only the kinds a reply mentions", () => {
    let state = reduceSession(
      started,
      event({ type: "message", id: "a", role: "assistant", text: "Ok.\nFOR image: Find new image\nFOR heading: Shorten it\nNEXT: One thing", streaming: false }),
    );
    state = reduceSession(
      taskSent(state, "next", "build"),
      event({ type: "message", id: "b", role: "assistant", text: "Done.\nFOR heading: Make it bolder\nNEXT: Another", streaming: false }),
    );
    expect(state.targetSuggestions).toEqual({ image: ["Find new image"], heading: ["Make it bolder"] });
    expect(state.timeline[state.timeline.length - 1]).toMatchObject({ text: "Done." });
  });

  it("drops them when the work they built on is undone", () => {
    const state = reduceSession(started, event({ type: "message", id: "a", role: "assistant", text: "Ok.\nNEXT: One thing | Another", streaming: false }));
    expect(changesUndone(state).suggestions).toEqual([]);
  });
});

describe("suggestions as contextual actions", () => {
  const spies = <T>(names: string[]) => Object.fromEntries(names.map((name) => [name, vi.fn()])) as unknown as T;
  const codeOps = () =>
    spies<CodeOps & Record<string, ReturnType<typeof vi.fn>>>([
      "compose", "send", "retry", "stop", "respond", "runTests", "undo", "accept", "dismissError", "newSession",
      "continueLatest", "show", "showChange", "toggleDetails", "pickModel", "reconnect", "useMockAgent", "goHome", "say",
    ]);
  const codeView = (session: Partial<SessionState>): CodeView => ({
    availability: { available: true, detail: "ok", models: [] },
    connecting: false,
    agentName: "OpenCode",
    projectName: "hello-site",
    hasProjects: true,
    hasEarlierSessions: true,
    testCommand: "npm test",
    session: { ...EMPTY_SESSION, sessionId: "s", ...session },
  });
  const suggestions = ["Add a footer", "Make it darker", "Bigger heading"];

  it("Code, nothing pending: the assistant's suggestions fill the first slots", () => {
    const ops = codeOps();
    const context = agentContext(codeView({ status: "answered", suggestions }), ops);
    expect(context?.actions.slice(0, 4).map((a) => a.label)).toEqual([...suggestions, "New task"]);
    void context?.actions[1].execute();
    expect(ops.send).toHaveBeenCalledWith("Make it darker");
  });

  it("Code, changes to review: the decision stays first, suggestions follow", () => {
    const changes = { "index.html": { path: "index.html", additions: 1, deletions: 1 } };
    const context = agentContext(codeView({ status: "changed", changes, suggestions }), codeOps());
    expect(context?.actions.map((a) => a.label)).toEqual(["Accept", "Test", "Modify", "Undo", ...suggestions]);
  });

  it("Code, no suggestions yet: the fixed actions are unchanged", () => {
    const context = agentContext(codeView({ status: "idle" }), codeOps());
    expect(context?.actions[0].label).toBe("New task");
  });

  it("3D: two suggestions, then Undo, within the first four slots", () => {
    const ops = spies<SceneOps & Record<string, ReturnType<typeof vi.fn>>>([
      "send", "compose", "openMenu", "retry", "stop", "respond", "dismissError", "undo", "redo", "refresh",
      "openBlender", "reconnect", "newSession", "toggleDetails", "pickModel", "useMockAgent", "goHome", "say",
    ]);
    const view: SceneViewState = {
      scene: { available: true, detail: "ok" },
      sceneConnecting: false,
      agent: { available: true, detail: "ok", models: [] },
      agentConnecting: false,
      agentName: "OpenCode",
      session: { ...EMPTY_SESSION, sessionId: "s", status: "answered", suggestions: ["Add a sphere", "Warm lighting", "Zoom the camera"] },
      undoable: 1,
      redoable: 0,
    };
    const context = sceneAgentContext(view, ops);
    expect(context?.actions.slice(0, 4).map((a) => a.label)).toEqual(["Add a sphere", "Warm lighting", "Undo", "Zoom the camera"]);
    void context?.actions[0].execute();
    expect(ops.send).toHaveBeenCalledWith("Add a sphere");
    // Undo appears once, not twice.
    expect(context?.actions.filter((a) => a.id === "undo")).toHaveLength(1);
  });
});
