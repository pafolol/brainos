import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { Check, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Focusable, FocusScope } from "../../core/focus/Focusable";
import { focusManager } from "../../core/focus/FocusManager";
import { useFocusStore } from "../../core/focus/focusStore";
import {
  CALIBRATION_DOTS,
  HEAD_REACH,
  rateCalibration,
  runCalibration,
} from "../../core/gaze/calibrationPlan";
import { saveHeadRest, type HeadPose } from "../../core/gaze/headRest";
import { pushBackHandler } from "../../core/shell/shell";
import { useCountdown } from "../../hooks/useCountdown";
import { system, type GazeCalibrationResult } from "../../core/system";
import { useShell } from "../../stores/shellStore";
import { FocusButton } from "../ui/controls";

/** Its own scope: while calibrating, nothing underneath can be focused or gazed at. */
const SCOPE = "overlay:calibration";

type Phase = { dot: number; collecting: boolean } | { result: GazeCalibrationResult } | { error: string };

/** A finished calibration is accepted by itself after this long, unless Redo is chosen first. */
const ACCEPT_SECONDS = 3;

/** A confirmation this soon after a dot appears is the previous one's key still held. */
const MIN_LOOK_MS = 350;

const close = () => useShell.setState({ calibrating: false });

const VERDICTS = {
  good: "Good. Tiles, panels and action slots are easy targets.",
  usable: "Usable for tiles and panels. Small elements may be hard to select.",
  poor: "Too loose to rely on. Keep your head still, face the camera, and redo it.",
};

function Dot({ index, collecting }: { index: number; collecting: boolean }) {
  const dot = CALIBRATION_DOTS[index];
  return (
    <div
      className="absolute size-0"
      style={{ left: `${dot.x * 100}%`, top: `${dot.y * 100}%` }}
    >
      {/* The ring waits open until the user confirms, then closes in while
          frames are collected. It closes in even with motion reduced (in
          BrainOS or the system): it is the one cue that the dot is being
          recorded, and without it the ring would jump straight to its end. */}
      <MotionConfig reducedMotion="never">
        <motion.div
          className="absolute -left-[2.5rem] -top-[2.5rem] size-[5rem] rounded-full border-2 border-gaze"
          initial={{ scale: 1, opacity: 0.5 }}
          animate={collecting ? { scale: 0.3, opacity: 1 } : { scale: 1, opacity: 0.5 }}
          transition={{ duration: collecting ? dot.dwellMs / 1000 : 0.2, ease: "linear" }}
        />
      </MotionConfig>
      <div className="absolute -left-[0.6rem] -top-[0.6rem] size-[1.2rem] rounded-full bg-gaze" />
    </div>
  );
}

/**
 * Shown during the head step: where the head is, against how far it may
 * go. Frames taken with the marker outside the box are not used, so without
 * this a generous turn of the head teaches the fit nothing.
 */
function HeadGuide() {
  const rest = useRef<{ yaw: number; pitch: number } | null>(null);
  const [offset, setOffset] = useState<[number, number]>([0, 0]);

  useEffect(
    () =>
      system.onGazeFeatures((features) => {
        if (!features) return;
        // The head as it was when the step began is the middle of the box.
        rest.current ??= { yaw: features.yaw, pitch: features.pitch };
        // Mirrored, like the live view: turn left and the marker goes left.
        setOffset([
          -(features.yaw - rest.current.yaw) / HEAD_REACH.yaw,
          (features.pitch - rest.current.pitch) / HEAD_REACH.pitch,
        ]);
      }),
    [],
  );

  const inside = Math.abs(offset[0]) <= 1 && Math.abs(offset[1]) <= 1;
  const at = (value: number) => `${50 + Math.max(-1.6, Math.min(1.6, value)) * 25}%`;
  return (
    <div className="absolute inset-x-0 top-[68%] flex flex-col items-center gap-3">
      <div className="relative h-[7rem] w-[14rem]">
        <div className={`absolute inset-x-1/4 inset-y-1/4 rounded-lg border-2 ${inside ? "border-gaze" : "border-line-strong"}`} />
        <div
          className={`absolute size-[1rem] -translate-x-1/2 -translate-y-1/2 rounded-full ${inside ? "bg-gaze" : "bg-text"}`}
          style={{ left: at(offset[0]), top: at(offset[1]) }}
        />
      </div>
      <p className="text-[1.1rem] text-muted">
        {inside ? "This is your head. Wander around inside the box." : "Too far: bring it back inside the box."}
      </p>
    </div>
  );
}

