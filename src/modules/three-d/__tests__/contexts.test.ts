import { describe, expect, it, vi } from "vitest";
import { EMPTY_SESSION, type SessionState } from "../../../core/agent/sessionState";
import type { SceneObject } from "../../../core/scene/types";
import { objectContext, sceneAgentContext, type SceneOps, type SceneViewState } from "../contexts";

type Spies = SceneOps & Record<keyof SceneOps, ReturnType<typeof vi.fn>>;

function ops(): Spies {
  const names: (keyof SceneOps)[] = [
    "send", "compose", "openMenu", "retry", "stop", "respond", "dismissError", "undo", "redo", "refresh",
    "openBlender", "reconnect", "newSession", "toggleDetails", "pickModel", "useMockAgent", "goHome", "say",
  ];
  return Object.fromEntries(names.map((name) => [name, vi.fn()])) as unknown as Spies;
}

function view(session: Partial<SessionState> = {}, extra: Partial<SceneViewState> = {}): SceneViewState {
  return {
    scene: { available: true, detail: "Blender is connected" },
    sceneConnecting: false,
    agent: { available: true, detail: "OpenCode 1.14.46", models: [] },
    agentConnecting: false,
    agentName: "OpenCode",
    session: { ...EMPTY_SESSION, sessionId: "s", ...session },
    undoable: 0,
    redoable: 0,
    ...extra,
  };
}

const labels = (v: SceneViewState) => sceneAgentContext(v, ops())?.actions.map((a) => a.label);

const cube: SceneObject = {
  name: "Cube",
  type: "MESH",
  location: [0, 0, 0],
  dimensions: [2, 2, 2],
  selected: true,
  materials: ["Material"],
  rect: { left: 0.4, top: 0.4, width: 0.1, height: 0.2 },
};

describe("3D contexts follow Blender and the agent", () => {
  it("offers nothing until both connections have been tried", () => {
    expect(sceneAgentContext(view({}, { scene: null }), ops())).toBeNull();
    expect(sceneAgentContext(view({}, { agent: null }), ops())).toBeNull();
  });

  it("offers to open Blender when it is not connected", () => {
    const context = sceneAgentContext(view({}, { scene: { available: false, detail: "not running" } }), ops());
    expect(context?.id).toBe("three-d.blender.unavailable");
    expect(context?.actions.map((a) => a.label)).toEqual(["Open Blender", "Try again", "Home"]);
  });

  it("offers recovery when the agent is unavailable", () => {
    const context = sceneAgentContext(view({}, { agent: { available: false, detail: "no server", models: [] } }), ops());
    expect(context?.id).toBe("three-d.agent.unavailable");
  });

  it("idle scene: undo is only offered once there is something to undo", () => {
    const idle = sceneAgentContext(view(), ops());
    expect(idle?.id).toBe("three-d.scene");
    expect(idle?.actions.slice(0, 4).map((a) => a.label)).toEqual(["New task", "Undo", "Refresh", "Redo"]);
    expect(idle?.actions.find((a) => a.id === "undo")?.disabled).toBe(true);
    const after = sceneAgentContext(view({ status: "answered" }, { undoable: 1 }), ops());
    expect(after?.actions.find((a) => a.id === "undo")?.disabled).toBe(false);
  });

  it("agent working, asking and failing each change the actions", () => {
    expect(labels(view({ status: "working" }))).toEqual(["Status", "Stop", "Details", "Background"]);
    expect(
      labels(view({ status: "waiting", request: { requestId: "p", reason: "permission", title: "Run a command?" } })),
    ).toEqual(["Allow", "Always allow", "Reject", "Stop"]);
    expect(labels(view({ status: "error", error: { message: "x", retryable: false } }))).toEqual([
      "Retry", "Change model", "Details", "Dismiss",
    ]);
  });
});

describe("object context", () => {
  it("offers exactly Move, Scale, Material and Ask agent", () => {
    const context = objectContext(cube, null, ops());
    expect(context.id).toBe("three-d.object.selected");
    expect(context.label).toBe("Mesh “Cube”");
    expect(context.actions.map((a) => a.label)).toEqual(["Move", "Scale", "Material", "Ask agent"]);
  });

  it("does not offer a material for things without a surface", () => {
    const light = { ...cube, name: "Light", type: "LIGHT" };
    expect(objectContext(light, null, ops()).actions.find((a) => a.id === "material")?.disabled).toBe(true);
  });

  it("opens a sub-menu instead of acting", () => {
    const o = ops();
    void objectContext(cube, null, o).actions[0].execute();
    expect(o.openMenu).toHaveBeenCalledWith("move");
    expect(o.send).not.toHaveBeenCalled();
  });

  it("each sub-menu choice is one task that names the object, and closes the menu", () => {
    const o = ops();
    const move = objectContext(cube, "move", o);
    expect(move.id).toBe("three-d.object.move");
    expect(move.actions.map((a) => a.label)).toEqual(["Left", "Right", "Up", "Down", "Forward", "Back"]);
    void move.actions[2].execute();
    expect(o.openMenu).toHaveBeenCalledWith(null);
    expect(o.send).toHaveBeenCalledWith('Move the object "Cube" by +1 on the world Z axis.');

    const material = objectContext(cube, "material", ops());
    expect(material.actions.map((a) => a.label)).toEqual(["Red", "Blue", "Metal", "Glass", "Wood", "White"]);
    expect(objectContext(cube, "scale", ops()).actions.map((a) => a.label)).toEqual(["Bigger", "Smaller", "Taller", "Wider"]);
  });
});
