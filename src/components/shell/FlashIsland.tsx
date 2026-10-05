import { AnimatePresence, motion } from "framer-motion";
import { Zap } from "lucide-react";
import { useSelection } from "../../stores/selectionStore";
import { useSettings } from "../../stores/settingsStore";

/**
 * Says the action markers are about to flicker, for as long as the wait
 * after a selection lasts, so the flashing never starts unannounced. It
 * takes the island's place at the top of the screen and goes when the
 * flicker begins.
 */
export function FlashIsland() {
  const soon = useSelection((s) => s.flashSoon);
  const waitMs = useSettings((s) => s.bci.flashWaitMs);

  return (
    <AnimatePresence>
      {soon && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: -8, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.96 }}
          transition={{ type: "spring", stiffness: 380, damping: 32 }}
          className="island pointer-events-none absolute inset-x-0 top-[8.4rem] z-50 flex justify-center"
        >
          <div className="island-body" data-kind="working" style={{ borderRadius: "1.7rem" }}>
            <div className="flex items-center gap-[0.8rem]">
              <span className="island-icon">
                <Zap />
              </span>
              <span className="whitespace-nowrap text-[1.08rem] font-semibold">Flashing starting</span>
            </div>
            <p className="mt-[0.45rem] max-w-[34rem] text-[1rem] leading-snug text-white/70">
              Look at the bar the colour of the option you want.
            </p>
            {/* Fills over the wait: full is when the flashing begins. */}
            <div className="island-progress">
              <motion.div
                className="island-progress-fill"
                initial={{ width: "0%" }}
                animate={{ width: "100%" }}
                transition={{ duration: waitMs / 1000, ease: "linear" }}
              />
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
