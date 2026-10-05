import { describe, expect, it } from "vitest";
import { AimCorrection } from "../aim";

describe("AimCorrection", () => {
  it("takes the whole error out when aiming", () => {
    const aim = new AimCorrection();
    aim.aimAt({ x: 560, y: 340 }, { x: 500, y: 300 });
    expect(aim.apply({ x: 560, y: 340 })).toEqual({ x: 500, y: 300 });
  });

  it("closes in on a steady offset from kept presses", () => {
    const aim = new AimCorrection({ gain: 0.35, maxPx: 400 });
    const offset = { x: 70, y: -30 };
    for (let i = 0; i < 12; i++) {
      // The eye looks at the key's centre; the tracker adds the offset.
      const seen = aim.apply({ x: 300 + offset.x, y: 200 + offset.y });
      aim.learn(seen, { x: 300, y: 200 });
    }
    expect(aim.current.x).toBeCloseTo(offset.x, 0);
    expect(aim.current.y).toBeCloseTo(offset.y, 0);
  });

  it("never corrects more than its ceiling", () => {
    const aim = new AimCorrection({ gain: 1, maxPx: 100 });
    aim.aimAt({ x: 900, y: 0 }, { x: 0, y: 0 });
    expect(Math.hypot(aim.current.x, aim.current.y)).toBeCloseTo(100);
  });
});
