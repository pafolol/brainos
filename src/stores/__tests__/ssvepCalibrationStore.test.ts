import { beforeEach, describe, expect, it } from "vitest";
import { frequencyKey, receiveCalibration, useSsvepCalibration } from "../ssvepCalibrationStore";

const FOUR = [8, 10, 12, 15];
const SIX = [8, 9.5, 11, 12.5, 14, 15.5];

describe("what a decoder has kept", () => {
  beforeEach(() => useSsvepCalibration.setState({ open: false, saved: {}, outcomes: [], result: null, trialSeconds: null }));

  it("is heard with no calibration screen open, since start-up asks before showing one", () => {
    receiveCalibration({ calibration: "saved", frequencies: FOUR, found: true, today: true, threshold: 0.41, correct: 11, total: 12 });
    expect(useSsvepCalibration.getState().saved[frequencyKey(FOUR)]).toEqual({ today: true, threshold: 0.41, correct: 11, total: 12 });
  });

  it("counts for today only when the decoder says so", () => {
    receiveCalibration({ calibration: "saved", frequencies: SIX, found: true, today: false, threshold: 0.4 });
    receiveCalibration({ calibration: "saved", frequencies: FOUR, found: false });
    const { saved } = useSsvepCalibration.getState();
    expect(saved[frequencyKey(SIX)].today).toBe(false);
    // Nothing kept is an answer too: the set was asked about and has to be calibrated.
    expect(saved[frequencyKey(FOUR)]).toMatchObject({ today: false });
  });

  it("does not take a claim of today without a threshold to go with it", () => {
    receiveCalibration({ calibration: "saved", frequencies: FOUR, found: true, today: true });
    expect(useSsvepCalibration.getState().saved[frequencyKey(FOUR)].today).toBe(false);
  });

  it("still ignores a run's messages while no run is on screen", () => {
    receiveCalibration({ calibration: "ready", trialSeconds: 5.5 });
    receiveCalibration({ calibration: "result", ok: true, threshold: 0.3, message: "done" });
    expect(useSsvepCalibration.getState()).toMatchObject({ trialSeconds: null, result: null });
  });
});
