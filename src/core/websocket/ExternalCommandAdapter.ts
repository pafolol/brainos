import { parseCommand } from "../input/commands";
import type { Dispatch, InputAdapter } from "../input/InputEngine";
import type { BrainSignal } from "../intent/types";
import { parseSignal } from "../intent/types";
import type { CommandTransport, TransportStatus } from "./transport";

/** Messages BrainOS sends to external controllers. */
export type OutboundEvent =
  | { event: "state"; [key: string]: unknown }
  | { event: "focus"; target: string | null }
  | { event: "module"; active: string | null }
  | {
      event: "stimulus";
      active: boolean;
      onset: number;
      targets: { id: string; position: string; frequency: number }[];
      refreshHz: number;
    }
  | {
      /** A calibration run of the SSVEP keyboard, step by step, for the decoder to score. */
      event: "calibration";
      state: "query" | "start" | "trial" | "rest" | "end" | "cancel";
      /** start, query: the frequency of every key. A query asks what the decoder has kept for them. */
      frequencies?: number[];
      /** trial: the frequency of the key to look at, or null for a look at no key. */
      cue?: number | null;
    }
  | { event: "intent"; accepted: boolean; reason: string; confidence: number; target?: string; mode?: string }
  | { event: "context"; [key: string]: unknown }
  | { event: "perf"; [key: string]: unknown }
  | { event: "gaze"; x: number; y: number; confidence: number; target: string | null }
  | { event: "error"; message: string; received?: unknown };

export interface ExternalAdapterOptions {
  transport: CommandTransport;
  /** Signals go to the Intent Engine, not straight to the Input Engine. */
  onSignal: (signal: BrainSignal) => void;
  /** Development aid: "look at this target" without knowing its coordinates. */
  onSimulateGaze?: (targetId: string) => void;
  onStatus: (status: TransportStatus) => void;
  /** A decoder's side of a calibration run: `{ "calibration": "ready" | "result", ... }`. */
  onCalibration?: (message: Record<string, unknown>) => void;
  /** A decoder's word on whether EEG is arriving: `{ "decoder": { streaming, samplesPerSecond } }`. */
  onDecoderStatus?: (message: Record<string, unknown>) => void;
  /** A stretch of EEG a decoder passes on to be drawn: `{ "eeg": { rate, channels, samples } }`. */
  onEeg?: (message: Record<string, unknown>) => void;
  /** Answers `{ "request": "state" }`. */
  getState: () => Record<string, unknown>;
  /** Answers `{ "request": "perf", "ms": 1500 }`: how smoothly the shell is rendering right now. */
  measurePerformance?: (durationMs: number) => Promise<Record<string, unknown>>;
}

/**
 * Bridges an external process to BrainOS.
 *
 * Inbound JSON, one message or an array of messages per frame:
 *   { "type": "MOVE_RIGHT" }                         -> BrainCommand
 *   { "type": "OPEN", "target": "code" }             -> BrainCommand
 *   { "signal": "gaze", "x": 0.5, "y": 0.3, "confidence": 0.9 }
 *   { "signal": "ssvep", "frequency": 10, "confidence": 0.8 }   (or "position": "W", or "target": id)
 *   { "request": "state" }                           -> replies with a state event
 *   { "calibration": "ready", "trialSeconds": 5.5 }  -> a decoder answering a calibration run
 *   { "eeg": { "rate": 50, "channels": [...], "samples": [[...], ...] } }   -> signal to draw, nothing more
 *   { "simulate": "gaze", "target": "code.preview.el.0" }   (development only)
 *
 * Framing and delivery are the transport's job; this class only knows the
 * message shapes.
 */
export class ExternalCommandAdapter implements InputAdapter {
  readonly id = "external";
  private dispatch: Dispatch | null = null;
  private running = false;

  constructor(private options: ExternalAdapterOptions) {}

  start(dispatch: Dispatch): void {
    this.dispatch = dispatch;
    this.running = true;
    this.options.transport.start({
      onMessage: this.onMessage,
      onStatus: (status) => {
        this.options.onStatus(status);
        // Give a controller that just connected the lay of the land.
        if (status.state === "connected") this.publishState();
      },
    });
  }

  stop(): void {
    this.running = false;
    this.options.transport.stop();
    this.dispatch = null;
    this.options.onStatus({ state: "offline", transport: "none", clients: 0 });
  }

  publish(event: OutboundEvent): void {
    if (this.running) this.options.transport.send(JSON.stringify(event));
  }

  publishState(): void {
    this.publish({ event: "state", ...this.options.getState() });
  }

  private onMessage = (text: string): void => {
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      this.publish({ event: "error", message: "Message is not valid JSON", received: text.slice(0, 200) });
      return;
    }
    for (const message of Array.isArray(payload) ? payload : [payload]) this.handle(message);
  };

  private handle(message: unknown): void {
    // Events are what BrainOS itself emits. One arriving here means a client
    // echoed it or another shell is on the line; answering would loop forever.
    if (typeof message === "object" && message !== null && "event" in message) return;
    if (typeof message === "object" && message !== null && "request" in message) {
      const { request, ms } = message as { request: unknown; ms?: unknown };
      if (request === "state") this.publishState();
      if (request === "perf") {
        const duration = typeof ms === "number" ? Math.min(Math.max(ms, 200), 10_000) : 1500;
        void this.options.measurePerformance?.(duration).then((result) => this.publish({ event: "perf", ...result }));
      }
      return;
    }
    if (typeof message === "object" && message !== null && "simulate" in message) {
      const { simulate, target } = message as { simulate: unknown; target: unknown };
      if (simulate === "gaze" && typeof target === "string") this.options.onSimulateGaze?.(target);
      return;
    }
    if (typeof message === "object" && message !== null && "decoder" in message) {
      this.options.onDecoderStatus?.(message as Record<string, unknown>);
      return;
    }
    if (typeof message === "object" && message !== null && "eeg" in message) {
      this.options.onEeg?.(message as Record<string, unknown>);
      return;
    }
    if (typeof message === "object" && message !== null && "calibration" in message) {
      this.options.onCalibration?.(message as Record<string, unknown>);
      return;
    }
    const signal = parseSignal(message);
    if (signal) {
      this.options.onSignal(signal);
      return;
    }
    const command = parseCommand(message);
    if (command) {
      this.dispatch?.(command, "websocket");
      return;
    }
    this.publish({ event: "error", message: "Unrecognised command or signal", received: message });
  }
}
