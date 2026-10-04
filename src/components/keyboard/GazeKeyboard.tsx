import { ArrowBigUp, ArrowBigUpDash, ArrowLeft, Crosshair, Delete, Pause, Play } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFocusable } from "../../core/focus/Focusable";
import { useFocusStore } from "../../core/focus/focusStore";
import { CONTROL_ACTION } from "../../core/focus/types";
import { DwellKey } from "../../core/keyboard/dwellKey";
import type { Point } from "../../core/gaze/aim";
import {
  LARGE_GROUPS,
  compactLayout,
  effectiveKeySize,
  largeLayout,
  type KeySize,
  type KeySpec,
} from "../../core/keyboard/layout";
import { pushBackHandler } from "../../core/shell/shell";
import { sound } from "../../core/sound/SoundManager";
import type { GazeTyping } from "../../hooks/useGazeTyping";
import { aim, useAim } from "../../stores/aimStore";
import { useSettings } from "../../stores/settingsStore";
import { useTelemetry } from "../../stores/telemetryStore";

/** What a delete key types: the TEXT convention for backspace. */
const BACKSPACE_TEXT = "\b";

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

const MARK_TITLES: Record<string, string> = {
  ",": "Comma",
  ".": "Full stop",
  "?": "Question mark",
  "¿": "Opening question mark",
};

const LETTER = /^\p{L}$/u;

/** The key at the end of the bottom row, which the screen chooses. */
export interface ExtraKey {
  label: ReactNode;
  title: string;
  onPress: () => void;
}

interface GazeKeyboardProps {
  typing: GazeTyping;
  /** At the end of the bottom row: Speak, Send, Go… */
  extraKey?: ExtraKey;
}

/**
 * An on-screen keyboard made to be typed with the eyes.
 *
 * Compact keys show every letter at once on 11 columns. Large keys show six
 * big groups: looking at a group opens it, and the letter is the second
 * look. Large keys take two looks a letter but forgive an aim that is off by
 * a whole compact key, which a squint or a rough calibration can be.
 *
 * Above the keys is a row of predicted words, and a Pause key stops the eyes
 * typing while the user reads or rests: while paused only Pause itself
 * answers to a stare. Digits and symbols are on a second page.
 */
