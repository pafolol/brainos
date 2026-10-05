import { Crosshair } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFocusable } from "../../core/focus/Focusable";
import { useFocusStore } from "../../core/focus/focusStore";
import { CONTROL_ACTION } from "../../core/focus/types";
import { DwellKey } from "../../core/keyboard/dwellKey";
import type { Point } from "../../core/gaze/aim";
import { pushBackHandler } from "../../core/shell/shell";
import { sound } from "../../core/sound/SoundManager";
import { aim, useAim } from "../../stores/aimStore";
import { useSettings } from "../../stores/settingsStore";

/** How long a key stays lit after the eyes pressed it. */
const PRESS_FLASH_MS = 220;

interface GazeKeyProps {
  /** `key:<text>` for keys that type text, so an SSVEP decoder can name them. */
  id: string;
  label: ReactNode;
  title: string;
  onPress: () => void;
  /** TEXT that arrives while this key has focus (a physical keyboard, a decoder). */
  onText?: (value: string) => void;
  /** Whether resting the eyes on it presses it. Defaults to true. */
  dwell?: boolean;
  span?: number;
  tone?: "letter" | "word" | "action" | "group";
  active?: boolean;
  disabled?: boolean;
  /** Extra classes, e.g. for a key that sits inside a text field. */
  className?: string;
  /**
   * Called just before `onPress`, on every press. For a press by the eyes
   * it carries where the gaze rested on average while the key filled, and
   * the key's centre; otherwise null.
   */
  onPressed?: (eyes: EyePress | null) => void;
}

/** Where the gaze rested while a key filled, and where the key's centre is. */
export interface EyePress {
  seen: Point;
  centre: Point;
}

/**
 * One key. Resting the eyes (or the pointer standing in for them) on it
 * fills it from the bottom; when full it is pressed, once. Enter, a click and
 * an SSVEP detection press it straight away.
 *
 * Keys are controls: looking at them never changes what the contextual
 * actions apply to.
 */
export function GazeKey({
  id,
  label,
  title,
  onPress,
  onText,
  dwell = true,
  span = 1,
  tone = "letter",
  active,
  disabled,
  className = "",
  onPressed,
}: GazeKeyProps) {
  const { dwellMs, toleranceMs } = useSettings((s) => s.keyboard);
  // Nothing is pressed by the eyes while they are being aimed.
  const aiming = useAim((s) => s.aiming);
  const { ref, props, state } = useFocusable<HTMLDivElement>({
    id,
    onSelect: () => {
      live.current.onPressed?.(null);
      live.current.onPress();
    },
    onText,
    disabled,
    actions: [CONTROL_ACTION, "type"],
  });
  const attending = dwell && !aiming && !disabled && (state.gazed || state.hovered);

  // The newest callbacks and attention, readable from the animation loop.
  const live = useRef({ attending, gazed: state.gazed, onPress, onPressed });
  live.current = { attending, gazed: state.gazed, onPress, onPressed };
  /** Where the gaze has rested during this wait (sum and count). */
  const rested = useRef({ x: 0, y: 0, n: 0 });
  const key = useRef(new DwellKey());
  key.current.configure({ dwellMs, toleranceMs });
  const frame = useRef(0);

  useEffect(() => {
    if (!attending) return;
    const tick = (now: number) => {
      const step = key.current.update(live.current.attending, now);
      const element = ref.current;
      const gaze = useFocusStore.getState().gazePoint;
      // The eyes, not a pointer standing in for them.
      if (live.current.gazed && gaze && !step.spent) {
        rested.current = { x: rested.current.x + gaze.x, y: rested.current.y + gaze.y, n: rested.current.n + 1 };
      }
      // Written straight to the element: this changes every frame.
      element?.style.setProperty("--dwell", String(step.progress));
      if (step.pressed) {
        if (element) {
          element.setAttribute("data-pressed", "");
          setTimeout(() => element.removeAttribute("data-pressed"), PRESS_FLASH_MS);
        }
        sound.play("select");
        const { x, y, n } = rested.current;
        const box = element?.getBoundingClientRect();
        live.current.onPressed?.(
          n > 0 && box
            ? { seen: { x: x / n, y: y / n }, centre: { x: box.left + box.width / 2, y: box.top + box.height / 2 } }
            : null,
        );
        live.current.onPress();
      }
      if (step.pressed || !step.tracking) rested.current = { x: 0, y: 0, n: 0 };
      frame.current = step.tracking ? requestAnimationFrame(tick) : 0;
    };
    if (!frame.current) frame.current = requestAnimationFrame(tick);
    // The loop ends itself once the key stops tracking.
  }, [attending, ref]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );

  return (
    <div
      ref={ref}
      {...props}
      data-tone={tone}
      data-active={active || undefined}
      className={`fx gk-key ${className}`}
      style={span > 1 ? { gridColumn: `span ${span}` } : undefined}
      aria-label={title}
      title={title}
    >
      <span className="gk-fill" />
      <span className="gk-label">{label}</span>
    </div>
  );
}

