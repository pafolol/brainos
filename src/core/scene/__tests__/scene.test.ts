import { describe, expect, it, vi } from "vitest";
import { BlenderBridge, START_SERVER_EXPR } from "../BlenderBridge";
import { MockSceneBridge } from "../MockSceneBridge";
import { EMPTY_SCENE, SceneController, type SceneView } from "../SceneController";
import type { SceneBridge, SceneObject, SceneSnapshot } from "../types";
import { describeObject, isOnScreen, sceneContext, targetRect } from "../types";

const cube: SceneObject = {
  name: "Cube",
  type: "MESH",
  location: [0, 0, 2],
  dimensions: [2, 2, 2],
  selected: true,
  materials: ["Bright Red"],
  rect: { left: 0.445, top: 0.294, width: 0.11, height: 0.186 },
};
const light: SceneObject = { ...cube, name: "Light", type: "LIGHT", materials: [], selected: false, rect: { left: 0.64, top: 0.15, width: 0, height: 0 } };

describe("scene helpers", () => {
  it("gives sizeless objects a rectangle large enough to look at, centred on them", () => {
    const rect = targetRect(light.rect!);
    expect(rect.width).toBeCloseTo(0.05);
    expect(rect.height).toBeCloseTo(0.08);
    expect(rect.left + rect.width / 2).toBeCloseTo(0.64);
    expect(rect.top + rect.height / 2).toBeCloseTo(0.15);
  });

  it("leaves large rectangles alone and keeps small ones inside the image", () => {
    expect(targetRect(cube.rect!)).toEqual(cube.rect);
    const corner = targetRect({ left: 0.995, top: 0.0, width: 0, height: 0 });
    expect(corner.left + corner.width).toBeLessThanOrEqual(1);
    expect(corner.top).toBeGreaterThanOrEqual(0);
  });

  it("knows what is on screen", () => {
    expect(isOnScreen(cube.rect)).toBe(true);
    expect(isOnScreen(null)).toBe(false);
    expect(isOnScreen({ left: 1.2, top: 0.5, width: 0.1, height: 0.1 })).toBe(false);
    expect(isOnScreen({ left: -0.05, top: 0.5, width: 0.1, height: 0.1 })).toBe(true);
  });

  it("describes an object precisely enough for an agent", () => {
    expect(describeObject(cube)).toBe('"Cube" (MESH, location (0, 0, 2), dimensions (2, 2, 2), materials: Bright Red)');
  });

  it("puts the selection and the rest of the scene into the agent's context", () => {
    const snapshot: SceneSnapshot = { scene: "Scene", objects: [cube, light], image: null, width: 0, height: 0 };
    const withSelection = sceneContext(snapshot, cube);
    expect(withSelection).toContain("Blender MCP tools");
    expect(withSelection).toContain('The user has selected the object "Cube"');
    expect(withSelection).toContain("Other objects in the scene: Light (LIGHT).");
    const without = sceneContext(snapshot, null);
    expect(without).not.toContain("has selected");
    expect(without).toContain("Cube (MESH), Light (LIGHT)");
  });
});

