import { ArrowBigUp, ArrowBigUpDash, ArrowLeft, Delete } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  cellsAt,
  isGroup,
  keyboardFrequencies,
  keysOf,
  pathAfter,
  ssvepCellId,
  ssvepTree,
  type KeyNode,
} from "../../core/keyboard/ssvepKeys";
import { wordId, type KeySpec } from "../../core/keyboard/layout";
import { stimulus } from "../../core/runtime";
import { system } from "../../core/system";
import type { GazeTyping } from "../../hooks/useGazeTyping";
import { useSettings } from "../../stores/settingsStore";
import { signalNow, useSsvepCalibration } from "../../stores/ssvepCalibrationStore";
import { useTelemetry } from "../../stores/telemetryStore";
import { GazeKey } from "./GazeKey";

/**
 * How long the cells stay still after a choice. The eyes need it to find the
 * next cell, and a decoder must not judge the new cells on signal from the
 * old one: it starts over at every onset.
 */
const REST_MS = 750;
/** Predicted words on offer: a 2 x 2 block in the middle of the screen. */
const WORDS_SHOWN = 4;

const LETTER = /^\p{L}$/u;

interface SsvepKeyboardProps {
  typing: GazeTyping;
}

/** How a cell reads and what it is called. */
interface Face {
  label: ReactNode;
  title: string;
  tone: "letter" | "word" | "action" | "group";
  active?: boolean;
  disabled?: boolean;
}

/**
 * An on-screen keyboard typed by SSVEP alone.
 *
 * A few large cells flicker, each at its own frequency. A cell is a group of
 * keys: looking at it until the decoder names its frequency opens it, and
 * its keys (or smaller groups) take over the cells, down to one key a cell.
 * After a key the groups come back. No cell is pressed by resting the eyes;
 * the cells are also ordinary focus targets, so arrows + Enter and a click
 * work as everywhere.
 *
 * The predicted words are the exception. They sit still in the middle of the
 * screen, as far from every cell as it gets, and resting the eyes on one
 * types it: a whole word for one look, with nothing more flickering.
 *
 * The groups are always the same letters in the same cells, in alphabetical
 * order, so where a letter is can be learnt once and found without reading.
 */
