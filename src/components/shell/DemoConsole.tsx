import { AnimatePresence, motion } from "framer-motion";
import { useDemoControls } from "../../hooks/useDemoControls";
import { useShell } from "../../stores/shellStore";

/**
 * Floating operator panel (F2): the Demo module's controls, usable while any
 * other screen is showing. Its buttons are deliberately not focus targets —
 * this is the presenter's remote, not part of the interface being demoed.
 */
export function DemoConsole() {
  const open = useShell((s) => s.demoConsoleOpen);
  const groups = useDemoControls();

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          initial={{ x: "105%", opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: "105%", opacity: 0 }}
          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          className="scroll-y absolute right-[1rem] top-[4.2rem] z-50 w-[19rem] rounded-[1.4rem] border border-line-strong bg-ink-raised/88 p-4 shadow-[0_2rem_5rem_-1rem_rgba(0,0,0,0.9)] backdrop-blur-xl"
          style={{ bottom: "calc(1rem + var(--dev-dock, 0rem))" }}
        >
          <div className="mb-3 flex items-baseline justify-between">
            <span className="font-display text-[0.95rem] font-medium">Demo console</span>
            <span className="kbd">F2</span>
          </div>
          {groups.map((group) => (
            <section key={group.id} className="mb-4 last:mb-0">
              <div className="mb-2 flex items-baseline justify-between text-[0.82rem]">
                <span className="font-semibold text-muted">{group.title}</span>
                {group.note && <span className="text-faint">{group.note}</span>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {group.controls.map((control) => (
                  <button
                    key={control.id}
                    type="button"
                    onClick={control.run}
                    tabIndex={-1}
                    className={`cursor-pointer rounded-[0.7rem] border px-3 py-1.5 text-[0.85rem] font-medium transition-colors duration-150 hover:bg-panel-strong hover:text-text active:scale-95 ${
                      control.active
                        ? "border-focus/60 bg-focus/15 text-text"
                        : "border-line bg-panel text-muted"
                    }`}
                  >
                    {control.label}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
