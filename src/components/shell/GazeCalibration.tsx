import { AnimatePresence, motion } from "framer-motion";
import { Check, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { FocusScope } from "../../core/focus/Focusable";
import { focusManager } from "../../core/focus/FocusManager";
import { useFocusStore } from "../../core/focus/focusStore";
import {
  CALIBRATION_DOTS,
  TRAVEL_MS,
  rateCalibration,
  runCalibration,
} from "../../core/gaze/calibrationPlan";
import { pushBackHandler } from "../../core/shell/shell";
import { system, type GazeCalibrationResult } from "../../core/system";
import { useShell } from "../../stores/shellStore";
import { FocusButton } from "../ui/controls";

/** Its own scope: while calibrating, nothing underneath can be focused or gazed at. */
const SCOPE = "overlay:calibration";

type Phase = { dot: number } | { result: GazeCalibrationResult } | { error: string };

const close = () => useShell.setState({ calibrating: false });

const VERDICTS = {
  good: "Good. Tiles, panels and action slots are easy targets.",
  usable: "Usable for tiles and panels. Small elements will need the P300 step.",
  poor: "Too loose to rely on. Keep your head still, face the camera, and redo it.",
};

function Dot({ index }: { index: number }) {
  const dot = CALIBRATION_DOTS[index];
  return (
    <div
      className="absolute size-0"
      style={{ left: `${dot.x * 100}%`, top: `${dot.y * 100}%` }}
    >
      {/* The ring closes in while the eyes travel, then the dot fills while frames are collected. */}
      <motion.div
        className="absolute -left-[2.5rem] -top-[2.5rem] size-[5rem] rounded-full border-2 border-gaze"
        initial={{ scale: 2.4, opacity: 0.2 }}
        animate={{ scale: 0.3, opacity: 1 }}
        transition={{ duration: TRAVEL_MS / 1000, ease: "easeOut" }}
      />
      <motion.div
        className="absolute -left-[0.6rem] -top-[0.6rem] size-[1.2rem] rounded-full bg-gaze shadow-[0_0_1.6rem_var(--sig-gaze)]"
        initial={{ scale: 0.5 }}
        animate={{ scale: [0.5, 1, 0.5] }}
        transition={{ delay: TRAVEL_MS / 1000, duration: dot.dwellMs / 1000, ease: "easeInOut" }}
      />
    </div>
  );
}

function Outcome({ phase, onRedo }: { phase: Exclude<Phase, { dot: number }>; onRedo: () => void }) {
  useEffect(() => {
    focusManager.focus("result" in phase ? "calibration.accept" : "calibration.redo");
  }, [phase]);

  const rating = "result" in phase ? rateCalibration(phase.result, window.innerHeight * window.devicePixelRatio) : null;
  return (
    <div className="absolute inset-0 grid place-items-center">
      <div className="panel w-[40rem] max-w-[90%] p-8">
        <h1 className="font-display text-[1.7rem] font-light">
          {rating ? "Calibration finished" : "Calibration did not finish"}
        </h1>
        {rating && "result" in phase ? (
          <p className="mt-3 text-[1.1rem] leading-relaxed text-muted">
            Average error{" "}
            <span className="font-semibold text-text">
              {Math.round(rating.errorPx)} px ({(rating.share * 100).toFixed(1)}% of the screen height)
            </span>
            , measured on {phase.result.validationError === null ? "the fitted dots" : "dots the fit never saw"}.
            <br />
            {VERDICTS[rating.verdict]}
            <span className="mt-3 block font-mono text-[0.9rem] text-faint">
              model: {phase.result.model} · shake at rest: {Math.round(phase.result.jitter)} px
            </span>
          </p>
        ) : (
          <p className="mt-3 text-[1.1rem] leading-relaxed text-muted">{"error" in phase && phase.error}</p>
        )}
        <div className="mt-6 flex gap-3">
          {rating && (
            <FocusButton id="calibration.accept" label="Accept" icon={<Check />} size="lg" priority={1} onSelect={close} />
          )}
          <FocusButton id="calibration.redo" label="Redo" icon={<RotateCcw />} size="lg" onSelect={onRedo} />
          {!rating && <FocusButton id="calibration.close" label="Close" size="lg" onSelect={close} />}
        </div>
      </div>
    </div>
  );
}

function CalibrationRun() {
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>({ dot: 0 });

  useEffect(() => {
    let cancelled = false;
    setPhase({ dot: 0 });
    void runCalibration(
      system,
      (dot) => !cancelled && setPhase({ dot }),
      // Closing must stop the run at once, even while the overlay is still fading out.
      () => cancelled || !useShell.getState().calibrating,
    ).then((outcome) => {
      if (!cancelled && outcome) setPhase("error" in outcome ? outcome : { result: outcome });
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="absolute inset-0 z-[70] bg-ink"
    >
      <FocusScope name={SCOPE}>
        {"dot" in phase ? (
          <>
            {/* Keyed so every dot replays the ring from the start. */}
            <Dot key={phase.dot} index={phase.dot} />
            {CALIBRATION_DOTS[phase.dot].head && (
              <p className="absolute inset-x-0 top-[62%] text-center text-[1.3rem] text-text">
                Keep looking at the dot and move your head just slightly: a small turn, a small nod.
              </p>
            )}
            <p className="absolute inset-x-0 bottom-[2.2rem] text-center text-[1rem] text-muted">
              Look at each dot until it moves. {phase.dot + 1} of {CALIBRATION_DOTS.length}. Back cancels.
            </p>
          </>
        ) : (
          <Outcome phase={phase} onRedo={() => setAttempt((n) => n + 1)} />
        )}
      </FocusScope>
    </motion.div>
  );
}

/**
 * Hands-free calibration for the webcam tracker: dots that advance on a
 * timer, then a result any input source can accept or redo.
 */
export function GazeCalibration() {
  const open = useShell((s) => s.calibrating);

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

  return <AnimatePresence>{open && <CalibrationRun />}</AnimatePresence>;
}
