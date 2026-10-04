import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { system } from "../../core/system";
import { useShell } from "../../stores/shellStore";

/** Eyes need this long to find the dot before a reading means anything. */
const SETTLE_MS = 700;
/** How often the tracker is asked whether the eyes are resting on the dot. */
const ASK_EVERY_MS = 300;
/** Not looking at it by now: leave things as they are. */
const GIVE_UP_MS = 7000;
/** How long the confirmation stays up. */
const DONE_MS = 700;

const close = () => useShell.setState({ recentring: false });

/**
 * A one-dot touch-up of the calibration, with nothing to press.
 *
 * A dot appears in the middle of the screen. As soon as the tracker sees the
 * eyes resting on one spot, it takes that spot to be the dot and shifts the
 * calibration by the difference. If the eyes never settle, it goes away and
 * nothing changes. It does not take over the screen: whatever is underneath
 * stays usable.
 */
function Dot() {
  const [done, setDone] = useState(false);

  useEffect(() => {
    let over = false;
    const started = performance.now();
    const ask = async () => {
      if (over) return;
      if (performance.now() - started > GIVE_UP_MS) return close();
      if (await system.gazeRecentre(0.5, 0.5)) {
        if (over) return;
        setDone(true);
        setTimeout(close, DONE_MS);
        return;
      }
      timer = setTimeout(ask, ASK_EVERY_MS);
    };
    let timer = setTimeout(ask, SETTLE_MS);
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="pointer-events-none absolute inset-0 z-[65] bg-ink/70"
    >
      <div className="absolute left-1/2 top-1/2 size-0">
        <motion.div
          className="absolute -left-[2.5rem] -top-[2.5rem] size-[5rem] rounded-full border-2 border-gaze"
          animate={done ? { scale: 0.3, opacity: 1 } : { scale: [1, 0.75, 1], opacity: 0.6 }}
          transition={done ? { duration: 0.25 } : { duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
        />
        <div className="absolute -left-[0.6rem] -top-[0.6rem] size-[1.2rem] rounded-full bg-gaze shadow-[0_0_1.6rem_var(--sig-gaze)]" />
      </div>
      <p className="absolute inset-x-0 top-[calc(50%+4.5rem)] text-center text-[1.2rem] text-text">
        {done ? "Got it." : "Look at the dot for a moment."}
      </p>
    </motion.div>
  );
}

export function GazeRecentre() {
  const open = useShell((s) => s.recentring && !s.calibrating);
  return <AnimatePresence>{open && <Dot />}</AnimatePresence>;
}
