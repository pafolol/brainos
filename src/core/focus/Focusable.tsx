import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { FOCUS_ID_ATTRIBUTE } from "../input/adapters/MouseAdapter";
import { focusManager } from "./FocusManager";
import { useFocusStore } from "./focusStore";
import { HOME_SCOPE } from "./types";

const FocusScopeContext = createContext<string>(HOME_SCOPE);

/** Every Focusable below registers into this scope. */
export function FocusScope({ name, children }: { name: string; children: ReactNode }) {
  return <FocusScopeContext.Provider value={name}>{children}</FocusScopeContext.Provider>;
}

/** The focus scope the calling component renders in. */
export function useFocusScope(): string {
  return useContext(FocusScopeContext);
}

export interface UseFocusableOptions {
  id: string;
  onSelect?: () => void;
  /** Provide to make this a text-entry target. */
  onText?: (value: string) => void;
  priority?: number;
  disabled?: boolean;
  actions?: string[];
}

export interface FocusableState {
  focused: boolean;
  hovered: boolean;
  gazed: boolean;
  selected: boolean;
}

/**
 * Registers an element as a focus target and reports its interaction state.
 * Spread `props` onto the element that `ref` points to.
 */
export function useFocusable<T extends HTMLElement = HTMLDivElement>(options: UseFocusableOptions) {
  const { id, priority, disabled, actions } = options;
  const scope = useContext(FocusScopeContext);
  const ref = useRef<T>(null);

  // Handlers change every render; keep the registration stable and read the
  // latest ones through a ref.
  const handlers = useRef(options);
  handlers.current = options;
  const acceptsText = Boolean(options.onText);
  const selectable = Boolean(options.onSelect);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return focusManager.register({
      id,
      scope,
      element,
      priority,
      disabled,
      actions,
      onSelect: selectable ? () => handlers.current.onSelect?.() : undefined,
      onText: acceptsText ? (value) => handlers.current.onText?.(value) : undefined,
    });
    // `actions` is compared by content so inline arrays do not re-register.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, scope, priority, disabled, acceptsText, selectable, actions?.join("|")]);

  const state: FocusableState = {
    focused: useFocusStore((s) => s.focusedId === id),
    hovered: useFocusStore((s) => s.hoveredId === id),
    gazed: useFocusStore((s) => s.gazeTargetId === id),
    selected: useFocusStore((s) => s.selectedId === id),
  };

  const props = {
    [FOCUS_ID_ATTRIBUTE]: id,
    "data-focused": state.focused || undefined,
    "data-hovered": state.hovered || undefined,
    "data-gazed": state.gazed || undefined,
    "data-selected": state.selected || undefined,
    "data-disabled": disabled || undefined,
  };

  return { ref: ref as RefObject<T>, props, state };
}

export interface FocusableProps extends UseFocusableOptions {
  className?: string;
  style?: CSSProperties;
  /** Marks a current choice (`data-active`), independent of focus. */
  active?: boolean;
  children?: ReactNode | ((state: FocusableState) => ReactNode);
}

/**
 * `<Focusable id="code" onSelect={open}>…</Focusable>`
 *
 * The element carries `data-focused` / `data-hovered` / `data-gazed` /
 * `data-selected` / `data-stimulated` for styling; pass a function as
 * children to read the state in React instead.
 */
export function Focusable({ className, style, active, children, ...options }: FocusableProps) {
  const { ref, props, state } = useFocusable<HTMLDivElement>(options);
  return (
    <div
      ref={ref}
      {...props}
      data-active={active || undefined}
      className={className ? `fx ${className}` : "fx"}
      style={style}
    >
      {typeof children === "function" ? children(state) : children}
    </div>
  );
}
