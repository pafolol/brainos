import { AnimatePresence, motion } from "framer-motion";
import { FocusScope } from "../../core/focus/Focusable";
import { useFocusStore } from "../../core/focus/focusStore";
import { HOME_SCOPE } from "../../core/focus/types";
import { useModules } from "../../core/modules/registry";
import { openModule } from "../../core/shell/shell";
import { useContextProvider } from "../../hooks/useContextActions";
import { suggestedActions, useSuggestions } from "../../hooks/useSuggestions";
import { notify } from "../../stores/notificationStore";
import { remember, useRecent } from "../../stores/recentStore";
import { useSettings } from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { ModuleTile } from "./ModuleTile";
import { homeSituation } from "./situation";

const MAX_COLUMNS = 5;

/** Two rows when they fit, like a console shelf; more rows scroll. */
function columnsFor(count: number): number {
  if (count <= 4) return Math.max(count, 1);
  return Math.min(MAX_COLUMNS, Math.ceil(count / 2));
}

// Which apps get opened is what Home's suggestions build on.
useShell.subscribe((state, previous) => {
  if (state.activeModuleId && state.activeModuleId !== previous.activeModuleId) {
    remember("apps", state.activeModuleId);
    if (!useSettings.getState().introduced) useSettings.getState().set({ introduced: true });
  }
});

/**
 * How everything here is operated, said once: it stays until the first thing
 * is opened or chosen, and comes back with Settings, Reset. It sits just
 * above the row it describes.
 */
function Introduction() {
  const seconds = useSettings((s) => Math.round(s.view.selectStartMs / 1000));
  const Step = ({ children }: { children: string }) => <span className="font-semibold text-text">{children}</span>;
  return (
    <motion.p
      role="note"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ delay: 0.7, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-none absolute left-1/2 w-[72rem] -translate-x-1/2 text-balance text-center text-[1.05rem] leading-[1.6] text-muted"
      style={{ bottom: "calc(12.5rem + var(--dev-dock, 0rem))" }}
    >
      <Step>Pick something.</Step> Move to it, or stare at Start selection for {seconds} seconds and then rest your eyes
      on it. <Step>Read</Step> what you can do with it in the row below. <Step>Choose</Step> with the keys 1 to 4, or by
      looking at the bar of the same colour at that edge of the screen. The right edge is always the way back.
    </motion.p>
  );
}

/**
 * The launcher. It knows nothing about individual apps: tiles, order and
 * colours all come from the module registry.
 */
export function HomeScreen() {
  const registered = useModules();
  const pinned = useSettings((s) => s.pinned);
  // Pinned apps lead; the rest keep their registry order.
  const modules = [
    ...registered.filter((m) => pinned.includes(m.id)),
    ...registered.filter((m) => !pinned.includes(m.id)),
  ];
  const active = useShell((s) => s.activeModuleId !== null);
  const introduced = useSettings((s) => s.introduced);

  const recent = useRecent((s) => s.apps);
  const ideas = useSuggestions({
    text: homeSituation(modules, recent, new Date().getHours()),
    moves: [
      {
        id: "open_module",
        describe: "opens an app; arg is its id",
        accepts: (arg) => registered.some((m) => m.id === arg),
        run: (arg) => void openModule(arg),
      },
    ],
  });

  // What can be done with the app that is selected. The home screen knows
  // only that tiles are modules; nothing here is specific to any one app.
  useContextProvider(
    "home.module",
    ({ entityId }) => {
      const module = registered.find((m) => m.id === entityId);
      if (!module) return null;
      const isPinned = pinned.includes(module.id);
      return {
        id: "home.module.focused",
        label: module.name,
        detail: module.description,
        actions: [
          { id: "open", label: "Open", icon: "open", execute: () => void openModule(module.id) },
          ...suggestedActions(ideas),
          {
            id: "info",
            label: "Info",
            icon: "info",
            execute: () =>
              notify(
                module.name,
                [module.description, module.permissions?.length ? `Uses ${module.permissions.join(", ")}` : ""]
                  .filter(Boolean)
                  .join(". "),
              ),
          },
          {
            id: "pin",
            label: isPinned ? "Unpin" : "Pin",
            icon: "pin",
            execute: () =>
              useSettings
                .getState()
                .set({ pinned: isPinned ? pinned.filter((id) => id !== module.id) : [...pinned, module.id] }),
          },
        ],
      };
    },
    [registered, pinned, ideas],
  );
  const focusedId = useFocusStore((s) => (s.scope === HOME_SCOPE ? s.focusedId : null));
  const focused = modules.find((m) => m.id === focusedId);
  const columns = columnsFor(modules.length);
  const scrolls = modules.length > columns * 2;

  return (
    <FocusScope name={HOME_SCOPE}>
      <motion.main
        className="absolute inset-0 flex flex-col pt-[3.5rem]"
        style={{ paddingBottom: "var(--dev-dock, 0rem)", pointerEvents: active ? "none" : "auto" }}
        initial={false}
        animate={active ? { scale: 1.14, opacity: 0 } : { scale: 1, opacity: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        aria-hidden={active}
      >
        <div className={`flex min-h-0 flex-1 items-center justify-center ${scrolls ? "scroll-y py-[3rem]" : ""}`}>
          <div
            className="grid gap-[1.9rem]"
            style={{ gridTemplateColumns: `repeat(${columns}, max-content)` }}
          >
            {modules.map((module, index) => (
              <motion.div
                key={module.id}
                initial={{ opacity: 0, y: 28, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ delay: 0.12 + index * 0.045, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              >
                <ModuleTile module={module} priority={index === 0 ? 1 : 0} pinned={pinned.includes(module.id)} />
              </motion.div>
            ))}
          </div>
        </div>

        {/* Not over a grid tall enough to scroll: there is no room left for it. */}
        <AnimatePresence>{!introduced && !scrolls && <Introduction />}</AnimatePresence>

        <footer className="flex h-[8.5rem] flex-none items-start justify-between px-[4.5rem]">
          <div className="relative h-[5rem] flex-1">
            <AnimatePresence mode="popLayout" initial={false}>
              {focused && (
                <motion.div
                  key={focused.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.22, ease: "easeOut" }}
                  className="absolute left-0 top-0"
                >
                  <div className="font-display text-[2.1rem] font-light leading-none">{focused.name}</div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </footer>
      </motion.main>
    </FocusScope>
  );
}
