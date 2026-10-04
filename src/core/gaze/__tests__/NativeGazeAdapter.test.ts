import { describe, expect, it, vi } from "vitest";
import type { BrainSignal } from "../../intent/types";
import type { GazeStatus } from "../../system/types";
import { GAZE_EVENT, GAZE_STATUS_EVENT, NativeGazeAdapter } from "../NativeGazeAdapter";
import { reconcileEyeSource } from "../types";

function setup(startError: string | null = null) {
  const handlers = new Map<string, (payload: unknown) => void>();
  const signals: BrainSignal[] = [];
  const statuses: GazeStatus[] = [];
  const bridge = {
    gazeStart: vi.fn(async (_camera: string) => startError),
    gazeStop: vi.fn(async () => undefined),
    gazeConfirmLook: vi.fn(async (_x: number, _y: number) => true),
  };
  const adapter = new NativeGazeAdapter({
    listen: async (event, handler) => {
      handlers.set(event, handler as (payload: unknown) => void);
      return () => handlers.delete(event);
    },
    bridge,
    onSignal: (signal) => signals.push(signal),
    onStatus: (status) => statuses.push(status),
  });
  const emit = (event: string, payload: unknown) => handlers.get(event)?.(payload);
  return { adapter, bridge, signals, statuses, emit };
}

const sample = { x: 0.52, y: 0.31, confidence: 0.94, timestamp: 1_700_000_000_000 };
const webcam = { enabled: true, source: "webcam" as const, camera: "0" };

describe("NativeGazeAdapter", () => {
  it("forwards native samples as gaze signals", () => {
    const { adapter, bridge, signals, emit } = setup();
    adapter.sync(webcam);
    emit(GAZE_EVENT, sample);

    expect(bridge.gazeStart).toHaveBeenCalledWith("0");
    expect(signals).toEqual([{ kind: "gaze", x: 0.52, y: 0.31, confidence: 0.94 }]);
  });

  it("never starts the camera for another source", () => {
    const { adapter, bridge, signals, emit } = setup();
    adapter.sync({ ...webcam, source: "pointer" });
    adapter.sync({ ...webcam, source: "external" });
    emit(GAZE_EVENT, sample);

    expect(bridge.gazeStart).not.toHaveBeenCalled();
    expect(signals).toEqual([]);
  });

  it("stops the camera and drops samples when the source changes", () => {
    const { adapter, bridge, signals, emit } = setup();
    adapter.sync(webcam);
    adapter.sync({ ...webcam, source: "external" });
    emit(GAZE_EVENT, sample);

    expect(bridge.gazeStop).toHaveBeenCalledTimes(1);
    expect(signals).toEqual([]);
  });

  it("stops when eye tracking is turned off", () => {
    const { adapter, bridge } = setup();
    adapter.sync(webcam);
    adapter.sync({ ...webcam, enabled: false });
    expect(bridge.gazeStop).toHaveBeenCalledTimes(1);
  });

  it("restarts on another camera, and not when nothing changed", () => {
    const { adapter, bridge } = setup();
    adapter.sync(webcam);
    adapter.sync(webcam);
    adapter.sync({ ...webcam, camera: "1" });
    expect(bridge.gazeStart.mock.calls).toEqual([["0"], ["1"]]);
  });

  it("passes confirmed looks to the tracker only while the webcam is the source", () => {
    const { adapter, bridge } = setup();
    adapter.confirmLook({ x: 0.2, y: 0.8 });
    expect(bridge.gazeConfirmLook).not.toHaveBeenCalled();

    adapter.sync(webcam);
    adapter.confirmLook({ x: 0.2, y: 0.8 });
    expect(bridge.gazeConfirmLook).toHaveBeenCalledWith(0.2, 0.8);
  });

  it("relays status events and reports a failed start", async () => {
    const { adapter, statuses, emit } = setup("No camera found");
    adapter.sync(webcam);
    emit(GAZE_STATUS_EVENT, { state: "no-face", camera: "0", fps: 30, error: null, accuracy: null });
    await Promise.resolve();

    expect(statuses[0].state).toBe("no-face");
    expect(statuses[1]).toEqual({ state: "error", camera: "0", fps: 0, error: "No camera found", accuracy: null });
  });
});

describe("reconcileEyeSource", () => {
  const external = { source: "external" as const, followPointer: false };

  it("turning the simulator on selects the pointer source", () => {
    expect(reconcileEyeSource(external, { ...external, followPointer: true }).source).toBe("pointer");
  });

  it("turning the simulator off returns to the external source", () => {
    const pointer = { source: "pointer" as const, followPointer: true };
    expect(reconcileEyeSource(pointer, { ...pointer, followPointer: false }).source).toBe("external");
  });

  it("choosing a source sets the simulator flag to match", () => {
    expect(reconcileEyeSource(external, { ...external, source: "pointer" }).followPointer).toBe(true);
    const pointer = { source: "pointer" as const, followPointer: true };
    expect(reconcileEyeSource(pointer, { ...pointer, source: "webcam" }).followPointer).toBe(false);
  });

  it("clearing the simulator flag leaves the webcam source alone", () => {
    const camera = { source: "webcam" as const, followPointer: false };
    expect(reconcileEyeSource(camera, { ...camera, followPointer: false }).source).toBe("webcam");
  });
});