function Outcome({ phase, onRedo }: { phase: Exclude<Phase, { dot: number }>; onRedo: () => void }) {
  useEffect(() => {
    focusManager.focus("result" in phase ? "calibration.accept" : "calibration.redo");
  }, [phase]);

  const rating = "result" in phase ? rateCalibration(phase.result, window.innerHeight * window.devicePixelRatio) : null;
  // Nothing to press to carry on: only redoing it takes a choice.
  const left = useCountdown(rating !== null, ACCEPT_SECONDS, close);
  return (
    <div className="absolute inset-0 grid place-items-center">
      <div className="panel w-[40rem] max-w-[90%] p-8">
        <h1 className="font-display text-[1.7rem] font-semibold">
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
            <FocusButton
              id="calibration.accept"
              label={`Accept · ${left}`}
              icon={<Check />}
              size="lg"
              priority={1}
              onSelect={close}
            />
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
  const [phase, setPhase] = useState<Phase>({ dot: 0, collecting: false });
  // Set while a dot waits for "I am looking at it"; calling it starts the collection.
  const looking = useRef<(() => void) | null>(null);
  const shownAt = useRef(0);
  // The head as the tracker last saw it, for recording where it was calibrated.
  const head = useRef<HeadPose | null>(null);
  useEffect(
    () =>
      system.onGazeFeatures((features) => {
        if (features) head.current = { yaw: features.yaw, pitch: features.pitch };
      }),
    [],
  );

  const confirm = () => {
    if (performance.now() - shownAt.current < MIN_LOOK_MS) return;
    looking.current?.();
    looking.current = null;
  };

  useEffect(() => {
    let cancelled = false;
    setPhase({ dot: 0, collecting: false });
    void runCalibration(
      system,
      (dot, collecting) => !cancelled && setPhase({ dot, collecting }),
      // Closing must stop the run at once, even while the overlay is still fading out.
      () => cancelled || !useShell.getState().calibrating,
      () =>
        new Promise<void>((resolve) => {
          shownAt.current = performance.now();
          looking.current = resolve;
        }),
    ).then((outcome) => {
      if (!cancelled && outcome) setPhase("error" in outcome ? outcome : { result: outcome });
      // A calibration was made, whatever is done with the result screen: start-up waits for this.
      if (outcome && !("error" in outcome)) useShell.setState({ calibratedAt: Date.now() });
      // This is the head pose the calibration holds for; the indicator in the
      // system bar measures against it from now on.
      if (outcome && !("error" in outcome) && head.current) saveHeadRest(head.current);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const waiting = "dot" in phase;
  useEffect(() => {
    if (waiting) focusManager.focus("calibration.look");
  }, [waiting]);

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
            {/* Keyed so every dot starts with an open ring. */}
            <Dot key={phase.dot} index={phase.dot} collecting={phase.collecting} />
            {CALIBRATION_DOTS[phase.dot].head && (
              <>
                <p className="absolute inset-x-0 top-[60%] text-center text-[1.3rem] text-text">
                  Keep your eyes on the dot and move your head just slightly: a small turn, a small nod.
                </p>
                <HeadGuide />
              </>
            )}
            <p className="absolute inset-x-0 bottom-[2.2rem] text-center text-[1rem] text-muted">
              {phase.collecting
                ? "Keep looking at the dot."
                : "Move only your eyes to the dot, then select (Enter, a click, any input) while you are looking at it."}{" "}
              {phase.dot + 1} of {CALIBRATION_DOTS.length}. Back cancels.
            </p>
            {/* The whole screen is the button, on top of everything: select, a key or a click anywhere confirms. */}
            <Focusable id="calibration.look" onSelect={confirm} className="absolute inset-0" />
          </>
        ) : (
          <Outcome phase={phase} onRedo={() => setAttempt((n) => n + 1)} />
        )}
      </FocusScope>
    </motion.div>
  );
}

/**
 * Calibration for the webcam tracker: at each dot the user confirms, with
 * any input source, that they are looking at it; then a result they can
 * accept or redo the same way.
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