describe("BlenderBridge", () => {
  const reply = (printed: string) => JSON.stringify({ status: "success", result: { executed: true, result: printed } });

  function bridge(handler: (message: { type: string; params: { code?: string } }) => string | null) {
    const sent: { type: string; params: { code?: string } }[] = [];
    const launcher = vi.fn(async () => true);
    const transport = vi.fn(async (payload: string) => {
      const message = JSON.parse(payload);
      sent.push(message);
      return handler(message);
    });
    return { bridge: new BlenderBridge(transport, launcher), sent, launcher };
  }

  it("is available when the add-on answers a ping, and not when nothing listens", async () => {
    const up = bridge(() => JSON.stringify({ status: "success", result: { pong: true } }));
    expect(await up.bridge.connect()).toMatchObject({ available: true });
    expect(up.sent[0]).toEqual({ type: "ping", params: {} });
    const down = bridge(() => null);
    expect((await down.bridge.connect()).available).toBe(false);
  });

  it("launches Blender with the expression that starts the add-on's server", async () => {
    const { bridge: b, launcher } = bridge(() => null);
    await b.launch();
    expect(launcher).toHaveBeenCalledWith(["--python-expr", START_SERVER_EXPR]);
    // The native launcher refuses these characters; the expression must not need them.
    expect(START_SERVER_EXPR).not.toMatch(/[&|<>^"%]/);
  });

  it("reads a snapshot past the add-on's own log lines and wraps the image as a data URL", async () => {
    const data = { scene: "Scene", objects: [cube], image: "QUJD", width: 900, height: 557 };
    const { bridge: b, sent } = bridge(() => reply(`Getting scene info...\n[BlenderMCP] note\n__BRAINOS__${JSON.stringify(data)}\n`));
    const snapshot = await b.snapshot();
    expect(sent[0].type).toBe("execute_code");
    expect(snapshot.objects).toEqual([cube]);
    expect(snapshot.image).toBe("data:image/jpeg;base64,QUJD");
    expect(snapshot).toMatchObject({ width: 900, height: 557 });
  });

  it("fails clearly when Blender returns nothing usable or an error", async () => {
    await expect(bridge(() => reply("no marker here")).bridge.snapshot()).rejects.toThrow(/no scene data/);
    await expect(bridge(() => JSON.stringify({ status: "error", message: "boom" })).bridge.snapshot()).rejects.toThrow("boom");
    await expect(bridge(() => null).bridge.snapshot()).rejects.toThrow(/not reachable/);
  });

  it("selects by name with the name safely quoted", async () => {
    const { bridge: b, sent } = bridge(() => reply(""));
    await b.select('Wei"rd\\Name');
    expect(sent[0].params.code).toContain('bpy.data.objects.get("Wei\\"rd\\\\Name")');
  });

  it("checkpoints, undoes and redoes through Blender's own undo stack", async () => {
    const { bridge: b, sent } = bridge(() => reply(""));
    await b.checkpoint("BrainOS: after task");
    await b.undo();
    await b.redo();
    expect(sent[0].params.code).toContain('bpy.ops.ed.undo_push(message="BrainOS: after task")');
    expect(sent[1].params.code).toContain("bpy.ops.ed.undo()");
    expect(sent[2].params.code).toContain("bpy.ops.ed.redo()");
  });
});

describe("SceneController", () => {
  function setup(overrides: Partial<SceneBridge> = {}) {
    const calls: string[] = [];
    const snapshot: SceneSnapshot = { scene: "Scene", objects: [cube, light], image: "img", width: 9, height: 5 };
    const bridge: SceneBridge = {
      name: "Blender",
      connect: async () => ({ available: true, detail: "ok" }),
      launch: async () => true,
      snapshot: async () => (calls.push("snapshot"), snapshot),
      select: async (name) => void calls.push(`select ${name}`),
      checkpoint: async (label) => void calls.push(`checkpoint ${label}`),
      undo: async () => void calls.push("undo"),
      redo: async () => void calls.push("redo"),
      ...overrides,
    };
    let view: SceneView = EMPTY_SCENE;
    const reports: string[] = [];
    const controller = new SceneController({
      createBridge: () => bridge,
      getView: () => view,
      setView: (patch) => {
        view = { ...view, ...patch };
      },
      report: (title) => reports.push(title),
      launchTimeoutMs: 50,
    });
    return { controller, view: () => view, calls, reports };
  }

  it("connects and reads the scene", async () => {
    const { controller, view } = setup();
    expect((await controller.connect()).available).toBe(true);
    expect(view().snapshot?.objects).toHaveLength(2);
    expect(controller.object("Cube")?.type).toBe("MESH");
    expect(controller.object("Nope")).toBeNull();
  });

  it("reports an unreachable tool without a snapshot", async () => {
    const { controller, view } = setup({ connect: async () => ({ available: false, detail: "not running" }) });
    await controller.connect();
    expect(view()).toMatchObject({ availability: { available: false }, snapshot: null });
  });

  it("marks the tool unavailable when it disappears mid-session", async () => {
    let alive = true;
    const { controller, view } = setup({
      snapshot: async () => {
        if (!alive) throw new Error("Blender is not reachable");
        return { scene: "Scene", objects: [], image: null, width: 0, height: 0 };
      },
    });
    await controller.connect();
    alive = false;
    await controller.refresh();
    expect(view().availability).toMatchObject({ available: false, detail: "Blender is not reachable" });
  });

  it("selects only objects that exist", async () => {
    const { controller, calls } = setup();
    await controller.connect();
    await controller.select("Light");
    await controller.select("Ghost");
    expect(calls.filter((c) => c.startsWith("select"))).toEqual(["select Light"]);
  });

  it("brackets tasks with undo checkpoints: one baseline, then one after each task", async () => {
    const { controller, calls, view } = setup();
    await controller.connect();
    await controller.beginTask();
    await controller.endTask();
    await controller.beginTask();
    await controller.endTask();
    expect(calls.filter((c) => c.startsWith("checkpoint"))).toEqual([
      "checkpoint BrainOS: before task",
      "checkpoint BrainOS: after task",
      "checkpoint BrainOS: after task",
    ]);
    expect(view()).toMatchObject({ undoable: 2, redoable: 0 });
  });

  it("undoes and redoes whole tasks, and does nothing when there is nothing to undo", async () => {
    const { controller, calls, view } = setup();
    await controller.connect();
    await controller.undo();
    expect(calls).not.toContain("undo");

    await controller.beginTask();
    await controller.endTask();
    await controller.undo();
    expect(view()).toMatchObject({ undoable: 0, redoable: 1 });
    await controller.redo();
    expect(view()).toMatchObject({ undoable: 1, redoable: 0 });
    expect(calls.filter((c) => c === "undo" || c === "redo")).toEqual(["undo", "redo"]);
  });

  it("a new task discards what could have been redone", async () => {
    const { controller, view } = setup();
    await controller.connect();
    await controller.beginTask();
    await controller.endTask();
    await controller.undo();
    await controller.beginTask();
    await controller.endTask();
    expect(view()).toMatchObject({ undoable: 1, redoable: 0 });
  });

  it("says so when the tool cannot be launched", async () => {
    const { controller, reports } = setup({ launch: async () => false });
    expect(await controller.launch()).toBe(false);
    expect(reports[0]).toMatch(/Could not open Blender/);
  });
});

describe("MockSceneBridge", () => {
  it("offers a sample scene whose selection can change", async () => {
    const bridge = new MockSceneBridge();
    expect((await bridge.connect()).available).toBe(true);
    await bridge.select("Light");
    const snapshot = await bridge.snapshot();
    expect(snapshot.objects.find((o) => o.selected)?.name).toBe("Light");
    expect(snapshot.image).toMatch(/^data:image\/svg/);
    expect(await bridge.launch()).toBe(false);
  });
});
