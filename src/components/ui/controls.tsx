import { Keyboard, Minus, Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Focusable } from "../../core/focus/Focusable";
import { GazeKey } from "../keyboard/GazeKeyboard";
import { KeyboardSheet } from "../keyboard/KeyboardSheet";

interface FocusButtonProps {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  onSelect: () => void;
  /** Marks the current choice in a group, independent of focus. */
  active?: boolean;
  disabled?: boolean;
  size?: "md" | "lg";
  block?: boolean;
  priority?: number;
  className?: string;
  /** Right-aligned secondary content, e.g. a value. */
  trailing?: ReactNode;
}

/** A button reachable from every input source through the focus system. */
export function FocusButton({
  id,
  label,
  icon,
  onSelect,
  active,
  disabled,
  size = "md",
  block,
  priority,
  className = "",
  trailing,
}: FocusButtonProps) {
  return (
    <Focusable
      id={id}
      onSelect={onSelect}
      disabled={disabled}
      priority={priority}
      active={active}
      className={`fx-ring btn ${size === "lg" ? "btn-lg" : ""} ${block ? "btn-block" : ""} ${className}`}
    >
      {icon}
      <span className="truncate">{label}</span>
      {trailing !== undefined && <span className="ml-auto pl-3 text-text/80">{trailing}</span>}
    </Focusable>
  );
}

interface ToggleRowProps {
  id: string;
  label: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  priority?: number;
}

/** A setting that flips on select. */
export function ToggleRow({ id, label, description, value, onChange, priority }: ToggleRowProps) {
  return (
    <Focusable
      id={id}
      priority={priority}
      onSelect={() => onChange(!value)}
      actions={["toggle"]}
      className="fx-ring row justify-between !py-3"
    >
      <span>
        <span className="block text-[1.1rem] font-semibold text-text">{label}</span>
        {description && <span className="block text-[0.92rem] text-muted">{description}</span>}
      </span>
      <Switch on={value} />
    </Focusable>
  );
}

export function Switch({ on }: { on: boolean }) {
  return (
    <span
      className={`relative h-[1.9rem] w-[3.2rem] flex-none rounded-full transition-colors duration-200 ${
        on ? "bg-[var(--sig-controller)]" : "bg-panel-strong"
      }`}
    >
      <span
        className={`absolute left-[0.15rem] top-1/2 h-[1.6rem] w-[1.6rem] -translate-y-1/2 rounded-full bg-white shadow-[0_0.15rem_0.4rem_rgba(0,0,0,0.3)] transition-transform duration-200 ${
          on ? "translate-x-[1.3rem]" : ""
        }`}
      />
    </span>
  );
}

interface StepperRowProps {
  id: string;
  label: string;
  description?: string;
  value: string;
  onDecrease: () => void;
  onIncrease: () => void;
}

/** A numeric setting with two large targets instead of a slider. */
export function StepperRow({ id, label, description, value, onDecrease, onIncrease }: StepperRowProps) {
  return (
    <div className="row justify-between !py-3">
      <span>
        <span className="block text-[1.1rem] font-semibold text-text">{label}</span>
        {description && <span className="block text-[0.92rem] text-muted">{description}</span>}
      </span>
      <span className="flex items-center gap-3">
        <FocusButton id={`${id}.less`} icon={<Minus />} label={<span className="sr-only">Less</span>} onSelect={onDecrease} className="!min-h-[2.8rem] !gap-0 !px-4" />
        <span className="w-[5.5rem] text-center text-[1.05rem] font-semibold tabular-nums text-text">{value}</span>
        <FocusButton id={`${id}.more`} icon={<Plus />} label={<span className="sr-only">More</span>} onSelect={onIncrease} className="!min-h-[2.8rem] !gap-0 !px-4" />
      </span>
    </div>
  );
}

interface ChoiceRowProps<T extends string> {
  id: string;
  label: string;
  description?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}

