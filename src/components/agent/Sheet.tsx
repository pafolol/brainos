import { motion } from "framer-motion";
import { useEffect, type ReactNode } from "react";
import { pushBackHandler } from "../../core/shell/shell";

interface SheetProps {
  title: string;
  /** Shown beside the title, e.g. a count. */
  aside?: string;
  onClose: () => void;
  /** `wide` for content that needs room, such as a diff. */
  size?: "narrow" | "wide";
  children: ReactNode;
}

/**
 * A card that rises over the main view for something the user asked to see:
 * a list to choose from, or details they would not want on screen all the
 * time. Back closes it.
 */
export function Sheet({ title, aside, onClose, size = "narrow", children }: SheetProps) {
  useEffect(
    () =>
      pushBackHandler(() => {
        onClose();
        return true;
      }),
    [onClose],
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="absolute inset-0 z-20 grid place-items-center rounded-xl bg-ink/70 backdrop-blur-md"
    >
      <motion.div
        initial={{ y: 24, scale: 0.97 }}
        animate={{ y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 380, damping: 32 }}
        // Solid, not glass: what is on the sheet has to be readable over any page.
        className={`flex max-h-[84%] min-h-[40%] flex-col rounded-[1.6rem] border border-line-strong p-5 shadow-[0_2rem_5rem_-1rem_rgba(0,0,0,0.9)] ${size === "wide" ? "w-[72rem]" : "w-[32rem]"} max-w-[94%]`}
        style={{ background: "var(--ink-raised)" }}
      >
        <div className="mb-4 flex flex-none items-baseline justify-between gap-4">
          <h2 className="font-display text-[1.35rem] font-light">{title}</h2>
          <span className="text-[0.92rem] text-faint">{aside ?? "Esc to close"}</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </motion.div>
    </motion.div>
  );
}
