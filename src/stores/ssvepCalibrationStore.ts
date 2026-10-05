import { create } from "zustand";

/** What the decoder made of one set of frequencies. */
export interface CalibrationResult {
  ok: boolean;
  /** In the decoder's words: what it settled on, or why it could not. */
  message: string;
  threshold?: number;
  correct?: number;
  total?: number;
}

/** One set of frequencies, calibrated or not. */
export interface CalibrationOutcome {
  /** Which set, in the user's words: "The four actions". */
  label: string;
  result: CalibrationResult;
}

interface SsvepCalibration {
  /** The calibration screen is up. */
  open: boolean;
  /** How long the decoder needs each look to last, once it has said so for the set being run. */
  trialSeconds: number | null;
  /** The decoder's verdict on the set being run, once it has sent it. */
  result: CalibrationResult | null;
  /** How the last run went, set by set. */
  outcomes: CalibrationOutcome[];
  /** What the decoder says it has kept for a set of frequencies, by `frequencyKey`. */
  saved: Record<string, SavedCalibration>;
  /** Whether the decoder is getting EEG, as it last said; null until it has said. */
  signal: DecoderSignal | null;
  /** How the looks of the set being run have gone so far. */
  looks: LookTally;
}

/** What the decoder reports about the headset's stream, about once a second. */
export interface DecoderSignal {
  streaming: boolean;
  samplesPerSecond: number;
  /** `performance.now()` when it was heard. */
  at: number;
}

/** Looks of a calibration set, as the decoder scored them. */
export interface LookTally {
  /** Scored: the signal was there for the whole look. */
  recorded: number;
  /** Not scored: no signal, or too little of it. */
  lost: number;
  /** Lost one after another, up to now. */
  lostInARow: number;
  /** Of the looks at a key, how many had that key scoring highest. */
  right: number;
  /** Looks at a key that were recorded. */
  cued: number;
}

export const NO_LOOKS: LookTally = { recorded: 0, lost: 0, lostInARow: 0, right: 0, cued: 0 };

/** A report older than this says nothing about now. */
export const SIGNAL_STALE_MS = 3500;

/**
 * Whether EEG is arriving: true or false as the decoder last said, or null
 * when it has not said lately (none running, or one that does not report).
 */
export function signalNow(signal: DecoderSignal | null, now = performance.now()): boolean | null {
  if (!signal || now - signal.at > SIGNAL_STALE_MS) return null;
  return signal.streaming;
}

/** A calibration the decoder has kept from an earlier run. */
export interface SavedCalibration {
  /** Made today, with the window the decoder is running with: good to use as it is. */
  today: boolean;
  threshold: number;
  correct?: number;
  total?: number;
}

/** How a set of frequencies is named in `saved`. */
export const frequencyKey = (frequencies: readonly number[]): string => frequencies.join(" ");

/**
 * Calibration of the SSVEP decoder, as the app sees it. The EEG is the
 * decoder's: BrainOS only shows which key to look at and when, and is told
 * the outcome (see `tools/eeg/ssvep_decoder.py`).
 */
export const useSsvepCalibration = create<SsvepCalibration>()(() => ({
  open: false,
  trialSeconds: null,
  result: null,
  outcomes: [],
  saved: {},
  signal: null,
  looks: NO_LOOKS,
}));

/** The decoder's word on the headset's stream: `{ "decoder": { "streaming": true, "samplesPerSecond": 250 } }`. */
export function receiveDecoderStatus(message: Record<string, unknown>): void {
  const status = message.decoder as { streaming?: unknown; samplesPerSecond?: unknown } | null;
  if (typeof status !== "object" || status === null || typeof status.streaming !== "boolean") return;
  const rate = typeof status.samplesPerSecond === "number" && Number.isFinite(status.samplesPerSecond) ? status.samplesPerSecond : 0;
  useSsvepCalibration.setState({
    signal: { streaming: status.streaming, samplesPerSecond: Math.max(0, Math.round(rate)), at: performance.now() },
  });
}

/**
 * A message from the decoder about a calibration:
 *   { "calibration": "ready", "trialSeconds": 5.5 }
 *   { "calibration": "result", "ok": true, "threshold": 0.31, "correct": 14, "total": 15, "message": "…" }
 *   { "calibration": "saved", "frequencies": [8, 10, 12, 15], "found": true, "today": true, "threshold": 0.31, … }
 *   { "calibration": "look", "recorded": true, "right": true }
 */
export function receiveCalibration(message: Record<string, unknown>): void {
  if (message.calibration === "saved" && Array.isArray(message.frequencies)) {
    const key = frequencyKey(message.frequencies.filter((f): f is number => typeof f === "number"));
    const found = message.found === true && typeof message.threshold === "number";
    useSsvepCalibration.setState((state) => ({
      saved: {
        ...state.saved,
        // Asked and nothing kept is an answer too: `today` false, so it is calibrated.
        [key]: {
          today: found && message.today === true,
          threshold: found ? (message.threshold as number) : 0,
          correct: typeof message.correct === "number" ? message.correct : undefined,
          total: typeof message.total === "number" ? message.total : undefined,
        },
      },
    }));
    return;
  }
  if (!useSsvepCalibration.getState().open) return;
  if (message.calibration === "look") {
    // One look of the run scored, or lost: { "calibration": "look", "recorded": true, "right": true | false | null }
    useSsvepCalibration.setState(({ looks }) => {
      if (message.recorded !== true) return { looks: { ...looks, lost: looks.lost + 1, lostInARow: looks.lostInARow + 1 } };
      const cued = typeof message.right === "boolean";
      return {
        looks: {
          recorded: looks.recorded + 1,
          lost: looks.lost,
          lostInARow: 0,
          right: looks.right + (message.right === true ? 1 : 0),
          cued: looks.cued + (cued ? 1 : 0),
        },
      };
    });
    return;
  }
  if (message.calibration === "ready" && typeof message.trialSeconds === "number" && message.trialSeconds > 0) {
    // Bounded: a look is seconds long whatever a decoder claims.
    useSsvepCalibration.setState({ trialSeconds: Math.min(15, Math.max(1, message.trialSeconds)) });
  } else if (message.calibration === "result") {
    useSsvepCalibration.setState({
      result: {
        ok: message.ok === true,
        message: typeof message.message === "string" ? message.message.slice(0, 200) : "The decoder sent no explanation",
        threshold: typeof message.threshold === "number" ? message.threshold : undefined,
        correct: typeof message.correct === "number" ? message.correct : undefined,
        total: typeof message.total === "number" ? message.total : undefined,
      },
    });
  }
}
