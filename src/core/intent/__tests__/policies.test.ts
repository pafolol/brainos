import { describe, expect, it, vi } from "vitest";
import { IntentEngine, type IntentEnvironment } from "../IntentEngine";
import { ConfirmationPolicy, ContextMenuPolicy, KeyboardPolicy, NavigationPolicy } from "../policies";
import type { Interaction, IntentPolicy } from "../types";

type Config = ReturnType<IntentEnvironment["getConfig"]>;

function engine(overrides: Partial<IntentEnvironment> = {}, config: Partial<Config> = {}) {
  const dispatch = vi.fn();
  const env: IntentEnvironment = {
    dispatch,
    getConfig: () => ({
      bciEnabled: true,
      ssvepThreshold: 0.6,
      requireGazeAgreement: false,
      gazeEnabled: true,
      gazeSmoothing: 0,
      gazeMinConfidence: 0.3,
      ...config,
    }),
    getFocusedId: () => null,
    getGazeTargetId: () => null,
    targetExists: () => true,
    targetAt: () => null,
    setGaze: vi.fn(),
    ...overrides,
  };
  return { intent: new IntentEngine(env), dispatch };
}

const slot = (label: string | null, extra: Partial<NonNullable<Interaction["slot"]>> = {}): Interaction => ({
  mode: "context-menu",
  slot: { position: 2, label, disabled: false, entityLabel: "Heading", ...extra },
});

describe("navigation", () => {
  it("turns a confident SSVEP into FOCUS then SELECT", () => {
    const { intent, dispatch } = engine();
    const decision = intent.signal({ kind: "ssvep", target: "code", confidence: 0.9 });
    expect(decision).toMatchObject({ accepted: true, mode: "navigation" });
    expect(dispatch.mock.calls).toEqual([
      [{ type: "FOCUS", target: "code" }, "ssvep"],
      [{ type: "SELECT" }, "ssvep"],
    ]);
  });

  it("rejects a weak SSVEP, an unknown target, and a switched-off BCI", () => {
    expect(engine().intent.signal({ kind: "ssvep", target: "code", confidence: 0.3 })?.accepted).toBe(false);
    const missing = engine({ targetExists: () => false });
    expect(missing.intent.signal({ kind: "ssvep", target: "x", confidence: 0.9 })?.accepted).toBe(false);
    const off = engine({}, { bciEnabled: false });
    expect(off.intent.signal({ kind: "ssvep", target: "code", confidence: 0.9 })?.accepted).toBe(false);
    expect(off.dispatch).not.toHaveBeenCalled();
  });

  it("can require gaze to agree", () => {
    const away = engine({ getGazeTargetId: () => "files" }, { requireGazeAgreement: true });
    expect(away.intent.signal({ kind: "ssvep", target: "code", confidence: 0.9 })?.accepted).toBe(false);
    const on = engine({ getGazeTargetId: () => "code" }, { requireGazeAgreement: true });
    expect(on.intent.signal({ kind: "ssvep", target: "code", confidence: 0.9 })?.accepted).toBe(true);
  });
});

describe("context menu", () => {
  it("activates the slot in place instead of moving focus", () => {
    const { intent, dispatch } = engine({ getInteraction: () => slot("Restyle") });
    const decision = intent.signal({ kind: "ssvep", target: "context-action-2", confidence: 0.92 });
    expect(decision).toMatchObject({ accepted: true, mode: "context-menu" });
    expect(decision?.reason).toContain("Restyle");
    expect(decision?.reason).toContain("Heading");
    expect(dispatch.mock.calls).toEqual([[{ type: "ACTIVATE", target: "context-action-2" }, "ssvep"]]);
  });

  it("does not demand gaze on the slot even when navigation requires gaze", () => {
    const { intent } = engine(
      { getInteraction: () => slot("Edit"), getGazeTargetId: () => "code.preview.el.0" },
      { requireGazeAgreement: true },
    );
    expect(intent.signal({ kind: "ssvep", target: "context-action-2", confidence: 0.9 })?.accepted).toBe(true);
  });

  it("rejects empty and disabled slots and weak signals", () => {
    const run = (interaction: Interaction, confidence = 0.9) => {
      const { intent, dispatch } = engine({ getInteraction: () => interaction });
      const decision = intent.signal({ kind: "ssvep", target: "context-action-2", confidence });
      expect(dispatch).not.toHaveBeenCalled();
      return decision;
    };
    expect(run(slot(null))?.reason).toMatch(/empty/);
    expect(run(slot("Test", { disabled: true }))?.reason).toMatch(/not available/);
    expect(run(slot("Edit"), 0.4)?.reason).toMatch(/below/);
  });
});

