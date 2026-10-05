import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Check,
  CircleStop,
  Cpu,
  Eye,
  FlaskConical,
  FolderOpen,
  History,
  Info,
  ListChecks,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Palette,
  PencilLine,
  Pin,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, type CSSProperties } from "react";
import { FocusScope, Focusable } from "../../core/focus/Focusable";
import { useFocusStore } from "../../core/focus/focusStore";
import { contextEngine } from "../../core/runtime";
import { CONTROL_ACTION } from "../../core/focus/types";
import { SLOT_COLORS, compassOf, stimulusId } from "../../core/stimulus/ssvep";
import { useContextState } from "../../hooks/useContextActions";
import { useSettings } from "../../stores/settingsStore";

/** Icons actions can ask for by name. Unknown names simply show no icon. */
const ICONS: Record<string, LucideIcon> = {
  back: ArrowLeft,
  check: Check,
  changes: ListChecks,
  delete: Trash2,
  edit: PencilLine,
  explain: MessageSquare,
  fix: Wrench,
  history: History,
  info: Info,
  model: Cpu,
  more: MoreHorizontal,
  move: ArrowUpDown,
  new: Plus,
  open: FolderOpen,
  permit: ShieldCheck,
  pin: Pin,
  plan: ListChecks,
  preview: Eye,
  retry: RotateCcw,
  run: Play,
  sparkles: Sparkles,
  stop: CircleStop,
  style: Palette,
  test: FlaskConical,
  undo: Undo2,
  x: X,
};

/** Which way to look for each slot, in slot order. */
const SLOT_ARROW_ICONS: LucideIcon[] = [ArrowUp, ArrowLeft, ArrowDown, ArrowRight];

/** Room modules leave free for the row and the markers, per edge. */
const RESERVED = { "--action-dock": "9.4rem", "--action-side": "2.8rem" };

/**
 * The contextual action surface: up to four actions for whatever is
 * currently selected.
 *
 * It has two parts. The row at the bottom names the actions and is for
 * reading. Each action also has a marker in its colour at one edge of the
 * screen (1 top, 2 left, 3 bottom, 4 right), which is for looking at: the
 * marker carries no text, and it is what flickers for SSVEP. The colour and
 * the arrow on each entry of the row say which marker is its own.
 *
 * The entries are ordinary focus targets with stable ids
 * (`context-action-1` … `-4`), so every input source reaches them the same
 * way: arrows + Enter, a click, the number keys, or an SSVEP at the
 * marker's flicker frequency. What each slot does is decided by the context
 * engine, never here; the flicker itself is the stimulus controller's.
 */
export function ContextActionBar() {
  const { context, slots, confirming, runningActionId, moduleId } = useContextState();
  const scope = useFocusStore((s) => s.scope);
  const flickerOn = useSettings((s) => s.stimulus.enabled);
  const visible = context !== null;

  // Modules leave room for the slots so they never cover their content.
  useEffect(() => {
    for (const [name, size] of Object.entries(RESERVED)) {
      document.documentElement.style.setProperty(name, visible && moduleId ? size : "0rem");
    }
  }, [visible, moduleId]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="context-surface"
          data-confirming={confirming || undefined}
          data-flicker={flickerOn || undefined}
        >
          <FocusScope name={scope}>
            {/* What to look at: one marker per action, in its colour, no text. */}
            {slots.map((slot) => (
              <div
                key={slot.id}
                className="context-marker"
                data-compass={compassOf(slot.position)}
                data-empty={!slot.action || slot.action.disabled || undefined}
                style={{ "--slot-color": SLOT_COLORS[slot.position - 1] } as CSSProperties}
              >
                <Focusable
                  id={stimulusId(slot.position)}
                  disabled={!slot.action || slot.action.disabled}
                  actions={[CONTROL_ACTION]}
                  onSelect={() => void contextEngine.executeSlot(slot.position)}
                  className="context-marker-pad"
                />
              </div>
            ))}

            {/* What to read: the same actions, named, in a row. */}
            <div
              className="context-bar absolute left-1/2 flex -translate-x-1/2 flex-col items-center gap-2"
              style={{ bottom: "calc(4.3rem + var(--dev-dock, 0rem))" }}
            >
              <div className="flex h-[1.4rem] items-center gap-3 text-[0.92rem]">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={context.id}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                    className="flex items-center gap-3"
                  >
                    {context.label && <span className="font-semibold text-text">{context.label}</span>}
                    {context.detail && <span className="max-w-[46rem] truncate text-muted">{context.detail}</span>}
                  </motion.span>
                </AnimatePresence>
              </div>

              <div className="flex gap-[0.8rem]">
                {slots.map((slot) => {
                  const action = slot.action;
                  const Icon = action?.icon ? ICONS[action.icon] : undefined;
                  const SlotArrow = SLOT_ARROW_ICONS[slot.position - 1];
                  const running = action !== null && action.id === runningActionId;
                  return (
                    <Focusable
                      key={slot.id}
                      id={slot.id}
                      disabled={!action || action.disabled}
                      actions={["context-action"]}
                      onSelect={() => void contextEngine.executeSlot(slot.position)}
                      className="fx-ring context-slot"
                      style={{ "--slot-color": SLOT_COLORS[slot.position - 1] } as CSSProperties}
                    >
                      <span data-empty={!action || undefined} data-danger={action?.danger || undefined} className="contents">
                        <span className="context-slot-key" title={`Key ${slot.position}`}>
                          <SlotArrow />
                        </span>
                        {action && (
                          <span key={`${context.id}:${action.id}`} className="context-slot-label">
                            {running ? <Loader2 className="animate-spin" /> : Icon ? <Icon /> : null}
                            <span className="truncate">{action.label}</span>
                          </span>
                        )}
                      </span>
                    </Focusable>
                  );
                })}
              </div>
            </div>
          </FocusScope>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
