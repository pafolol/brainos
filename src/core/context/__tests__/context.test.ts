import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContextEngine, paginate } from "../ContextEngine";
import { ContextRegistry } from "../ContextRegistry";
import { isSlotId, slotId, slotPosition, type ContextAction } from "../types";

const action = (id: string, extra: Partial<ContextAction> = {}): ContextAction => ({
  id,
  label: id,
  execute: vi.fn(),
  ...extra,
});

function setup(dwellMs = 0) {
  const registry = new ContextRegistry();
  const onError = vi.fn();
  const engine = new ContextEngine({ registry, dwellMs, onError });
  return { registry, engine, onError };
}

const labels = (engine: ContextEngine) => engine.getState().slots.map((slot) => slot.action?.label ?? null);

describe("slot ids", () => {
  it("round-trips positions and recognises slots", () => {
    expect(slotId(2)).toBe("context-action-2");
    expect(slotPosition("context-action-2")).toBe(2);
    expect(slotPosition("code.file.a")).toBeNull();
    expect(isSlotId("context-action-4")).toBe(true);
    expect(isSlotId("code")).toBe(false);
  });
});

describe("ContextRegistry", () => {
  it("only asks providers of the active scope", () => {
    const { registry } = setup();
    registry.register({ id: "home", scope: "home", resolve: () => ({ id: "home.ctx", actions: [action("open")] }) });
    registry.register({ id: "code", scope: "module:code", resolve: () => ({ id: "code.ctx", actions: [action("run")] }) });
    expect(registry.resolve({ scope: "home", moduleId: null, entityId: null })?.id).toBe("home.ctx");
    expect(registry.resolve({ scope: "module:code", moduleId: "code", entityId: null })?.id).toBe("code.ctx");
    expect(registry.resolve({ scope: "module:files", moduleId: "files", entityId: null })).toBeNull();
  });

  it("lets a specific provider override the module-wide fallback", () => {
    const { registry } = setup();
    registry.register({ id: "fallback", scope: "s", priority: 0, resolve: () => ({ id: "module", actions: [action("a")] }) });
    registry.register({
      id: "entity",
      scope: "s",
      priority: 10,
      resolve: ({ entityId }) => (entityId === "thing" ? { id: "entity", actions: [action("b")] } : null),
    });
    expect(registry.resolve({ scope: "s", moduleId: null, entityId: "thing" })?.id).toBe("entity");
    expect(registry.resolve({ scope: "s", moduleId: null, entityId: "other" })?.id).toBe("module");
  });

  it("removes a provider when its registration is disposed", () => {
    const { registry } = setup();
    const off = registry.register({ id: "p", scope: "s", resolve: () => ({ id: "c", actions: [action("a")] }) });
    off();
    expect(registry.resolve({ scope: "s", moduleId: null, entityId: null })).toBeNull();
  });

  it("survives a provider that throws", () => {
    const { registry } = setup();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    registry.register({
      id: "bad",
      scope: "s",
      priority: 5,
      resolve: () => {
        throw new Error("boom");
      },
    });
    registry.register({ id: "good", scope: "s", resolve: () => ({ id: "ok", actions: [action("a")] }) });
    expect(registry.resolve({ scope: "s", moduleId: null, entityId: null })?.id).toBe("ok");
    error.mockRestore();
  });
});

describe("paginate", () => {
  it("keeps four actions on one page and pages longer lists three at a time", () => {
    const four = ["a", "b", "c", "d"].map((id) => action(id));
    expect(paginate(four, 4)).toHaveLength(1);
    const seven = ["a", "b", "c", "d", "e", "f", "g"].map((id) => action(id));
    expect(paginate(seven, 4).map((page) => page.length)).toEqual([3, 3, 1]);
  });
});

