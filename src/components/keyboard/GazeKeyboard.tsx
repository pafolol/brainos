import { ArrowBigUp, ArrowBigUpDash, Delete, Pause, Play, Volume2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFocusable } from "../../core/focus/Focusable";
import { CONTROL_ACTION } from "../../core/focus/types";
import { DwellKey } from "../../core/keyboard/dwellKey";
import { KeyboardPolicy } from "../../core/intent/policies";
import { sound } from "../../core/sound/SoundManager";
import type { GazeTyping } from "../../hooks/useGazeTyping";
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
  onText: (value: string) => void;
  /** Whether resting the eyes on it presses it. */
  dwell: boolean;
  span?: number;
  tone?: "letter" | "word" | "action";
  active?: boolean;
  disabled?: boolean;
}

/**
 * One key. Resting the eyes (or the pointer standing in for them) on it
 * fills it from the bottom; when full it is pressed, once. Enter, a click and
 * an SSVEP detection press it straight away.
 *
 * Keys are controls: looking at them never changes what the contextual
 * actions apply to.
 */
function GazeKey({ id, label, title, onPress, onText, dwell, span = 1, tone = "letter", active, disabled }: GazeKeyProps) {
  const { dwellMs, toleranceMs } = useSettings((s) => s.keyboard);
  const { ref, props, state } = useFocusable<HTMLDivElement>({
    id,
    onSelect: onPress,
    onText,
    disabled,
    actions: [CONTROL_ACTION, "type"],
  });
  const attending = dwell && !disabled && (state.gazed || state.hovered);

  // The newest callback and attention, readable from the animation loop.
  const live = useRef({ attending, onPress });
  live.current = { attending, onPress };
  const key = useRef(new DwellKey());
  key.current.configure({ dwellMs, toleranceMs });
  const frame = useRef(0);

  useEffect(() => {
    if (!attending) return;
    const tick = (now: number) => {
      const step = key.current.update(live.current.attending, now);
      const element = ref.current;
      // Written straight to the element: this changes every frame.
      element?.style.setProperty("--dwell", String(step.progress));
      if (step.pressed) {
        if (element) {
          element.setAttribute("data-pressed", "");
          setTimeout(() => element.removeAttribute("data-pressed"), PRESS_FLASH_MS);
        }
        sound.play("select");
        live.current.onPress();
      }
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
      className="fx gk-key"
      style={{ gridColumn: `span ${span}` }}
      aria-label={title}
      title={title}
    >
      <span className="gk-fill" />
      <span className="gk-label">{label}</span>
    </div>
  );
}

const ROWS: string[][] = [
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l", "ñ"],
  ["z", "x", "c", "v", "b", "n", "m"],
];

/** Focus-target id of a key that types `text`. */
function keyId(text: string): string {
  return `${KeyboardPolicy.PREFIX}${text}`;
}

interface GazeKeyboardProps {
  typing: GazeTyping;
  /** Reads the text aloud; adds a Speak key when given. */
  onSpeak?: () => void;
}

/**
 * An on-screen keyboard made to be typed with the eyes.
 *
 * The keys are few and large (11 columns, so a webcam tracker's error still
 * lands on the right one), there is a row of predicted words above them, and
 * a Pause key stops the eyes typing while the user reads or rests: while
 * paused only Pause itself answers to a stare.
 */
export function GazeKeyboard({ typing, onSpeak }: GazeKeyboardProps) {
  const [paused, setPaused] = useState(false);
  const { type } = typing;
  const dwell = !paused;

  const letter = (value: string) => (
    <GazeKey
      key={value}
      id={keyId(value)}
      label={typing.letterLabel(value)}
      title={value}
      onPress={() => type(value)}
      onText={type}
      dwell={dwell}
    />
  );
  const mark = (value: string, title: string) => (
    <GazeKey key={value} id={keyId(value)} label={value} title={title} onPress={() => type(value)} onText={type} dwell={dwell} />
  );

  return (
    <div className="gaze-keyboard" data-paused={paused || undefined}>
      <div className="gk-words">
        {[0, 1, 2, 3].map((index) => {
          const word = typing.predictions[index];
          return (
            <GazeKey
              key={index}
              id={`keyboard.word.${index + 1}`}
              label={word ?? ""}
              title={word ? `Type "${word}"` : "No suggestion"}
              onPress={() => word && typing.chooseWord(word)}
              onText={type}
              dwell={dwell}
              tone="word"
              disabled={!word}
            />
          );
        })}
      </div>

      <div className="gk-grid">
        {ROWS[0].map(letter)}
        <GazeKey
          id={keyId("\b")}
          label={<Delete />}
          title="Delete"
          onPress={() => type("\b")}
          onText={type}
          dwell={dwell}
          tone="action"
        />

        {ROWS[1].map(letter)}
        <GazeKey
          id="keyboard.accent"
          label="´"
          title="Accent the next vowel"
          onPress={typing.toggleAccent}
          onText={type}
          dwell={dwell}
          active={typing.accent}
        />

        <GazeKey
          id="keyboard.shift"
          label={typing.shift === "lock" ? <ArrowBigUpDash /> : <ArrowBigUp />}
          title={typing.shift === "off" ? "Capital" : typing.shift === "once" ? "Capitals on" : "Capitals off"}
          onPress={typing.cycleShift}
          onText={type}
          dwell={dwell}
          tone="action"
          active={typing.shift !== "off"}
        />
        {ROWS[2].map(letter)}
        {mark(",", "Comma")}
        {mark(".", "Full stop")}
        {mark("?", "Question mark")}

        <GazeKey
          id="keyboard.pause"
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
          onText={type}
          // Always answers to a stare: it is the way back.
          dwell
          span={2}
          tone="action"
          active={paused}
        />
        <GazeKey
          id={keyId(" ")}
          label="Space"
          title="Space"
          onPress={() => type(" ")}
          onText={type}
          dwell={dwell}
          span={onSpeak ? 6 : 8}
          tone="action"
        />
        {mark("¿", "Opening question mark")}
        {onSpeak && (
          <GazeKey
            id="keyboard.speak"
            label={
              <>
                <Volume2 /> Speak
              </>
            }
            title="Read the text aloud"
            onPress={onSpeak}
            onText={type}
            dwell={dwell}
            span={2}
            tone="action"
          />
        )}
      </div>
    </div>
  );
}
