import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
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
import { useEffect } from "react";
import { FocusScope, Focusable } from "../../core/focus/Focusable";
import { useFocusStore } from "../../core/focus/focusStore";
import { contextEngine } from "../../core/runtime";
import { useContextState } from "../../hooks/useContextActions";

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

/**
 * The contextual action surface: up to four actions for whatever is
 * currently selected, in fixed slots.
 *
 * The slots are ordinary focus targets with stable ids
 * (`context-action-1` … `-4`), so every input source reaches them the same
 * way: arrows + Enter, a click, the number keys, or a P300 on the slot. What
 * each slot does is decided by the context engine, never here.
 */
export function ContextActionBar() {
  const { context, slots, confirming, runningActionId, moduleId } = useContextState();
  const scope = useFocusStore((s) => s.scope);
  const visible = context !== null;

  // Modules leave room for the bar so it never covers their content.
  useEffect(() => {
    document.documentElement.style.setProperty("--action-dock", visible && moduleId ? "6.4rem" : "0rem");
  }, [visible, moduleId]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 18 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="context-bar absolute left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-2"
          style={{ bottom: "calc(1.3rem + var(--dev-dock, 0rem))" }}
          data-confirming={confirming || undefined}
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

          <FocusScope name={scope}>
            <div className="flex gap-[0.8rem]">
              {slots.map((slot) => {
                const action = slot.action;
                const Icon = action?.icon ? ICONS[action.icon] : undefined;
                const running = action !== null && action.id === runningActionId;
                return (
                  <Focusable
                    key={slot.id}
                    id={slot.id}
                    disabled={!action || action.disabled}
                    actions={["context-action"]}
                    onSelect={() => void contextEngine.executeSlot(slot.position)}
                    className="fx-ring context-slot"
                  >
                    <span data-empty={!action || undefined} data-danger={action?.danger || undefined} className="contents">
                      <span className="context-slot-key">{slot.position}</span>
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
          </FocusScope>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
