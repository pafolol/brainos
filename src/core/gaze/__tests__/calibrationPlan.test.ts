import { describe, expect, it } from "vitest";
import {
  CALIBRATION_DOTS,
  DWELL_MS,
  HEAD_DWELL_MS,
  rateCalibration,
  runCalibration,
  snapRadius,
} from "../calibrationPlan";

const viewport = { x: 400, y: 200, width: 1600, height: 900 };
const fit = { points: [], fitError: 30, validationError: 60, model: "linear", jitter: 40 };

function bridge(begin: typeof viewport | null = viewport) {
  const points: [number, number, boolean, number, boolean][] = [];
  return {
    points,
    gazeCalibrationBegin: async () => begin,
    gazeCalibrationPoint: async (x: number, y: number, validation: boolean, durationMs: number, head: boolean) => {
      points.push([x, y, validation, durationMs, head]);
      return { samples: 20, ok: true, spread: 0.01 };
    },
    gazeCalibrationFinish: async () => fit,
  };
}

const atOnce = async () => undefined;

describe("calibration plan", () => {
  it("has sixteen fitted dots visited twice, a head step and five validation dots, all on screen", () => {
    const fitted = CALIBRATION_DOTS.filter((d) => !d.validation && !d.head);
    expect(fitted).toHaveLength(32);
    expect(new Set(fitted.map((d) => `${d.x},${d.y}`)).size).toBe(16);
    expect(CALIBRATION_DOTS.filter((d) => d.head)).toHaveLength(1);
    expect(CALIBRATION_DOTS.filter((d) => d.validation)).toHaveLength(5);
    for (const dot of CALIBRATION_DOTS) {
      expect(dot.x).toBeGreaterThan(0);
      expect(dot.x).toBeLessThan(1);
      expect(dot.y).toBeGreaterThan(0);
      expect(dot.y).toBeLessThan(1);
    }
  });

  it("advances through every dot on its own and reports them in screen pixels", async () => {
    const native = bridge();
    const shown: number[] = [];
    const result = await runCalibration(native, (index, collecting) => collecting && shown.push(index), () => false, atOnce);

    expect(result).toBe(fit);
    expect(shown).toEqual(CALIBRATION_DOTS.map((_, index) => index));
    expect(native.points).toHaveLength(38);
    // First dot: 8% into a window whose corner is at (400, 200).
    expect(native.points[0]).toEqual([400 + 0.08 * 1600, 200 + 0.08 * 900, false, DWELL_MS, false]);
    // The head step is fitted, in the middle of the window, and takes longer.
    expect(native.points[32]).toEqual([400 + 0.5 * 1600, 200 + 0.5 * 900, false, HEAD_DWELL_MS, true]);
    expect(native.points[37][2]).toBe(true);
  });

  it("shows a dot again when too few frames were usable", async () => {
    const native = bridge();
    const collect = native.gazeCalibrationPoint;
    let calls = 0;
    native.gazeCalibrationPoint = async (...args) => {
      const quality = await collect(...args);
      return ++calls === 3 ? { ...quality, ok: false } : quality;
    };
    await runCalibration(native, () => undefined, () => false, atOnce);
    expect(native.points).toHaveLength(39);
    expect(native.points[3]).toEqual(native.points[2]);
  });

  it("collects nothing until the user says they are looking", async () => {
    const native = bridge();
    let looking = () => {};
    const seen: [number, boolean][] = [];
    void runCalibration(native, (index, collecting) => seen.push([index, collecting]), () => false, () => new Promise<void>((resolve) => (looking = resolve)));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(native.points).toHaveLength(0);
    expect(seen).toEqual([[0, false]]);

    looking();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(native.points).toHaveLength(1);
    // The next dot is up, and waiting again.
    expect(seen).toEqual([[0, false], [0, true], [1, false]]);
  });

  it("stops collecting once cancelled", async () => {
    const native = bridge();
    let cancelled = false;
    const result = await runCalibration(native, (index) => (cancelled = index === 2), () => cancelled, atOnce);
    expect(result).toBeNull();
    expect(native.points).toHaveLength(2);
  });

  it("explains itself when tracking is not running", async () => {
    const result = await runCalibration(bridge(null), () => undefined, () => false, atOnce);
    expect(result).toHaveProperty("error");
  });

  it("lets gaze reach further for a target the less accurate the calibration is", () => {
    expect(snapRadius(null, 2)).toBe(24);
    expect(snapRadius(20, 2)).toBe(24); // already better than the default reach
    expect(snapRadius(180, 2)).toBe(90);
    expect(snapRadius(2000, 2)).toBe(160); // capped: a bad calibration must not grab everything
  });

  it("rates a fit by its error on the dots it never saw", () => {
    expect(rateCalibration(fit, 2000)).toMatchObject({ errorPx: 60, verdict: "good" });
    expect(rateCalibration(fit, 900).verdict).toBe("usable");
    expect(rateCalibration({ ...fit, validationError: null }, 200).verdict).toBe("poor");
  });
});
