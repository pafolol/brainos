import { AnimatePresence, motion } from "framer-motion";
import { Check, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { FocusScope } from "../../core/focus/Focusable";
import { focusManager } from "../../core/focus/FocusManager";
import { useFocusStore } from "../../core/focus/focusStore";
import { calibrationPlan, calibrationSets, ssvepCellId } from "../../core/keyboard/ssvepKeys";
import { externalAdapter, stimulus } from "../../core/runtime";
import { pushBackHandler } from "../../core/shell/shell";
import { useCountdown } from "../../hooks/useCountdown";
import { useSettings } from "../../stores/settingsStore";
import {
  NO_LOOKS,
  signalNow,
  useSsvepCalibration,
  type CalibrationOutcome,
  type CalibrationResult,
} from "../../stores/ssvepCalibrationStore";
import { GazeKey } from "../keyboard/GazeKey";
import { FocusButton } from "../ui/controls";

/** Its own scope: while calibrating, nothing underneath can be focused or gazed at. */
const SCOPE = "overlay:ssvep-calibration";

/** The key to look at is shown this long before anything flickers, for the eyes to get there. */
const CUE_MS = 1500;
/** Still, between one look and the next cue. */
const PAUSE_MS = 400;
/** How long a decoder has to say it is there, and to send its verdict. */
const ANSWER_MS = 3000;
const VERDICT_MS = 8000;
/** How long a set waits for the headset's signal before giving up on it. */
const SIGNAL_WAIT_MS = 20_000;
/** This many looks lost one after another, and the run stops: the signal has gone. */
const LOST_IN_A_ROW = 3;
/** The result is left by itself after this long, unless Calibrate again is chosen first. */
const DONE_SECONDS = 3;

const close = () => useSsvepCalibration.setState({ open: false });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves once the store holds what is waited for, or with null when time runs out. */
function answer<T>(read: () => T | null, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    const settle = (value: T | null) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(value);
    };
    const check = () => {
      const value = read();
      if (value !== null) settle(value);
    };
    const timer = setTimeout(() => settle(null), timeoutMs);
    const unsubscribe = useSsvepCalibration.subscribe(check);
    check();
  });
}

type Phase =
  /** Waiting, before a set's first look or after its last: for the decoder, or for the headset's signal. */
  | { set: number; look: null; waiting?: "signal" }
  | { set: number; look: { number: number; total: number; cue: number | null; flickering: boolean } }
  | { outcomes: CalibrationOutcome[] };

/**
 * Whether the run is working, as it goes: is the headset's signal reaching
 * the decoder, how many looks it has scored, and in how many of them the key
 * that was looked at scored highest. A run where that last number stays low
 * is not going to give a usable threshold, and it is better seen now than
 * read in the result.
 */
function CalibrationStatus() {
  const signal = useSsvepCalibration((s) => s.signal);
  const looks = useSsvepCalibration((s) => s.looks);
  // A report grows stale by the clock, with nothing arriving to say so.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const arriving = signalNow(signal);
  const headset =
    arriving === null
      ? "Headset: the decoder is not reporting"
      : arriving
        ? `Headset: receiving signal, ${signal?.samplesPerSecond ?? 0} samples a second`
        : "Headset: no signal";
  const scored = looks.recorded + looks.lost;
  return (
    <span className="ssvep-calibration-status" data-state={arriving === null ? "unknown" : arriving ? "good" : "bad"}>
      <span>{headset}</span>
      {scored > 0 && (
        <span>
          Looks recorded: {looks.recorded} of {scored}
          {looks.cued > 0 && ` · right key on top: ${looks.right} of ${looks.cued}`}
        </span>
      )}
    </span>
  );
}