/** How long the dot is shown, and how much of the start (the eyes getting there) is left out. */
const AIM_MS = 2500;
const AIM_SETTLE_MS = 600;
/** Fewer gaze samples than this: no tracker is sending, nothing is changed. */
const AIM_MIN_SAMPLES = 10;
/** How long the result stays up. */
const AIM_RESULT_MS = 1600;

/**
 * Aim: one stare at a dot measures how far off the eyes' aim is, however
 * far, and corrects the gaze for it. Typing then keeps it tuned.
 */
export function AimKey({ className = "" }: { className?: string }) {
  const aiming = useAim((s) => s.aiming);
  const [open, setOpen] = useState(false);
  const offset = useAim((s) => s.offset);
  const corrected = Math.round(Math.hypot(offset.x, offset.y));
  return (
    <>
      <GazeKey
        id="keyboard.aim"
        label={
          <>
            <Crosshair /> Aim{corrected > 0 && <span className="gk-aim-amount">{corrected} px</span>}
          </>
        }
        title="Look at a dot, so the keys land where the eyes point"
        onPress={() => setOpen(true)}
        tone="action"
        active={aiming}
        className={className}
      />
      {open && <AimScreen onDone={() => setOpen(false)} />}
    </>
  );
}

export function AimScreen({ onDone }: { onDone: () => void }) {
  const [result, setResult] = useState<{ moved: number } | "no-gaze" | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  // The middle of the keyboard: the correction matters most where the keys are.
  const [dot] = useState(() => {
    const box = document.querySelector(".gaze-keyboard")?.getBoundingClientRect();
    return box
      ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  });

  useEffect(() => {
    aim.setAiming(true);
    const started = performance.now();
    const sum = { x: 0, y: 0, n: 0 };
    const unwatch = useFocusStore.subscribe((state, previous) => {
      const gaze = state.gazePoint;
      if (!gaze || gaze === previous.gazePoint || performance.now() - started < AIM_SETTLE_MS) return;
      sum.x += gaze.x;
      sum.y += gaze.y;
      sum.n++;
    });
    let close: ReturnType<typeof setTimeout> | undefined;
    const finish = setTimeout(() => {
      unwatch();
      // A pointer standing in for the eyes is not corrected (see the runtime).
      if (sum.n < AIM_MIN_SAMPLES || useSettings.getState().eyeTracking.source === "pointer") {
        setResult("no-gaze");
      } else {
        const seen = { x: sum.x / sum.n, y: sum.y / sum.n };
        aim.aimAt(seen, dot);
        setResult({ moved: Math.round(Math.hypot(seen.x - dot.x, seen.y - dot.y)) });
      }
      close = setTimeout(() => done.current(), AIM_RESULT_MS);
    }, AIM_MS);
    const releaseBack = pushBackHandler(() => {
      done.current();
      return true;
    });
    return () => {
      unwatch();
      clearTimeout(finish);
      clearTimeout(close);
      releaseBack();
      aim.setAiming(false);
    };
  }, [dot]);

  return createPortal(
    <div className="aim-screen">
      <span className="aim-dot" style={{ left: dot.x, top: dot.y }} data-done={result !== null || undefined} />
      <p className="aim-text" style={{ top: dot.y + 80 }}>
        {result === null
          ? "Look at the dot"
          : result === "no-gaze"
            ? "No eye tracker to aim: nothing changed"
            : result.moved < 8
              ? "Your aim is right on"
              : `Corrected by ${result.moved} px`}
      </p>
    </div>,
    document.body,
  );
}
