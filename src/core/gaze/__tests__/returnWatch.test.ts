import { describe, expect, it } from "vitest";
import { AWAY_MS, ReturnWatch } from "../returnWatch";

describe("noticing the user come back", () => {
  it("fires once when a face is tracked again after a real absence", () => {
    const watch = new ReturnWatch();
    expect(watch.update("tracking", 0)).toBe(false);
    expect(watch.update("no-face", 1000)).toBe(false);
    expect(watch.update("no-face", 1000 + AWAY_MS)).toBe(false);
    expect(watch.update("tracking", 1000 + AWAY_MS + 200)).toBe(true);
    expect(watch.update("tracking", 1000 + AWAY_MS + 400)).toBe(false);
  });

  it("ignores a glance away or a face lost for a moment", () => {
    const watch = new ReturnWatch();
    watch.update("tracking", 0);
    watch.update("no-face", 1000);
    expect(watch.update("tracking", 1000 + AWAY_MS - 1)).toBe(false);
    // And the short absence is not carried over into the next one.
    watch.update("no-face", 5000);
    expect(watch.update("tracking", 5000 + AWAY_MS - 1)).toBe(false);
  });

  it("measures the absence from when the face was first lost", () => {
    const watch = new ReturnWatch();
    watch.update("no-face", 1000);
    watch.update("no-face", 2500);
    expect(watch.update("tracking", 1000 + AWAY_MS)).toBe(true);
  });

  it("has nothing to correct without a calibration, or once the camera stops", () => {
    const watch = new ReturnWatch();
    watch.update("no-face", 0);
    expect(watch.update("uncalibrated", AWAY_MS * 2)).toBe(false);
    expect(watch.update("tracking", AWAY_MS * 3)).toBe(false);

    watch.update("no-face", 0);
    watch.update("off", 100);
    expect(watch.update("tracking", AWAY_MS * 5)).toBe(false);
  });
});
