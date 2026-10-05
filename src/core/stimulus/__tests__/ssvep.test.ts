import { describe, expect, it, vi } from "vitest";
import { IntentEngine, type IntentEnvironment } from "../../intent/IntentEngine";
import { parseSignal } from "../../intent/types";
import {
  Arming,
  COMPASS,
  DEFAULT_FREQUENCIES,
  compassOf,
  flickerLevel,
  frequencyProblems,
  positionOf,
  slotForFrequency,
  targetForFrequency,
  RESUME_COOLDOWN_MS,
} from "../ssvep";

describe("compass layout", () => {
  it("puts slot 1 north, then west, south, east", () => {
    expect([1, 2, 3, 4].map(compassOf)).toEqual(["N", "W", "S", "E"]);
    expect(compassOf(5)).toBeNull();
  });

  it("reads a position from a compass point or a slot number", () => {
    expect(COMPASS.map((point) => positionOf(point))).toEqual([1, 2, 3, 4]);
    expect(positionOf("w")).toBe(2);
    expect(positionOf(3)).toBe(3);
    expect(positionOf("4")).toBe(4);
    expect([positionOf("X"), positionOf(0), positionOf(5), positionOf(undefined), positionOf("")]).toEqual([null, null, null, null, null]);
  });
});

describe("frequency to slot", () => {
  it("matches each default frequency to its slot", () => {
    expect(DEFAULT_FREQUENCIES.map((f) => slotForFrequency(f, DEFAULT_FREQUENCIES))).toEqual([1, 2, 3, 4]);
    expect(targetForFrequency(12, DEFAULT_FREQUENCIES)).toBe("context-action-3");
  });

  it("allows for a decoder's rounding, but not a frequency between two slots", () => {
    expect(slotForFrequency(10.3, DEFAULT_FREQUENCIES)).toBe(2);
    expect(slotForFrequency(9.6, DEFAULT_FREQUENCIES)).toBe(2);
    expect(slotForFrequency(11, DEFAULT_FREQUENCIES)).toBeNull();
    expect(slotForFrequency(30, DEFAULT_FREQUENCIES)).toBeNull();
  });

  it("picks the nearer of two close slots", () => {
    expect(slotForFrequency(9.4, [9, 9.6, 12, 15])).toBe(2);
  });

  it("warns about frequencies a decoder would confuse", () => {
    expect(frequencyProblems(DEFAULT_FREQUENCIES)).toEqual([]);
    expect(frequencyProblems([8, 8.5, 12, 15])[0]).toMatch(/N and W are too close/);
    expect(frequencyProblems([7.5, 10, 12, 15])[0]).toMatch(/N and E: one is double/);
  });
});

describe("flicker", () => {
  it("starts dark, peaks half a cycle later and repeats every cycle", () => {
    expect(flickerLevel(10, 0)).toBeCloseTo(0);
    expect(flickerLevel(10, 50)).toBeCloseTo(1);
    expect(flickerLevel(10, 100)).toBeCloseTo(0);
    expect(flickerLevel(10, 25)).toBeCloseTo(0.5);
    expect(flickerLevel(8, 1000 / 8 + 31)).toBeCloseTo(flickerLevel(8, 31));
  });

  it("holds any frequency on any display, because it is sampled, not counted in frames", () => {
    // 12 Hz on a 144 Hz display: count the brightness peaks over one second.
    let peaks = 0;
    const frame = 1000 / 144;
    for (let n = 1; n < 144; n++) {
      const [before, at, after] = [n - 1, n, n + 1].map((k) => flickerLevel(12, k * frame));
      if (at > before && at >= after) peaks++;
    }
    expect(peaks).toBe(12);
  });
});

