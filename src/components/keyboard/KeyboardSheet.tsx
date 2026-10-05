import { CornerDownLeft } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { FocusScope, Focusable } from "../../core/focus/Focusable";
import { focusManager } from "../../core/focus/FocusManager";
import { useFocusStore } from "../../core/focus/focusStore";
import { pushBackHandler } from "../../core/shell/shell";
import { useContextProvider } from "../../hooks/useContextActions";
import { useGazeTyping } from "../../hooks/useGazeTyping";
import { AimKey, GazeKeyboard, GazeKey, KeySizeKey } from "./GazeKeyboard";

/** The sheet takes over focus, so only its keys answer to the eyes. */
const SCOPE = "overlay:keyboard";

export interface KeyboardSheetProps {
  /** What is being written, in the user's words. */
  label: string;
  value: string;
  onChange: (text: string) => void;
  onClose: () => void;
  /** What the field does with the text (send, go, run). Closes the sheet. */
  onSubmit?: () => void;
  submitLabel?: string;
  /** Typed exactly as pressed: see `GazeTypingOptions.plain`. */
  plain?: boolean;
  mono?: boolean;
}

/**
 * The on-screen keyboard, opened over a module for one of its text fields.
 *
 * It types into the field's own value, so the module sees ordinary edits.
 * While it is open it owns focus (a scope of its own, like calibration):
 * the eyes cannot press anything behind it, and leaving it (Done, Back, or
 * the module closing) gives focus back to where it was.
 */
export function KeyboardSheet({
  label,
  value,
  onChange,
  onClose,
  onSubmit,
  submitLabel = "Enter",
  plain,
  mono,
}: KeyboardSheetProps) {
  const typing = useGazeTyping(value, onChange, { plain });
  const page = useRef<HTMLDivElement>(null);
  // The field's handlers change with every render of the module; the sheet
  // and its contextual actions read the newest ones.
  const handlers = useRef({ onClose, onSubmit, onChange });
  handlers.current = { onClose, onSubmit, onChange };
  const close = useCallback(() => handlers.current.onClose(), []);
  const clear = useCallback(() => handlers.current.onChange(""), []);
  const canSubmit = Boolean(onSubmit);
  const submit = useCallback(() => {
    handlers.current.onSubmit?.();
    handlers.current.onClose();
  }, []);

  useEffect(() => {
    const previous = focusManager.scope;
    focusManager.setScope(SCOPE);
    const releaseBack = pushBackHandler(() => {
      close();
      return true;
    });
    // HOME (or anything else) moving the shell on closes the sheet with it.
    const unwatch = useFocusStore.subscribe((state) => {
      if (state.scope !== SCOPE) close();
    });
    return () => {
      unwatch();
      releaseBack();
      if (focusManager.scope === SCOPE) focusManager.setScope(previous);
    };
  }, [close]);

  // Keep the newest line in view as the text grows.
  useEffect(() => {
    page.current?.scrollTo({ top: page.current.scrollHeight });
  }, [value]);

  return createPortal(
    <FocusScope name={SCOPE}>
      <SheetActions
        value={value}
        clear={clear}
        close={close}
        submit={canSubmit ? submit : undefined}
        submitLabel={submitLabel}
      />
      <div className="keyboard-sheet">
        <div className="flex flex-none items-stretch gap-[1rem]">
          <Focusable
            id="keyboard.sheet.text"
            priority={1}
            actions={["text"]}
            onText={typing.type}
            onSelect={canSubmit ? submit : undefined}
            className="fx-ring panel min-w-0 flex-1 !rounded-[1.4rem] px-7 py-3"
          >
            <span className="block text-[0.95rem] text-muted">{label}</span>
            <div
              ref={page}
              className={`scroll-y h-[5.4rem] text-[1.9rem] leading-[1.3] break-words whitespace-pre-wrap ${mono ? "font-mono" : ""}`}
            >
              <span className="text-text">{value}</span>
              <span className="caret" />
            </div>
          </Focusable>
          <AimKey className="w-[9rem]" />
          <KeySizeKey className="w-[10rem]" />
          <GazeKey
            id="keyboard.sheet.done"
            label="Done"
            title="Close the keyboard"
            onPress={close}
            onText={typing.type}
            tone="action"
            className="w-[10rem]"
          />
        </div>

        <GazeKeyboard
          typing={typing}
          extraKey={
            canSubmit
              ? {
                  label: (
                    <>
                      <CornerDownLeft /> {submitLabel}
                    </>
                  ),
                  title: submitLabel,
                  onPress: submit,
                }
              : undefined
          }
        />
      </div>
    </FocusScope>,
    document.body,
  );
}

/** The same choices as contextual actions, so an SSVEP decoder reaches them too. */
function SheetActions({
  value,
  clear,
  close,
  submit,
  submitLabel,
}: {
  value: string;
  clear: () => void;
  close: () => void;
  submit?: () => void;
  submitLabel: string;
}) {
  useContextProvider(
    "keyboard.sheet",
    () => ({
      id: "keyboard.sheet",
      label: "Keyboard",
      actions: [
        ...(submit
          ? [{ id: "submit", label: submitLabel, icon: "check", disabled: !value.trim(), execute: submit }]
          : []),
        { id: "done", label: "Done", icon: "back", execute: close },
        { id: "clear", label: "Clear", icon: "delete", danger: true, disabled: !value, execute: clear },
      ],
    }),
    [value, clear, close, submit, submitLabel],
  );
  return null;
}
