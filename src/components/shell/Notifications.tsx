import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef } from "react";
import { sound } from "../../core/sound/SoundManager";
import { useNotifications, type NotificationTone } from "../../stores/notificationStore";

const TONE_COLOR: Record<NotificationTone, string> = {
  info: "var(--focus)",
  success: "var(--sig-controller)",
  signal: "var(--sig-ssvep)",
  warning: "var(--sig-websocket)",
};

/**
 * Transient messages, stacked under the system bar. They keep to the corner:
 * the middle of that edge belongs to the top action marker.
 */
export function Notifications() {
  const items = useNotifications((s) => s.items);
  const newest = items[items.length - 1]?.id ?? 0;
  const announced = useRef(0);

  useEffect(() => {
    if (newest > announced.current) {
      announced.current = newest;
      sound.play("notification");
    }
  }, [newest]);

  return (
    <div className="pointer-events-none absolute right-[1.6rem] top-[4.2rem] z-50 flex w-[30rem] flex-col gap-2">
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <motion.div
            key={item.id}
            layout="position"
            initial={{ opacity: 0, y: -18, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="flex items-stretch gap-4 rounded-[1.2rem] border border-line-strong bg-ink-high/90 px-5 py-3 shadow-[0_1.2rem_3rem_-1rem_rgba(0,0,0,0.9)] backdrop-blur-xl"
          >
            <span
              className="min-h-[2.2rem] w-[0.3rem] flex-none rounded-full"
              style={{ background: TONE_COLOR[item.tone], boxShadow: `0 0 1rem ${TONE_COLOR[item.tone]}` }}
            />
            <span className="min-w-0">
              <span className="block text-[1.05rem] font-semibold leading-snug">{item.title}</span>
              {item.detail && <span className="line-clamp-4 text-[0.92rem] leading-snug text-muted">{item.detail}</span>}
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
