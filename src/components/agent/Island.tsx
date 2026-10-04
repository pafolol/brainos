import { AnimatePresence, motion } from "framer-motion";
import { Check, CircleAlert, Hand, Loader2, MousePointerClick, Power } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Focusable } from "../../core/focus/Focusable";
import { CONTROL_ACTION } from "../../core/focus/types";
import type { IslandKind, IslandView } from "./islandModel";

/** How long a finished task stays announced before the island settles. */
const DONE_VISIBLE_MS = 9000;

const ICON: Record<IslandKind, ReactNode> = {
  offline: <Power />,
  idle: <MousePointerClick />,
  working: <Loader2 className="animate-spin" />,
  waiting: <Hand />,
  done: <Check />,
  error: <CircleAlert />,
};

/**
 * The status island: one small, calm place that says what is happening in
 * plain words. It grows while the assistant works (with a progress bar),
 * announces the result, then shrinks back. Selecting it shows the steps of
 * the current task.
 */
interface IslandProps {
  /** Focus-target id, unique per module (e.g. `code.island`). */
  id: string;
  view: IslandView;
  /** What to show once a finished task is no longer news. */
  idle: IslandView;
  /** Whether the steps of the current task are listed. */
  open: boolean;
  onToggle: (open: boolean) => void;
}

export function Island({ id, view, idle, open, onToggle }: IslandProps) {
  const [doneVisible, setDoneVisible] = useState(false);

  // A result is news for a few seconds, then the island returns to rest.
  useEffect(() => {
    if (view.kind !== "done") {
      setDoneVisible(false);
      return;
    }
    setDoneVisible(true);
    const timer = setTimeout(() => setDoneVisible(false), DONE_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [view.kind, view.detail]);

  const shown = view.kind === "done" && !doneVisible && !open ? idle : view;
  const roomy = shown.kind !== "idle" || open;
  const steps = view.steps;

  const hasSteps = steps.length > 0;
  useEffect(() => {
    if (!hasSteps && open) onToggle(false);
  }, [hasSteps, open, onToggle]);

  return (
    <div className="pointer-events-none absolute inset-x-0 top-[1.1rem] z-10 flex justify-center">
      <Focusable
        id={id}
        actions={[CONTROL_ACTION, "toggle-details"]}
        // The screen's resting place for focus. It is never a text field (so
        // number keys keep choosing actions) and, being a control, never
        // becomes the entity: focus settling here leaves the selection alone.
        priority={2}
        onSelect={() => hasSteps && onToggle(!open)}
        className="island pointer-events-auto"
      >
        <motion.div
          layout
          transition={{ type: "spring", stiffness: 380, damping: 32 }}
          className="island-body"
          data-kind={shown.kind}
          style={{ borderRadius: roomy ? "1.7rem" : "999px" }}
        >
          <motion.div layout="position" className="flex items-center gap-[0.8rem]">
            <span className="island-icon">{ICON[shown.kind]}</span>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={`${shown.kind}:${shown.title}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="whitespace-nowrap text-[1.08rem] font-semibold"
              >
                {shown.title}
              </motion.span>
            </AnimatePresence>
            {!roomy && shown.detail && (
              <motion.span layout="position" className="whitespace-nowrap text-[0.98rem] text-white/55">
                {shown.detail}
              </motion.span>
            )}
          </motion.div>

          {roomy && shown.detail && (
            <motion.p
              layout="position"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="mt-[0.45rem] max-w-[34rem] text-[1rem] leading-snug text-white/70"
            >
              {shown.detail}
            </motion.p>
          )}

          {shown.kind === "working" && shown.progress !== undefined && (
            <motion.div layout="position" className="island-progress">
              <motion.div
                className="island-progress-fill"
                initial={false}
                animate={{ width: `${Math.round(shown.progress * 100)}%` }}
                transition={{ type: "spring", stiffness: 60, damping: 18 }}
              />
            </motion.div>
          )}

          {open && steps.length > 0 && (
            <motion.ol layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="island-steps">
              {steps.map((step, index) => {
                const current = view.kind === "working" && index === steps.length - 1;
                return (
                  <li key={`${index}:${step}`} data-current={current || undefined}>
                    <span className="island-step-mark">{current ? <Loader2 className="animate-spin" /> : <Check />}</span>
                    {step}
                  </li>
                );
              })}
            </motion.ol>
          )}
        </motion.div>
      </Focusable>
    </div>
  );
}