export function GazeKeyboard({ typing, extraKey }: GazeKeyboardProps) {
  const size = useKeySize();
  // A pointer standing in for the eyes says nothing about how they aim.
  const learnAim = useSettings((s) => s.keyboard.learnAim && s.eyeTracking.source !== "pointer");
  /** The last press by the eyes, until the next press says whether it was meant. */
  const pending = useRef<(EyePress & { deleting: boolean }) | null>(null);
  // Aiming changes the correction a pending press was measured under.
  const aiming = useAim((s) => s.aiming);
  useEffect(() => {
    if (aiming) pending.current = null;
  }, [aiming]);
  const [paused, setPaused] = useState(false);
  const [openGroup, setOpenGroup] = useState<number | null>(null);
  const { type, page } = typing;
  const dwell = !paused;
  const large = size === "large";

  // A group belongs to its page and size.
  useEffect(() => setOpenGroup(null), [page, size]);

  const layout = large ? largeLayout(page, openGroup, Boolean(extraKey)) : compactLayout(page, Boolean(extraKey));

  /** Large keys: after a key in a group, the groups come back. */
  const done = () => setOpenGroup(null);
  /** Accent and shift live on the symbols page of the large keys, but act on letters. */
  const toLetters = () => {
    if (large && page === "symbols") typing.togglePage();
    done();
  };

  const label = (value: string) => (LETTER.test(value) ? typing.letterLabel(value) : value);

  /**
   * Every press settles the one before it: a press followed by Delete was
   * a mistake; anything else was meant, so where the eyes rested on it
   * shows how far off their aim is (`core/gaze/aim.ts`).
   */
  const pressed = (spec: KeySpec) => (eyes: EyePress | null) => {
    const deleting = spec.kind === "backspace";
    const previous = pending.current;
    if (previous && learnAim && (!deleting || previous.deleting)) aim.learn(previous.seen, previous.centre);
    pending.current = eyes ? { ...eyes, deleting } : null;
  };

  const render = (spec: KeySpec): ReactNode => {
    const common = { id: spec.id, span: spec.span, onText: type, dwell, onPressed: pressed(spec) };
    switch (spec.kind) {
      case "text": {
        const value = spec.value ?? "";
        return (
          <GazeKey
            {...common}
            label={label(value)}
            title={MARK_TITLES[value] ?? value}
            onPress={() => {
              type(value);
              done();
            }}
          />
        );
      }
      case "word": {
        const word = typing.predictions[Number(spec.value)];
        return (
          <GazeKey
            {...common}
            label={word ?? ""}
            title={word ? `Type "${word}"` : "No suggestion"}
            onPress={() => {
              if (word) typing.chooseWord(word);
              done();
            }}
            tone="word"
            disabled={!word}
          />
        );
      }
      case "group": {
        const keys = LARGE_GROUPS[page][Number(spec.value)] ?? [];
        return (
          <GazeKey
            {...common}
            label={<span className="gk-group">{keys.map((key) => groupLabel(key, label))}</span>}
            title={`Keys ${keys.map((key) => key.value ?? key.kind).join(" ")}`}
            onPress={() => setOpenGroup(Number(spec.value))}
            tone="group"
          />
        );
      }
      case "back":
        return (
          <GazeKey
            {...common}
            label={
              <>
                <ArrowLeft /> Back
              </>
            }
            title="Back to the groups"
            onPress={done}
            tone="action"
          />
        );
      case "backspace":
        return (
          <GazeKey {...common} label={<Delete />} title="Delete" onPress={() => type(BACKSPACE_TEXT)} tone="action" />
        );
      case "space":
        return (
          <GazeKey
            {...common}
            label="Space"
            title="Space"
            onPress={() => {
              type(" ");
              done();
            }}
            tone="action"
          />
        );
      case "accent":
        return (
          <GazeKey
            {...common}
            label="´"
            title="Accent the next vowel"
            onPress={() => {
              typing.toggleAccent();
              toLetters();
            }}
            active={typing.accent}
          />
        );
      case "shift":
        return (
          <GazeKey
            {...common}
            label={typing.shift === "lock" ? <ArrowBigUpDash /> : <ArrowBigUp />}
            title={typing.shift === "off" ? "Capital" : typing.shift === "once" ? "Capitals on" : "Capitals off"}
            onPress={() => {
              typing.cycleShift();
              toLetters();
            }}
            tone="action"
            active={typing.shift !== "off"}
          />
        );
      case "page":
        return (
          <GazeKey
            {...common}
            label={page === "symbols" ? "abc" : "123"}
            title={page === "symbols" ? "Letters" : "Numbers and symbols"}
            onPress={typing.togglePage}
            tone="action"
          />
        );
      case "pause":
        return (
          <GazeKey
            {...common}
            label={
              paused ? (
                <>
                  <Play /> Resume
                </>
              ) : (
                <>
                  <Pause /> Pause
                </>
              )
            }
            title={paused ? "Let the eyes type again" : "Stop the eyes typing"}
            onPress={() => setPaused((p) => !p)}
            // Always answers to a stare: it is the way back.
            dwell
            tone="action"
            active={paused}
          />
        );
      case "extra":
        return extraKey ? (
          <GazeKey {...common} label={extraKey.label} title={extraKey.title} onPress={extraKey.onPress} tone="action" />
        ) : null;
    }
  };

  return (
    <div className="gaze-keyboard" data-size={size} data-paused={paused || undefined}>
      {layout.bands.map((band) => (
        <div
          key={band.role}
          className="gk-band"
          data-role={band.role}
          style={{ gridTemplateColumns: `repeat(${band.columns}, minmax(0, 1fr))` }}
        >
          {band.rows.flat().map((spec) => (
            <Fragment key={spec.id}>{render(spec)}</Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

/** One key of a group, as the group's tile shows it. */
function groupLabel(key: KeySpec, label: (value: string) => string): ReactNode {
  const shown = key.kind === "accent" ? "´" : key.kind === "shift" ? "⇧" : label(key.value ?? "");
  return <span key={key.id}>{shown}</span>;
}

/** Switches between compact and large keys; pressed like any key. */
export function KeySizeKey({ className = "" }: { className?: string }) {
  const size = useKeySize();
  const patch = useSettings((s) => s.patch);
  return (
    <GazeKey
      id="keyboard.size"
      label={size === "large" ? "Smaller keys" : "Bigger keys"}
      title={size === "large" ? "Show every key at once" : "Fewer, bigger keys: two looks a letter"}
      onPress={() => patch("keyboard", { size: size === "large" ? "compact" : "large" })}
      tone="action"
      active={size === "large"}
      className={className}
    />
  );
}

/** The key size showing: the setting, with "auto" settled by the tracker. */
export function useKeySize(): KeySize {
  const setting = useSettings((s) => s.keyboard.size);
  const source = useSettings((s) => s.eyeTracking.source);
  const accuracy = useTelemetry((s) => s.gaze.accuracy);
  return effectiveKeySize(setting, source, accuracy, window.devicePixelRatio);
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

function AimScreen({ onDone }: { onDone: () => void }) {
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