export function SsvepKeyboard({ typing }: SsvepKeyboardProps) {
  const targets = useSettings((s) => s.keyboard.ssvepTargets);
  const slotFrequencies = useSettings((s) => s.stimulus.frequencies);
  const controllers = useTelemetry((s) => s.socket.clients);
  const decoderOn = useSettings((s) => s.bci.decoder);
  const noSignal = useSsvepCalibration((s) => signalNow(s.signal) === false);

  // These keys are no use without a decoder, so opening them starts BrainOS's
  // own, once, unless one is already connected (the user's, from a terminal).
  useEffect(() => {
    const { bci, patch } = useSettings.getState();
    if (system.native && !bci.decoder && useTelemetry.getState().socket.clients === 0) patch("bci", { decoder: true });
  }, []);

  const tree = useMemo(() => ssvepTree(targets), [targets]);
  const [path, setPath] = useState<number[]>([]);
  /** Choices made, and the choice the cells last started flickering after. It opens on a rest. */
  const [choices, setChoices] = useState(1);
  const [settled, setSettled] = useState(0);
  const resting = choices !== settled;
  const choose = () => setChoices((n) => n + 1);

  // A path belongs to its tree.
  useEffect(() => setPath([]), [tree]);

  useEffect(() => {
    if (!resting) return;
    const timer = setTimeout(() => setSettled(choices), REST_MS);
    return () => clearTimeout(timer);
  }, [resting, choices]);

  const frequencies = keyboardFrequencies(targets, slotFrequencies).join();
  useEffect(() => {
    if (resting) return;
    stimulus.present(
      frequencies.split(",").map((frequency, index) => ({
        id: ssvepCellId(index),
        position: String(index + 1),
        frequency: Number(frequency),
      })),
    );
    return () => stimulus.present(null);
  }, [resting, frequencies]);

  const cells = cellsAt(tree, path, targets);
  const letter = (value: string) => (LETTER.test(value) ? typing.letterLabel(value) : value);

  const act = (key: KeySpec) => {
    switch (key.kind) {
      case "text":
        return typing.type(key.value ?? "");
      case "space":
        return typing.type(" ");
      case "backspace":
        return typing.type("\b");
      case "accent":
        return typing.toggleAccent();
      case "shift":
        return typing.cycleShift();
    }
  };

  const press = (index: number) => {
    const cell = cells[index];
    if (!cell) return;
    if (isGroup(cell)) setPath([...path, index]);
    else {
      act(cell);
      setPath(pathAfter(path, cell));
    }
    choose();
  };

  /** A key as a group's cell shows it: short, so a whole group fits. */
  const glyph = (key: KeySpec): ReactNode => {
    switch (key.kind) {
      case "space":
        return "␣";
      case "backspace":
        return "⌫";
      case "accent":
        return "´";
      case "shift":
        return "⇧";
      default:
        return letter(key.value ?? "");
    }
  };

  const face = (cell: KeyNode): Face => {
    if (isGroup(cell)) {
      const keys = keysOf(cell);
      // A group of groups shows every key in it; a group among keys is just "more".
      const nested = cell.cells.every(isGroup);
      return {
        label: (
          <span className="gk-group">
            {(nested ? keys : cell.cells).map((inner, index) => (
              <span key={index}>{isGroup(inner) ? "⋯" : glyph(inner)}</span>
            ))}
          </span>
        ),
        title: `Keys ${keys.map((key) => key.value ?? key.kind).join(" ")}`,
        tone: "group",
      };
    }
    switch (cell.kind) {
      case "space":
        return { label: "Space", title: "Space", tone: "action" };
      case "backspace":
        return { label: <Delete />, title: "Delete", tone: "action" };
      case "back":
        return {
          label: (
            <>
              <ArrowLeft /> Back
            </>
          ),
          title: "Back to the groups",
          tone: "action",
        };
      case "accent":
        return { label: "´", title: "Accent the next vowel", tone: "letter", active: typing.accent };
      case "shift":
        return {
          label: typing.shift === "lock" ? <ArrowBigUpDash /> : <ArrowBigUp />,
          title: typing.shift === "off" ? "Capital" : typing.shift === "once" ? "Capitals on" : "Capitals off",
          tone: "action",
          active: typing.shift !== "off",
        };
      default:
        return { label: letter(cell.value ?? ""), title: cell.value ?? "", tone: "letter" };
    }
  };

  return (
    <div className="gaze-keyboard ssvep-keyboard" data-resting={resting || undefined}>
      {controllers === 0 ? (
        <div className="ssvep-status">
          {!system.native
            ? "No decoder connected: run python tools/eeg/ssvep_decoder.py"
            : decoderOn
              ? "Starting the decoder…"
              : "The decoder is off: switch it on in Settings, under BCI"}
        </div>
      ) : (
        // The decoder is there but deaf: nothing looked at will be detected.
        noSignal && <div className="ssvep-status">No signal from the headset: check it is on and streaming</div>
      )}
      <div
        className="ssvep-cells"
        data-targets={targets}
        style={{ gridTemplateColumns: `repeat(${targets / 2}, minmax(0, 1fr))` }}
      >
        {cells.map((cell, index) => {
          const shown: Face = cell ? face(cell) : { label: "", title: "Empty", tone: "action", disabled: true };
          return (
            <GazeKey
              key={ssvepCellId(index)}
              id={ssvepCellId(index)}
              {...shown}
              // A stare here is how the cell is chosen by SSVEP; it must not also press it.
              dwell={false}
              onPress={() => press(index)}
            />
          );
        })}
      </div>
      <div className="ssvep-words">
        {typing.predictions.slice(0, WORDS_SHOWN).map((word, index) => (
          <GazeKey
            key={wordId(index)}
            id={wordId(index)}
            label={word}
            title={`Type "${word}"`}
            tone="word"
            onPress={() => {
              typing.chooseWord(word);
              // A new word starts from the groups, and the decoder starts over with it.
              setPath([]);
              choose();
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** Switches between four cells and six. */
export function SsvepTargetsKey({ className = "" }: { className?: string }) {
  const targets = useSettings((s) => s.keyboard.ssvepTargets);
  const patch = useSettings((s) => s.patch);
  return (
    <GazeKey
      id="keyboard.ssvep.targets"
      label={targets === 4 ? "6 cells" : "4 cells"}
      title={
        targets === 4
          ? "Six cells: two looks a letter, frequencies closer together"
          : "Four cells: three looks a letter, easier to tell apart"
      }
      onPress={() => patch("keyboard", { ssvepTargets: targets === 4 ? 6 : 4 })}
      tone="action"
      className={className}
    />
  );
}