describe("policy switching", () => {
  it("picks the policy from the interaction the target belongs to", () => {
    const modes: string[] = [];
    const spy = (mode: string): IntentPolicy => ({
      evaluate: () => {
        modes.push(mode);
        return null;
      },
    });
    const interactions: Record<string, Interaction> = {
      code: { mode: "navigation" },
      "context-action-1": slot("Accept"),
      "context-action-2": { ...slot("Yes, undo"), mode: "confirmation" },
      "key:a": { mode: "keyboard" },
    };
    const { intent } = engine({ getInteraction: (target) => interactions[target] });
    intent.setPolicy(spy("navigation"), "navigation");
    intent.setPolicy(spy("context-menu"), "context-menu");
    intent.setPolicy(spy("confirmation"), "confirmation");
    intent.setPolicy(spy("keyboard"), "keyboard");
    for (const target of Object.keys(interactions)) intent.signal({ kind: "ssvep", target, confidence: 0.9 });
    expect(modes).toEqual(["navigation", "context-menu", "confirmation", "keyboard"]);
  });

  it("defaults to navigation when nothing classifies the target", () => {
    const { intent } = engine();
    expect(intent.signal({ kind: "ssvep", target: "code", confidence: 0.9 })?.mode).toBe("navigation");
    expect(intent.getPolicy("navigation")).toBeInstanceOf(NavigationPolicy);
    expect(intent.getPolicy("context-menu")).toBeInstanceOf(ContextMenuPolicy);
    expect(intent.getPolicy("confirmation")).toBeInstanceOf(ConfirmationPolicy);
    expect(intent.getPolicy("keyboard")).toBeInstanceOf(KeyboardPolicy);
  });

  it("needs a stronger signal to confirm than to choose", () => {
    const confirming: Interaction = { ...slot("Yes, undo"), mode: "confirmation" };
    const { intent, dispatch } = engine({ getInteraction: () => confirming });
    expect(intent.signal({ kind: "ssvep", target: "context-action-1", confidence: 0.7 })?.accepted).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
    expect(intent.signal({ kind: "ssvep", target: "context-action-1", confidence: 0.85 })?.accepted).toBe(true);
  });

  it("turns a SSVEP on a key target into text", () => {
    const { intent, dispatch } = engine({ getInteraction: () => ({ mode: "keyboard" }) });
    intent.signal({ kind: "ssvep", target: "key:h", confidence: 0.9 });
    expect(dispatch.mock.calls).toEqual([[{ type: "TEXT", value: "h" }, "ssvep"]]);
  });

  it("tells listeners which mode decided, accepted or not", () => {
    const { intent } = engine({ getInteraction: () => slot("Edit") });
    const records: string[] = [];
    intent.subscribe((record) => records.push(`${record.decision.mode}:${record.decision.accepted}`));
    intent.signal({ kind: "ssvep", target: "context-action-2", confidence: 0.9 });
    intent.signal({ kind: "ssvep", target: "context-action-2", confidence: 0.1 });
    expect(records).toEqual(["context-menu:true", "context-menu:false"]);
  });
});
