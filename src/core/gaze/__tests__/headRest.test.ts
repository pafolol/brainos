import { describe, expect, it } from "vitest";
import { HEAD_REACH } from "../calibrationPlan";
import { headOffset, loadHeadRest, saveHeadRest } from "../headRest";

const rest = { yaw: 0.05, pitch: 0.1 };

describe("head position against the calibrated pose", () => {
  it("is centred when the head is where it was calibrated", () => {
    expect(headOffset(rest, rest)).toEqual({ x: 0, y: 0, inside: true });
  });

  it("reaches the edge of the box at the movement the calibration allows for", () => {
    const turned = headOffset({ yaw: rest.yaw + HEAD_REACH.yaw * 0.99, pitch: rest.pitch }, rest);
    expect(turned.x).toBeCloseTo(-0.99);
    expect(turned.inside).toBe(true);
    const nodded = headOffset({ yaw: rest.yaw, pitch: rest.pitch + HEAD_REACH.pitch * 1.01 }, rest);
    expect(nodded.y).toBeGreaterThan(1);
    expect(nodded.inside).toBe(false);
  });

  it("mirrors left and right, like the live view", () => {
    expect(headOffset({ yaw: rest.yaw + 0.1, pitch: rest.pitch }, rest).x).toBeLessThan(0);
    expect(headOffset({ yaw: rest.yaw - 0.1, pitch: rest.pitch }, rest).x).toBeGreaterThan(0);
  });
});

describe("remembering the calibrated pose", () => {
  const storage = () => {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    };
  };

  it("gives back what was saved", () => {
    const store = storage();
    expect(loadHeadRest(store)).toBeNull();
    saveHeadRest({ yaw: 0.07, pitch: -0.02 }, store);
    expect(loadHeadRest(store)).toEqual({ yaw: 0.07, pitch: -0.02 });
  });

  it("ignores a save it cannot read", () => {
    expect(loadHeadRest({ getItem: () => "not json" })).toBeNull();
    expect(loadHeadRest({ getItem: () => '{"yaw":"x"}' })).toBeNull();
  });
});
