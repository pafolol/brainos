import { Volume2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FocusButton } from "../../components/ui/controls";
import { AimKey, GazeKeyboard, KeySizeKey } from "../../components/keyboard/GazeKeyboard";
import {
  KeyInputKey,
  SsvepKeyboard,
  SsvepPredictKey,
  SsvepTargetsKey,
} from "../../components/keyboard/SsvepKeyboard";
import { Focusable } from "../../core/focus/Focusable";
import { useContextProvider } from "../../hooks/useContextActions";
import { useGazeTyping } from "../../hooks/useGazeTyping";
import { usePredictions } from "../../hooks/usePredictions";
import { notify } from "../../stores/notificationStore";
import { useSettings } from "../../stores/settingsStore";

const DWELL_STEP_MS = 100;
const MIN_DWELL_MS = 400;
const MAX_DWELL_MS = 2500;

function speak(text: string): void {
  if (!("speechSynthesis" in window) || !text.trim()) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "es-ES";
  window.speechSynthesis.speak(utterance);
}

/**
 * Writing with the eyes: the text, large, above a keyboard whose keys are
 * pressed by resting the eyes on them, or whose flickering groups of keys
 * are chosen by SSVEP.
 */
export default function KeyboardApp() {
  const [text, setText] = useState("");
  const builtIn = useGazeTyping(text, setText);
  // The model's predictions when it has a key and an answer; the built-in ones until then.
  const predicted = usePredictions(text, builtIn.predictions);
  const typing = useMemo(() => ({ ...builtIn, predictions: predicted.words }), [builtIn, predicted.words]);
  const dwellMs = useSettings((s) => s.keyboard.dwellMs);
  const ssvep = useSettings((s) => s.keyboard.input === "ssvep");
  const patch = useSettings((s) => s.patch);
  const page = useRef<HTMLDivElement>(null);

  // Keep the newest line in view as the text grows.
  useEffect(() => {
    page.current?.scrollTo({ top: page.current.scrollHeight });
  }, [text]);

  const readAloud = useCallback(() => speak(text), [text]);

  useContextProvider(
    "keyboard.text",
    // SSVEP keys take the whole screen: no action row, and no markers beside the cells.
    () => (ssvep ? null : {
      id: "keyboard.text",
      label: "Your text",
      actions: [
        { id: "speak", label: "Speak", icon: "explain", disabled: !text.trim(), execute: readAloud },
        {
          id: "copy",
          label: "Copy",
          icon: "check",
          disabled: !text,
          execute: async () => {
            try {
              await navigator.clipboard.writeText(text);
              notify("Copied", "The text is on the clipboard.");
            } catch {
              notify("Could not copy", "The clipboard is not available here.", "warning");
            }
          },
        },
        { id: "clear", label: "Clear", icon: "delete", danger: true, disabled: !text, execute: () => setText("") },
      ],
    }),
    [text, readAloud, ssvep],
  );

  const setDwell = (ms: number) => patch("keyboard", { dwellMs: Math.min(MAX_DWELL_MS, Math.max(MIN_DWELL_MS, ms)) });

  return (
    <div className="flex h-full flex-col gap-[1rem]">
      <div className="flex flex-none items-stretch gap-[1rem]">
        <Focusable
          id="keyboard.page"
          priority={1}
          actions={["text"]}
          onText={typing.type}
          className={`fx-ring panel min-w-0 flex-1 !rounded-[1.4rem] px-7 ${
            // With no action row the module reaches up beside "Start selection": start clear of it.
            ssvep ? "ml-[10.5rem] py-2" : "py-4"
          }`}
        >
          {/* The SSVEP cells need the room more than the text does. */}
          <div
            ref={page}
            className={`scroll-y leading-[1.25] break-words whitespace-pre-wrap ${
              ssvep ? "h-[3.6rem] text-[1.5rem]" : "h-[7.6rem] text-[2.1rem]"
            }`}
          >
            {text ? (
              <span className="text-text">{text}</span>
            ) : (
              <span className="text-faint">{ssvep ? "Look at a flickering group of keys" : "Look at a key to type"}</span>
            )}
            <span className="caret" />
          </div>
        </Focusable>

        {ssvep ? (
          <>
            <SsvepPredictKey className="w-[10rem]" />
            <SsvepTargetsKey className="w-[9rem]" />
          </>
        ) : (
          <>
            <div className="panel flex flex-none flex-col items-center justify-center gap-2 !rounded-[1.4rem] px-4">
              <span className="text-[0.9rem] text-muted">Time on a key</span>
              <div className="flex items-center gap-2">
                <FocusButton
                  id="keyboard.dwell.less"
                  label="−"
                  onSelect={() => setDwell(dwellMs - DWELL_STEP_MS)}
                  className="!min-h-[2.8rem] !px-4 text-xl"
                />
                <span className="w-[4.6rem] text-center font-mono text-[1.05rem] text-text">
                  {(dwellMs / 1000).toFixed(1)} s
                </span>
                <FocusButton
                  id="keyboard.dwell.more"
                  label="+"
                  onSelect={() => setDwell(dwellMs + DWELL_STEP_MS)}
                  className="!min-h-[2.8rem] !px-4 text-xl"
                />
              </div>
            </div>
            <AimKey className="w-[10rem]" />
            <KeySizeKey className="w-[11rem]" />
          </>
        )}
        <KeyInputKey className="w-[10rem]" />
      </div>

      {ssvep ? (
        <SsvepKeyboard typing={typing} letters={predicted.letters} lettersReady={predicted.ready} />
      ) : (
        <GazeKeyboard
          typing={typing}
          extraKey={{
            label: (
              <>
                <Volume2 /> Speak
              </>
            ),
            title: "Read the text aloud",
            onPress: readAloud,
          }}
        />
      )}
    </div>
  );
}