function CalibrationRun() {
  const slotFrequencies = useSettings((s) => s.stimulus.frequencies);
  const [attempt, setAttempt] = useState(0);
  const [sets] = useState(() => calibrationSets(slotFrequencies));
  const [phase, setPhase] = useState<Phase>({ set: 0, look: null });

  useEffect(() => {
    let cancelled = false;
    /** A set the decoder has been told about and has not finished. */
    let underway = false;
    /** The run cannot go on (no decoder, no signal): the sets after this one are not tried. */
    let halted = false;
    const halt = (message: string): CalibrationResult => {
      if (underway) say("cancel");
      underway = false;
      halted = true;
      return { ok: false, message };
    };
    const say = (
      state: "start" | "trial" | "rest" | "end" | "cancel",
      extra: { frequencies?: number[]; cue?: number | null } = {},
    ) => externalAdapter.publish({ event: "calibration", state, ...extra });

    /** Runs one set; resolves to the decoder's verdict, or null when cancelled. */
    const run = async (index: number): Promise<CalibrationResult | null> => {
      const { targets, frequencies, rounds } = sets[index];
      const cells = frequencies.map((frequency, at) => ({ id: ssvepCellId(at), position: String(at + 1), frequency }));
      useSsvepCalibration.setState({ trialSeconds: null, result: null, looks: NO_LOOKS });
      setPhase({ set: index, look: null });
      underway = true;
      say("start", { frequencies: [...frequencies] });
      const seconds = await answer(() => useSsvepCalibration.getState().trialSeconds, ANSWER_MS);
      if (cancelled) return null;
      if (seconds === null) return halt("No decoder answered: switch the SSVEP decoder on in Settings, under BCI");
      // Nothing can be learnt from looks the headset is not there for. A
      // decoder that says it has no signal is waited for; one that does not
      // say (an older one) is taken at its word, as before.
      if (signalNow(useSsvepCalibration.getState().signal) === false) {
        setPhase({ set: index, look: null, waiting: "signal" });
        const arrived = await answer(
          () => (signalNow(useSsvepCalibration.getState().signal) === true ? true : null),
          SIGNAL_WAIT_MS,
        );
        if (cancelled) return null;
        if (!arrived) return halt("No signal from the headset: check it is on and streaming, then calibrate again");
      }
      const plan = calibrationPlan(targets, rounds);
      for (const [at, cue] of plan.entries()) {
        const look = { number: at + 1, total: plan.length, cue };
        setPhase({ set: index, look: { ...look, flickering: false } });
        await sleep(CUE_MS);
        if (cancelled) return null;
        setPhase({ set: index, look: { ...look, flickering: true } });
        stimulus.present(cells);
        say("trial", { cue: cue === null ? null : frequencies[cue] });
        await sleep(seconds * 1000);
        stimulus.present(null);
        if (cancelled) return null;
        say("rest");
        await sleep(PAUSE_MS);
        if (cancelled) return null;
        if (useSsvepCalibration.getState().looks.lostInARow >= LOST_IN_A_ROW) {
          return halt("The headset's signal stopped during calibration: check it, then calibrate again");
        }
      }
      setPhase({ set: index, look: null });
      say("end");
      underway = false;
      const result = await answer(() => useSsvepCalibration.getState().result, VERDICT_MS);
      if (cancelled) return null;
      return result ?? { ok: false, message: "The decoder did not send a result" };
    };

    void (async () => {
      const outcomes: CalibrationOutcome[] = [];
      for (const [index, set] of sets.entries()) {
        const result = await run(index);
        if (result === null) return;
        outcomes.push({ label: set.label, result });
        // With no decoder or no signal there is nothing to learn from the next set either.
        if (halted) break;
      }
      useSsvepCalibration.setState({ outcomes });
      setPhase({ outcomes });
    })();

    return () => {
      cancelled = true;
      stimulus.present(null);
      // Stopped part-way: the decoder drops what it had.
      if (underway) say("cancel");
    };
  }, [attempt, sets]);

  const finished = "outcomes" in phase;
  // Nothing to press to carry on: only calibrating again takes a choice.
  const left = useCountdown(finished, DONE_SECONDS, close);
  useEffect(() => {
    if (finished) focusManager.focus("ssvep-calibration.done");
  }, [finished]);

  if ("outcomes" in phase) {
    return (
      <div className="absolute inset-0 grid place-items-center">
        <div className="panel flex max-w-[52rem] flex-col gap-5 !rounded-[1.6rem] p-8">
          <h2 className="text-[1.5rem] font-semibold text-text">SSVEP calibration</h2>
          {phase.outcomes.map((outcome) => (
            <div key={outcome.label}>
              <span className="block text-[1.1rem] font-semibold text-text">{outcome.label}</span>
              <span className={`block text-[1.05rem] ${outcome.result.ok ? "text-muted" : "text-ssvep"}`}>
                {outcome.result.message}
              </span>
            </div>
          ))}
          <div className="flex gap-3">
            <FocusButton id="ssvep-calibration.done" label={`Done · ${left}`} icon={<Check />} onSelect={close} />
            <FocusButton
              id="ssvep-calibration.redo"
              label="Calibrate again"
              icon={<RotateCcw />}
              onSelect={() => setAttempt((n) => n + 1)}
            />
          </div>
        </div>
      </div>
    );
  }

  const set = sets[phase.set];
  const look = phase.look;
  const middle =
    look === null
      ? phase.waiting === "signal"
        ? "Waiting for the headset's signal…"
        : "Waiting for the decoder…"
      : look.cue === null
        ? "Look here, at no key"
        : look.flickering
          ? "Keep looking at the marked key"
          : "Look at the marked key";

  return (
    <div className="absolute inset-[1.6rem] flex">
      {/* The keyboard's own frame, so the cells sit and look exactly as they do while typing. */}
      <div className="gaze-keyboard ssvep-keyboard">
        <div
          className="ssvep-cells"
          data-targets={set.targets}
          style={{ gridTemplateColumns: `repeat(${set.targets / 2}, minmax(0, 1fr))` }}
        >
          {set.frequencies.map((frequency, index) => (
            <GazeKey
              key={ssvepCellId(index)}
              id={ssvepCellId(index)}
              label={look?.cue === index ? "Look here" : ""}
              title={`${frequency} Hz`}
              tone="action"
              active={look?.cue === index}
              // Looked at on purpose, for seconds: a stare must not press anything.
              dwell={false}
              onPress={() => undefined}
            />
          ))}
        </div>
        <div className="ssvep-calibration" data-here={look?.cue === null || undefined}>
          <span>{middle}</span>
          <small>
            {set.label}, set {phase.set + 1} of {sets.length}
            {look && `: look ${look.number} of ${look.total}`}. Back cancels.
          </small>
          <CalibrationStatus />
        </div>
      </div>
    </div>
  );
}

