import { create } from "zustand";
import type { CommandEvent, InputSource } from "../core/input/commands";
import type { IntentRecord } from "../core/intent/types";
import type { GazeStatus } from "../core/system/types";
import type { TransportStatus } from "../core/websocket/transport";

const MAX_COMMANDS = 40;
const MAX_INTENTS = 24;

/** A live record of what flowed through the input pipeline, for observers. */
interface TelemetryState {
  commands: CommandEvent[];
  lastCommand: CommandEvent | null;
  /** `performance.now()` of the latest activity per source. */
  sourceActivity: Partial<Record<InputSource, number>>;
  intents: IntentRecord[];
  lastIntent: IntentRecord | null;
  socket: TransportStatus;
  /** `performance.now()` of the latest gaze sample, 0 if none yet. */
  gazeSeenAt: number;
  /** What the native (webcam) tracker last reported. */
  gaze: GazeStatus;
  recordCommand: (event: CommandEvent) => void;
  recordIntent: (record: IntentRecord) => void;
}

export const useTelemetry = create<TelemetryState>((set) => ({
  commands: [],
  lastCommand: null,
  sourceActivity: {},
  intents: [],
  lastIntent: null,
  socket: { state: "offline", transport: "none", clients: 0 },
  gazeSeenAt: 0,
  gaze: { state: "off", camera: null, fps: 0, error: null, accuracy: null },
  recordCommand: (event) =>
    set((state) => ({
      commands: [event, ...state.commands].slice(0, MAX_COMMANDS),
      lastCommand: event,
      sourceActivity: { ...state.sourceActivity, [event.source]: event.timestamp },
    })),
  recordIntent: (record) =>
    set((state) => ({
      intents: [record, ...state.intents].slice(0, MAX_INTENTS),
      lastIntent: record,
      sourceActivity: { ...state.sourceActivity, [record.signal.kind]: record.timestamp },
    })),
}));
