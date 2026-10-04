import { describe, expect, it } from "vitest";
import { Dwell } from "../dwell";

/** Feeds the dwell one frame every 16 ms and returns what happened. */
function run(dwell: Dwell, attending: (time: number) => boolean, fromMs: number, toMs: number) {
  let heldSeconds = 0;
  let engagedFrames = 0;
  let last = dwell.update(attending(fromMs), fromMs);
  for (let now = fromMs + 16; now <= toMs; now += 16) {
    last = dwell.update(attending(now), now);
    heldSeconds += last.seconds;
    if (last.engaged) engagedFrames++;
  }
  return { heldSeconds, engagedFrames, last };
}

const make = (toleranceMs = 500) => new Dwell({ dwellMs: 450, toleranceMs });

describe("Dwell", () => {
  it("does nothing for a glance that passes over the control", () => {
    const dwell = make();
    // 200 ms on the control, well short of the wait, then away for good.
    const glance = run(dwell, (t) => t < 200, 0, 1500);
    expect(glance.engagedFrames).toBe(0);
    expect(glance.heldSeconds).toBe(0);
    expect(glance.last.tracking).toBe(false);
  });

  it("fills its progress while waiting and engages only after the wait", () => {
    const dwell = make();
    expect(dwell.update(true, 0)).toMatchObject({ progress: 0, engaged: false, tracking: true });
    for (let now = 16; now <= 224; now += 16) dwell.update(true, now);
    expect(dwell.update(true, 225).progress).toBeCloseTo(0.5, 1);
    for (let now = 240; now <= 432; now += 16) dwell.update(true, now);
    expect(dwell.update(true, 440).engaged).toBe(false);
    expect(dwell.update(true, 460)).toMatchObject({ progress: 1, engaged: true });
  });

  it("acts continuously while attention stays, in proportion to time", () => {
    const held = run(make(), () => true, 0, 1450);
    // Engaged for the second after the 450 ms wait.
    expect(held.heldSeconds).toBeGreaterThan(0.95);
    expect(held.heldSeconds).toBeLessThan(1.05);
  });

  it("keeps going through a brief look away", () => {
    const dwell = make(500);
    run(dwell, () => true, 0, 1000);
    // Eyes wander off for 300 ms, inside the 500 ms tolerance.
    const wander = run(dwell, () => false, 1016, 1316);
    expect(wander.engagedFrames).toBeGreaterThan(15);
    expect(wander.heldSeconds).toBeGreaterThan(0.25);
    expect(wander.last).toMatchObject({ engaged: true, away: true, tracking: true });
    // Back on the control: still going, no new wait.
    const back = run(dwell, () => true, 1332, 1500);
    expect(back.engagedFrames).toBeGreaterThan(8);
  });

  it("stops once attention has been gone for longer than the tolerance", () => {
    const dwell = make(500);
    run(dwell, () => true, 0, 1000);
    const gone = run(dwell, () => false, 1016, 2200);
    expect(gone.last).toMatchObject({ engaged: false, tracking: false });
    // It acted for about the tolerance, then nothing more.
    expect(gone.heldSeconds).toBeGreaterThan(0.45);
    expect(gone.heldSeconds).toBeLessThan(0.56);
  });

  it("stops at once when the tolerance is zero", () => {
    const dwell = make(0);
    run(dwell, () => true, 0, 1000);
    const away = run(dwell, () => false, 1016, 1500);
    expect(away.heldSeconds).toBeLessThan(0.02);
    expect(away.last.tracking).toBe(false);
  });

  it("needs a fresh wait after it has stopped", () => {
    const dwell = make(500);
    run(dwell, () => true, 0, 1000);
    run(dwell, () => false, 1016, 1800); // gone past the tolerance
    const back = run(dwell, () => true, 1816, 2200);
    expect(back.engagedFrames).toBe(0); // only 384 ms back: still waiting
    expect(back.last.progress).toBeLessThan(1);
  });

  it("counts only time spent looking towards the wait", () => {
    const dwell = make(500);
    // 300 ms on, 300 ms off (tolerated), then on again.
    run(dwell, (t) => t < 300 || t >= 600, 0, 700);
    // 300 + 100 ms looked at so far: not yet 450.
    expect(dwell.update(true, 716).engaged).toBe(false);
    const more = run(dwell, () => true, 732, 800);
    expect(more.last.engaged).toBe(true);
  });

  it("a wandering glance during the wait does not start anything", () => {
    const dwell = make(500);
    // Looked for 200 ms, away for 200 ms: nothing may move in that time.
    const partial = run(dwell, (t) => t < 200, 0, 400);
    expect(partial.heldSeconds).toBe(0);
  });

  it("never pays back a long gap as one big jump", () => {
    const dwell = make();
    for (let now = 0; now <= 500; now += 16) dwell.update(true, now);
    // A stalled frame: two seconds pass between updates.
    expect(dwell.update(true, 2500).seconds).toBeLessThanOrEqual(0.1);
  });

  it("can be retuned and reset", () => {
    const dwell = make();
    dwell.configure({ dwellMs: 100 });
    expect(run(dwell, () => true, 0, 150).last.engaged).toBe(true);
    dwell.reset();
    expect(dwell.update(false, 200).tracking).toBe(false);
  });
});