describe("ContextEngine", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("lays the actions of the context out in four slots", () => {
    const { registry, engine } = setup();
    registry.register({ id: "p", scope: "home", resolve: () => ({ id: "c", actions: [action("Open"), action("Info")] }) });
    expect(labels(engine)).toEqual(["Open", "Info", null, null]);
    expect(engine.getState().slots.map((slot) => slot.id)).toEqual([1, 2, 3, 4].map(slotId));
  });

  it("changes the actions when the entity changes", () => {
    const { registry, engine } = setup();
    registry.register({
      id: "p",
      scope: "home",
      resolve: ({ entityId }) => (entityId ? { id: `ctx.${entityId}`, actions: [action(`Open ${entityId}`)] } : null),
    });
    expect(engine.getState().context).toBeNull();
    engine.considerEntity("code");
    expect(labels(engine)[0]).toBe("Open code");
    engine.considerEntity("files");
    expect(labels(engine)[0]).toBe("Open files");
  });

  it("changes the actions when the state behind a provider changes", () => {
    const { registry, engine } = setup();
    let status = "working";
    registry.register({
      id: "p",
      scope: "home",
      resolve: () => ({ id: `agent.${status}`, actions: [action(status === "working" ? "Stop" : "Accept")] }),
    });
    expect(labels(engine)[0]).toBe("Stop");
    status = "changed";
    registry.invalidate();
    expect(labels(engine)[0]).toBe("Accept");
    expect(engine.getState().context?.id).toBe("agent.changed");
  });

  it("waits for the dwell time before a target becomes the entity", () => {
    const { engine } = setup(280);
    engine.considerEntity("a");
    vi.advanceTimersByTime(100);
    engine.considerEntity("b"); // passed over "a" on the way
    vi.advanceTimersByTime(279);
    expect(engine.getState().entityId).toBeNull();
    vi.advanceTimersByTime(1);
    expect(engine.getState().entityId).toBe("b");
  });

  it("keeps the entity when focus or gaze moves onto an action slot", () => {
    const { engine } = setup(280);
    engine.setEntity("code.preview.el.1");
    engine.considerEntity("other");
    engine.considerEntity(slotId(2)); // travelled to the bar before the dwell ended
    vi.advanceTimersByTime(1000);
    expect(engine.getState().entityId).toBe("code.preview.el.1");
  });

  it("forgets the entity when the scope changes", () => {
    const { engine } = setup();
    engine.considerEntity("code");
    engine.setScope("module:code", "code");
    expect(engine.getState()).toMatchObject({ entityId: null, scope: "module:code", moduleId: "code" });
  });

  it("executes the action in a slot", async () => {
    const { registry, engine } = setup();
    const run = vi.fn();
    registry.register({
      id: "p",
      scope: "home",
      resolve: () => ({ id: "c", actions: [action("a"), action("b", { execute: run })] }),
    });
    expect(await engine.executeSlot(2)).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(await engine.executeSlot(4)).toBe(false); // empty slot
  });

  it("does not execute a disabled action", async () => {
    const { registry, engine } = setup();
    const run = vi.fn();
    registry.register({
      id: "p",
      scope: "home",
      resolve: () => ({ id: "c", actions: [action("a", { disabled: true, execute: run })] }),
    });
    expect(await engine.executeSlot(1)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("reports an action that fails instead of throwing", async () => {
    const { registry, engine, onError } = setup();
    registry.register({
      id: "p",
      scope: "home",
      resolve: () => ({ id: "c", actions: [action("a", { execute: () => Promise.reject(new Error("nope")) })] }),
    });
    expect(await engine.executeSlot(1)).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(engine.getState().runningActionId).toBeNull();
  });

  it("asks for confirmation before a dangerous action, and runs it only once confirmed", async () => {
    const { registry, engine } = setup();
    const run = vi.fn();
    registry.register({
      id: "p",
      scope: "home",
      resolve: () => ({ id: "c", label: "File", actions: [action("Undo", { danger: true, execute: run })] }),
    });

    await engine.executeSlot(1);
    expect(run).not.toHaveBeenCalled();
    expect(engine.getState().confirming).toBe(true);
    expect(labels(engine)).toEqual(["Yes, undo", "Cancel", null, null]);

    await engine.executeSlot(1);
    expect(run).toHaveBeenCalledOnce();
    expect(engine.getState().confirming).toBe(false);
    expect(labels(engine)[0]).toBe("Undo");
  });

  it("runs nothing when a confirmation is cancelled, and restores the actions", async () => {
    const { registry, engine } = setup();
    const run = vi.fn();
    registry.register({
      id: "p",
      scope: "home",
      resolve: () => ({ id: "c", actions: [action("Delete", { danger: true, execute: run })] }),
    });
    await engine.executeSlot(1);
    await engine.executeSlot(2);
    expect(run).not.toHaveBeenCalled();
    expect(engine.getState().confirming).toBe(false);
    expect(labels(engine)[0]).toBe("Delete");
  });

  it("pages through more than four actions with MORE", async () => {
    const { registry, engine } = setup();
    const actions = ["a", "b", "c", "d", "e"].map((id) => action(id));
    registry.register({ id: "p", scope: "home", resolve: () => ({ id: "c", actions }) });
    expect(labels(engine)).toEqual(["a", "b", "c", "More"]);
    await engine.executeSlot(4);
    expect(labels(engine)).toEqual(["d", "e", null, "More"]);
    await engine.executeSlot(4);
    expect(labels(engine)).toEqual(["a", "b", "c", "More"]);
  });

  it("returns to the first page when the situation changes", async () => {
    const { registry, engine } = setup();
    let id = "one";
    const actions = ["a", "b", "c", "d", "e"].map((name) => action(name));
    registry.register({ id: "p", scope: "home", resolve: () => ({ id, actions }) });
    await engine.executeSlot(4);
    expect(engine.getState().page).toBe(1);
    id = "two";
    registry.invalidate();
    expect(engine.getState().page).toBe(0);
  });

  it("stays quiet when a provider re-registers with nothing visibly different, but runs its newest code", async () => {
    const { registry, engine } = setup();
    const first = vi.fn();
    const second = vi.fn();
    registry.register({ id: "p", scope: "home", resolve: () => ({ id: "c", label: "L", actions: [action("Go", { execute: first })] }) });
    const listener = vi.fn();
    engine.subscribe(listener);
    const before = engine.getState();

    // What a React component does on every render: same content, new closures.
    registry.register({ id: "p", scope: "home", resolve: () => ({ id: "c", label: "L", actions: [action("Go", { execute: second })] }) });
    expect(listener).not.toHaveBeenCalled();
    expect(engine.getState()).toBe(before);

    await engine.executeSlot(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("notifies subscribers of changes", () => {
    const { engine } = setup();
    const listener = vi.fn();
    const off = engine.subscribe(listener);
    engine.setEntity("code");
    expect(listener).toHaveBeenCalled();
    off();
    listener.mockClear();
    engine.setEntity("files");
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("an entity with no actions of its own", () => {
  const open = () => action("select", { label: "Select" });
  function withFallback() {
    const registry = new ContextRegistry();
    const engine = new ContextEngine({
      registry,
      dwellMs: 0,
      entityFallback: (id) => (id.startsWith("plain.") ? { label: `the ${id}`, action: open() } : null),
    });
    engine.setScope("module:files", "files");
    return { registry, engine };
  }

  it("is offered its own activation, so selecting it always leads somewhere", () => {
    const { engine } = withFallback();
    engine.setEntity("plain.file");
    expect(engine.getState().context?.label).toBe("the plain.file");
    expect(labels(engine)).toEqual(["Select", null, null, null]);
  });

  it("leads the screen's supplementary actions rather than replacing them", () => {
    const { registry, engine } = withFallback();
    registry.register({
      id: "files",
      scope: "module:files",
      resolve: () => ({ id: "files.general", actions: [action("refresh")], supplementary: true }),
    });
    engine.setEntity("plain.file");
    expect(labels(engine)).toEqual(["Select", "refresh", null, null]);
    engine.setEntity(null);
    expect(labels(engine)).toEqual(["refresh", null, null, null]);
  });

  it("is left alone when a provider answers for it, or nothing can be done with it", () => {
    const { registry, engine } = withFallback();
    registry.register({
      id: "files.entity",
      scope: "module:files",
      priority: 10,
      resolve: ({ entityId }) => (entityId === "plain.special" ? { id: "files.special", actions: [action("rename")] } : null),
    });
    engine.setEntity("plain.special");
    expect(labels(engine)).toEqual(["rename", null, null, null]);
    engine.setEntity("other.thing");
    expect(engine.getState().context).toBeNull();
  });

  it("does not push in front of what the module says is happening", () => {
    const { registry, engine } = withFallback();
    registry.register({
      id: "code.agent",
      scope: "module:files",
      resolve: () => ({ id: "agent.waiting", actions: [action("Allow"), action("Deny"), action("Stop")] }),
    });
    engine.setEntity("plain.file");
    expect(labels(engine)).toEqual(["Allow", "Deny", "Stop", null]);
  });
});
