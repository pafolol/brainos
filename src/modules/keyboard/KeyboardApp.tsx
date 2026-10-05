import { Volume2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AimKey, GazeKey } from "../../components/keyboard/GazeKey";
import { SsvepKeyboard, SsvepPredictKey, SsvepTargetsKey } from "../../components/keyboard/SsvepKeyboard";
import { Focusable } from "../../core/focus/Focusable";
import { useGazeTyping } from "../../hooks/useGazeTyping";
import { usePredictions } from "../../hooks/usePredictions";

function speak(text: string): void {
  if (!("speechSynthesis" in window) || !text.trim()) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "es-ES";
  window.speechSynthesis.speak(utterance);
}

/**
 * Writing without hands: the text above a keyboard whose flickering groups
 * of keys are chosen by SSVEP.
 */
export default function KeyboardApp() {
  const [text, setText] = useState("");
  const builtIn = useGazeTyping(text, setText);
  // The model's predictions when it has a key and an answer; the built-in ones until then.
  const predicted = usePredictions(text, builtIn.predictions);
  const typing = useMemo(() => ({ ...builtIn, predictions: predicted.words }), [builtIn, predicted.words]);
  const page = useRef<HTMLDivElement>(null);

  // Keep the newest line in view as the text grows.
  useEffect(() => {
    page.current?.scrollTo({ top: page.current.scrollHeight });
  }, [text]);

  const readAloud = useCallback(() => speak(text), [text]);

  return (
    <div className="flex h-full flex-col gap-[1rem]">
      <div className="flex flex-none items-stretch gap-[1rem]">
        <Focusable
          id="keyboard.page"
          priority={1}
          actions={["text"]}
          onText={typing.type}
          // With no action row the module reaches up beside "Start selection": start clear of it.
          className="fx-ring panel ml-[10.5rem] min-w-0 flex-1 !rounded-[1.4rem] px-7 py-2"
        >
          {/* The cells need the room more than the text does. */}
          <div ref={page} className="scroll-y h-[3.6rem] text-[1.5rem] leading-[1.25] break-words whitespace-pre-wrap">
            {text ? <span className="text-text">{text}</span> : <span className="text-faint">Look at a flickering group of keys</span>}
            <span className="caret" />
          </div>
        </Focusable>

        <SsvepPredictKey className="w-[10rem]" />
        <SsvepTargetsKey className="w-[9rem]" />
        <AimKey className="w-[9rem]" />
        <GazeKey
          id="keyboard.speak"
          label={
            <>
              <Volume2 /> Speak
            </>
          }
          title="Read the text aloud"
          onPress={readAloud}
          tone="action"
          className="w-[10rem]"
        />
      </div>

      <SsvepKeyboard typing={typing} letters={predicted.letters} lettersReady={predicted.ready} />
    </div>
  );
}