export function ChoiceRow<T extends string>({ id, label, description, value, options, onChange }: ChoiceRowProps<T>) {
  return (
    <div className="row justify-between !py-3">
      <span>
        <span className="block text-[1.1rem] font-semibold text-text">{label}</span>
        {description && <span className="block text-[0.92rem] text-muted">{description}</span>}
      </span>
      <span className="flex items-center gap-2">
        {options.map((option) => (
          <FocusButton
            key={option.value}
            id={`${id}.${option.value}`}
            label={option.label}
            active={option.value === value}
            onSelect={() => onChange(option.value)}
            className="!min-h-[2.8rem]"
          />
        ))}
      </span>
    </div>
  );
}

interface TextTargetProps {
  id: string;
  value: string;
  /** A state setter: TEXT commands can arrive faster than React re-renders. */
  onChange: Dispatch<SetStateAction<string>>;
  onSubmit?: () => void;
  /** What submitting does, on the on-screen keyboard's key: Send, Go, Run… */
  submitLabel?: string;
  placeholder?: string;
  /** What the field is for, shown above the text on the on-screen keyboard. Defaults to the placeholder. */
  label?: string;
  prefix?: ReactNode;
  mono?: boolean;
  /**
   * Typed exactly as pressed on the on-screen keyboard: no automatic capital,
   * no word suggestions. Defaults to `mono` (commands, paths, keys); set it
   * for an address field.
   */
  plain?: boolean;
  /** Offer the on-screen keyboard. Defaults to true. */
  keyboard?: boolean;
  priority?: number;
  className?: string;
}

/**
 * Text entry driven by TEXT commands rather than a DOM input, so typing
 * works identically from a keyboard, an on-screen keyboard or an external process.
 *
 * The keyboard button at its end opens the on-screen keyboard for it; like
 * every key, it is pressed by resting the eyes on it.
 */
export function TextTarget({
  id,
  value,
  onChange,
  onSubmit,
  submitLabel,
  placeholder,
  label,
  prefix,
  mono,
  plain = mono,
  keyboard = true,
  priority,
  className = "",
}: TextTargetProps) {
  const [typing, setTyping] = useState(false);
  return (
    <>
      <Focusable
        id={id}
        priority={priority}
        actions={["text", "submit"]}
        onSelect={() => onSubmit?.()}
        onText={(text) => onChange((current) => (text === "\b" ? current.slice(0, -1) : current + text))}
        className={`fx-ring flex min-h-[3.6rem] items-center gap-3 rounded-[0.9rem] border border-transparent bg-panel-strong px-5 text-[1.1rem] ${
          mono ? "font-mono" : ""
        } ${className}`}
      >
        {(state) => (
          <>
            {prefix && <span className="flex-none text-muted">{prefix}</span>}
            <TextLine value={value}>
              {value ? (
                <span className="text-text">{value}</span>
              ) : (
                !state.focused && <span className="text-faint">{placeholder}</span>
              )}
              {state.focused && <span className="caret" />}
              {state.focused && !value && <span className="ml-2 text-faint">{placeholder}</span>}
            </TextLine>
            {keyboard && (
              <GazeKey
                id={`${id}.keyboard`}
                label={<Keyboard />}
                title="Type with the eyes"
                onPress={() => setTyping(true)}
                tone="action"
                className="gk-key-inline"
              />
            )}
          </>
        )}
      </Focusable>
      {typing && (
        <KeyboardSheet
          label={label ?? placeholder ?? "Text"}
          value={value}
          onChange={onChange}
          onClose={() => setTyping(false)}
          onSubmit={onSubmit}
          submitLabel={submitLabel}
          plain={plain}
          mono={mono}
        />
      )}
    </>
  );
}

/** One line of entered text that keeps its end, where the typing happens, in view. */
function TextLine({ value, children }: { value: string; children: ReactNode }) {
  const line = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (line.current) line.current.scrollLeft = line.current.scrollWidth;
  }, [value]);
  return (
    <span ref={line} className="min-w-0 flex-1 overflow-hidden whitespace-nowrap">
      {children}
    </span>
  );
}

/** Uniform heading for a block of content inside a module. */
export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-4">
      <h2 className="text-[1.02rem] font-semibold text-muted">{children}</h2>
      {aside && <span className="text-[0.9rem] text-faint">{aside}</span>}
    </div>
  );
}