describe("signals from a decoder", () => {
  it("accepts a detection by frequency, compass point, slot number or target", () => {
    expect(parseSignal({ signal: "ssvep", frequency: 10, confidence: 0.9 })).toEqual({
      kind: "ssvep", target: "", confidence: 0.9, frequency: 10,
    });
    expect(parseSignal({ signal: "ssvep", position: "S" })).toEqual({ kind: "ssvep", target: "context-action-3", confidence: 1 });
    expect(parseSignal({ signal: "ssvep", position: 2 })).toMatchObject({ target: "context-action-2" });
    expect(parseSignal({ signal: "ssvep", target: "code" })).toMatchObject({ target: "code" });
  });

  it("refuses a detection that says nothing usable, and the retired signal", () => {
    expect(parseSignal({ signal: "ssvep" })).toBeNull();
    expect(parseSignal({ signal: "ssvep", frequency: -3 })).toBeNull();
    expect(parseSignal({ signal: "ssvep", position: "Q" })).toBeNull();
    expect(parseSignal({ signal: "p300", target: "code" })).toBeNull();
  });

  it("refuses a frequency that belongs to no action, with a reason", () => {
    const dispatch = vi.fn();
    const env: IntentEnvironment = {
      dispatch,
      getConfig: () => ({
        bciEnabled: true, ssvepThreshold: 0.6, requireGazeAgreement: false,
        gazeEnabled: true, gazeSmoothing: 0, gazeMinConfidence: 0.3,
      }),
      getFocusedId: () => null,
      getGazeTargetId: () => null,
      targetExists: () => true,
      targetAt: () => null,
      setGaze: vi.fn(),
    };
    const decision = new IntentEngine(env).signal({ kind: "ssvep", target: "", confidence: 0.95, frequency: 11 });
    expect(decision).toMatchObject({ accepted: false });
    expect(decision?.reason).toContain("11 Hz");
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe("when the markers flicker", () => {
  const entity = "code.preview.el.3";

  it("stays dark until something is selected on purpose", () => {
    const arming = new Arming();
    expect(arming.update({ entityId: null, now: 0 })).toBe(false);
    expect(arming.update({ entityId: entity, now: 10 })).toBe(false);
    expect(arming.reading(10)).toBe(false);
    expect(arming.startsAfter(10)).toBeNull();
  });

  it("leaves time to read the actions, then flickers until one is chosen", () => {
    const arming = new Arming();
    arming.select(entity, 1000, 4000);
    expect(arming.update({ entityId: entity, now: 1001 })).toBe(false);
    expect(arming.reading(1001)).toBe(true);
    expect(arming.startsAfter(1001)).toBe(5000);
    expect(arming.update({ entityId: entity, now: 4999 })).toBe(false);
    expect(arming.update({ entityId: entity, now: 5000 })).toBe(true);
    expect(arming.reading(5000)).toBe(false);
    // No time limit: it keeps going until a choice.
    expect(arming.update({ entityId: entity, now: 10 * 60_000 })).toBe(true);
    arming.cancel();
    expect(arming.update({ entityId: entity, now: 10 * 60_000 + 1 })).toBe(false);
  });

  it("starts at once when the reading time is set to zero", () => {
    const arming = new Arming();
    arming.select(entity, 1000, 0);
    expect(arming.update({ entityId: entity, now: 1000 })).toBe(true);
  });

  it("stops, even mid-read, when the selection changes by other means", () => {
    const arming = new Arming();
    arming.select(entity, 0, 4000);
    expect(arming.update({ entityId: "other", now: 2000 })).toBe(false);
    expect(arming.reading(2000)).toBe(false);
    expect(arming.update({ entityId: entity, now: 6000 })).toBe(false);
  });

  it("works the same for the action row, with whatever is selected at the time", () => {
    const arming = new Arming();
    arming.select(null, 0, 3000);
    expect(arming.update({ entityId: null, now: 2999 })).toBe(false);
    expect(arming.update({ entityId: null, now: 3000 })).toBe(true);
    expect(arming.update({ entityId: null, now: 90_000 })).toBe(true);
  });

  it("announces the flicker after a selection, and resumes quietly for further options", () => {
    const arming = new Arming();
    arming.select(entity, 0, 1500);
    expect(arming.announcing(100)).toBe(true);
    expect(arming.announcing(1500)).toBe(false);

    // A choice that opened more options: same selection, a short rest, no announcement.
    arming.cancel();
    arming.resume(entity, 5000, RESUME_COOLDOWN_MS);
    expect(arming.reading(5001)).toBe(true);
    expect(arming.announcing(5001)).toBe(false);
    expect(arming.update({ entityId: entity, now: 5000 + RESUME_COOLDOWN_MS - 1 })).toBe(false);
    expect(arming.update({ entityId: entity, now: 5000 + RESUME_COOLDOWN_MS })).toBe(true);
    // The selection going away still ends it.
    expect(arming.update({ entityId: "other", now: 9000 })).toBe(false);
  });

  it("needs a new selection after every choice", () => {
    const arming = new Arming();
    arming.select(entity, 0, 0);
    arming.cancel();
    expect(arming.update({ entityId: entity, now: 5000 })).toBe(false);
    arming.select(entity, 6000, 1000);
    expect(arming.update({ entityId: entity, now: 7000 })).toBe(true);
  });
});
