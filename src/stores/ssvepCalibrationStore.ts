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
}));

/**
 * A message from the decoder about a calibration:
 *   { "calibration": "ready", "trialSeconds": 5.5 }
 *   { "calibration": "result", "ok": true, "threshold": 0.31, "correct": 14, "total": 15, "message": "…" }
 *   { "calibration": "saved", "frequencies": [8, 10, 12, 15], "found": true, "today": true, "threshold": 0.31, … }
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
