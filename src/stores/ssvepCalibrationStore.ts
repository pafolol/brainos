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
}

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
}));

/**
 * A message from the decoder about a calibration:
 *   { "calibration": "ready", "trialSeconds": 5.5 }
 *   { "calibration": "result", "ok": true, "threshold": 0.31, "correct": 14, "total": 15, "message": "…" }
 */
export function receiveCalibration(message: Record<string, unknown>): void {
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