/**
 * Calibration for the SSVEP decoder, opened from Settings.
 *
 * The cells of the SSVEP keyboard, in their places and colours, flicker as
 * they do in use. One at a time is marked as the one to look at, and now and
 * then the middle of the screen instead. BrainOS only shows where to look
 * and tells the decoder; the decoder has the EEG, scores every look and
 * sends back the threshold that separates looking at a key from not looking
 * at it. Every set of frequencies BrainOS flickers is run, one after another.
 */
export function SsvepCalibration() {
  const open = useSsvepCalibration((s) => s.open);

  // Take over focus for as long as the overlay is open, and give it back the
  // moment it closes: this must not wait for the fade-out to finish.
  useEffect(() => {
    if (!open) return;
    const previous = focusManager.scope;
    focusManager.setScope(SCOPE);
    const releaseBack = pushBackHandler(() => {
      close();
      return true;
    });
    // HOME (or anything else) moving the shell on closes the overlay with it.
    const unwatch = useFocusStore.subscribe((state) => {
      if (state.scope !== SCOPE) close();
    });
    return () => {
      unwatch();
      releaseBack();
      if (focusManager.scope === SCOPE) focusManager.setScope(previous);
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="absolute inset-0 z-[70] bg-ink"
        >
          <FocusScope name={SCOPE}>
            <CalibrationRun />
          </FocusScope>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
