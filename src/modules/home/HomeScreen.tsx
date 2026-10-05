import { AnimatePresence, motion } from "framer-motion";
import { Ellipsis, Search } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { FocusButton, SectionTitle, TextTarget } from "../../components/ui/controls";
import { FocusScope } from "../../core/focus/Focusable";
import { focusManager } from "../../core/focus/FocusManager";
import { useFocusStore } from "../../core/focus/focusStore";
import { HOME_SCOPE } from "../../core/focus/types";
import { inputEngine } from "../../core/input/InputEngine";
import { useModules } from "../../core/modules/registry";
import type { BrainModule } from "../../core/modules/types";
import { openModule, pushBackHandler } from "../../core/shell/shell";
import { useContextProvider } from "../../hooks/useContextActions";
import { suggestedActions, useSuggestions } from "../../hooks/useSuggestions";
import { notify } from "../../stores/notificationStore";
import { useSettings } from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { arrange, columnsFor, moveTo } from "./arrange";
import { ModuleTile } from "./ModuleTile";
import { appResults, searchModules, type ResultGroup } from "./results";
import { homeSituation } from "./situation";

/** A tile is 24rem by 16.5rem and the gap between tiles 1.9rem; see `.tile`. */
const TILE_REM = { wide: 24, high: 16.5 };
const GAP_REM = 1.9;
/** The screen is 120rem by 67.5rem at any size; this much of it is the grid's. */
const ROOM_REM = { wide: 108, high: 46 };
/** Rows shown at once; more than this scroll. */
const MAX_ROWS = 3;

const span = (count: number, each: number) => count * each + (count - 1) * GAP_REM;

/** The one app that brings hidden ones back. */
const SETTINGS = "settings";

/** The most tiles on the shelf. The last is always `MORE`. */
const SHELF = 8;

/** The last tile of the shelf: not an app, but the way to the rest of them. */
const MORE: BrainModule = {
  id: "home-more",
  name: "All apps",
  description: "Shows every app",
  accent: "#9aa3b8",
  icon: <Ellipsis />,
  artwork: (
    <div className="tile-logo">
      <Ellipsis strokeWidth={2} />
    </div>
  ),
  component: () => null,
};

/** Apps opened in this sitting, newest first: what the user has been doing. */
const recent: string[] = [];
useShell.subscribe((state, previous) => {
  const id = state.activeModuleId;
  if (!id || id === previous.activeModuleId) return;
  recent.splice(0, recent.length, id, ...recent.filter((item) => item !== id).slice(0, 4));
  if (!useSettings.getState().introduced) useSettings.getState().set({ introduced: true });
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
      <Step>Pick something.</Step> Move to it, or stare at Select on the left edge for {seconds} seconds and then rest your eyes
      on it. <Step>Read</Step> what you can do with it in the row below. <Step>Choose</Step> with the keys 1 to 4, or by
      looking at the bar of the same colour at that edge of the screen.
    </motion.p>
  );
}

/**
 * The launcher. It knows nothing about individual apps: tiles, order and
 * colours all come from the module registry.
 */
export function HomeScreen() {
  const registered = useModules();
  const home = useSettings((s) => s.home);
  const modules = arrange(registered, home.order, home.hidden);
  /** The tile that has been picked up, until it is put down. */
  const [moving, setMoving] = useState<string | null>(null);
  const carried = modules.find((m) => m.id === moving);
  /** Every app is shown, not just the shelf. */
  const [all, setAll] = useState(false);
  /** What is typed into the search; while there is any, results take the shelf's place. */
  const [query, setQuery] = useState("");
  const words = query.trim();
  const [found, setFound] = useState<{ words: string; groups: ResultGroup[] }>({ words: "", groups: [] });
  const searching = words !== "" && !moving;

  // ponytail: asks every module on each keystroke, and Notes reads its files to answer.
  // Typing by eye is slow enough; debounce here if a physical keyboard makes it stutter.
  useEffect(() => {
    if (!words) {
      setFound({ words: "", groups: [] });
      return;
    }
    let current = true;
    void searchModules(registered, words).then((groups) => {
      // An answer to words that have since changed is dropped.
      if (current) setFound({ words, groups });
    });
    return () => {
      current = false;
    };
  }, [words, registered]);

  // Back empties the search before it does anything else.
  useEffect(() => {
    if (!words) return;
    return pushBackHandler(() => {
      // The keyboard sheet owns Back while it is open.
      if (focusManager.scope !== HOME_SCOPE) return false;
      setQuery("");
      return true;
    });
  }, [words]);

  /** Puts the carried tile where `target` is; the tiles between shift over. */
  const place = (target: string) => {
    if (!moving) return;
    const ids = modules.map((m) => m.id);
    // Hidden apps keep their place in the saved order, after the visible ones.
    useSettings.getState().patch("home", {
      order: [...moveTo(ids, moving, target), ...home.order.filter((id) => !ids.includes(id))],
    });
    setMoving(null);
  };

  // Back puts a carried tile down where it was.
  useEffect(() => {
    if (!moving) return;
    return pushBackHandler(() => {
      setMoving(null);
      return true;
    });
  }, [moving]);

  const active = useShell((s) => s.activeModuleId !== null);
  const introduced = useSettings((s) => s.introduced);

  // Back, or opening an app, returns to the shelf.
  useEffect(() => {
    if (!all) return;
    return pushBackHandler(() => {
      setAll(false);
      return true;
    });
  }, [all]);
  useEffect(() => {
    if (!active) return;
    setAll(false);
    setQuery("");
  }, [active]);

  // Focus goes to the first app that was not on the shelf, and back to the
  // tile that showed it.
  const firstExtra = modules[SHELF - 1]?.id;
  const wasAll = useRef(all);
  useEffect(() => {
    if (wasAll.current === all) return;
    wasAll.current = all;
    focusManager.focus(all && firstExtra ? firstExtra : MORE.id);
  }, [all, firstExtra]);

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
      // The shelf is not on screen while searching, so none of its apps is offered.
      if (searching) return null;
      const module = modules.find((m) => m.id === entityId);
      if (carried) {
        const target = module;
        return {
          id: "home.module.moving",
          label: `Moving ${carried.name}`,
          detail: "Choose the app whose place it should take",
          actions: [
            ...(target && target.id !== carried.id
              ? [{ id: "place", label: "Put it here", icon: "check", execute: () => place(target.id) }]
              : []),
            { id: "cancel", label: "Leave it", icon: "x", execute: () => setMoving(null) },
          ],
        };
      }
      if (!module) return null;
      return {
        id: "home.module.focused",
        label: module.name,
        detail: module.description,
        actions: [
          { id: "open", label: "Open", icon: "open", execute: () => void openModule(module.id) },
          ...suggestedActions(ideas),
          { id: "move", label: "Move", icon: "move", disabled: modules.length < 2, execute: () => setMoving(module.id) },
          {
            id: "hide",
            label: "Hide",
            icon: "x",
            // Settings is where hidden apps are brought back, so it stays.
            disabled: module.id === SETTINGS,
            execute: () => {
              useSettings.getState().patch("home", { hidden: [...home.hidden, module.id] });
              notify(`${module.name} is hidden`, "Bring it back in Settings, under Home screen", "info");
            },
          },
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
          { id: "back", label: "Back", icon: "back", execute: () => void inputEngine.dispatch({ type: "BACK" }, "system") },
        ],
      };
    },
    [registered, home, ideas, moving, searching],
  );
  // A carried tile can be put anywhere, so moving shows every app too.
  const focusedId = useFocusStore((s) => (s.scope === HOME_SCOPE ? s.focusedId : null));
  const tiles = all || moving ? modules : [...modules.slice(0, SHELF - 1), MORE];
  const focused = tiles.find((m) => m.id === focusedId);
  const columns = columnsFor(tiles.length, home.columns);
  const rows = Math.ceil(tiles.length / columns);
  const scrolls = rows > MAX_ROWS;
  // More tiles than fit at full size are drawn smaller, never cut off.
  const scale = Math.min(
    1,
    ROOM_REM.wide / span(columns, TILE_REM.wide),
    ROOM_REM.high / span(Math.min(rows, MAX_ROWS), TILE_REM.high),
  );

  const apps = searching ? appResults(registered, words, (id) => void openModule(id)) : [];
  const groups: ResultGroup[] = searching
    ? [...(apps.length ? [{ id: "apps", label: "Apps", results: apps }] : []), ...(found.words === words ? found.groups : [])]
    : [];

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
        {!moving && (
          <div className="mx-auto mt-[4.4rem] w-[52rem] flex-none">
            <TextTarget
              id="home.search"
              value={query}
              onChange={setQuery}
              placeholder="Search apps, notes and reminders"
              prefix={<Search className="size-5" />}
            />
          </div>
        )}

        {searching ? (
          <div className="scroll-y mx-auto flex min-h-0 w-[52rem] flex-1 flex-col gap-2 py-[1.4rem]">
            {groups.length === 0 && found.words === words && <p className="px-2 py-6 text-[1.2rem] text-muted">Nothing here matches “{words}”</p>}
            {groups.map((group) => (
              <Fragment key={group.id}>
                <SectionTitle>{group.label}</SectionTitle>
                {group.results.map((result) => (
                  <FocusButton
                    key={result.id}
                    id={`home.result.${group.id}.${result.id}`}
                    label={result.title}
                    trailing={result.detail}
                    onSelect={result.open}
                    block
                    className="!min-h-[4rem] !justify-start"
                  />
                ))}
              </Fragment>
            ))}
          </div>
        ) : (
          <div className={`flex min-h-0 flex-1 items-center justify-center ${scrolls ? "scroll-y py-[3rem]" : ""}`}>
            <div
              className="relative grid gap-[1.9rem]"
              style={{ gridTemplateColumns: `repeat(${columns}, max-content)`, zoom: scale }}
            >
              {tiles.map((module, index) => (
                <motion.div
                  key={module.id}
                  initial={{ opacity: 0, y: 28, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ delay: 0.12 + index * 0.045, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                >
                  <ModuleTile
                    module={module}
                    priority={index === 0 ? 1 : 0}
                    moving={module.id === moving}
                    onSelect={
                      moving
                        ? // Onto itself puts it back.
                          () => (module.id === moving ? setMoving(null) : place(module.id))
                        : module === MORE
                          ? () => setAll(true)
                          : undefined
                    }
                  />
                </motion.div>
              ))}
              {/* The focused app's name, hung from the shelf's left edge. */}
              <div className="absolute left-0 top-full mt-[1.8rem] h-[3rem]">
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
                      <div className="font-display text-[2.8rem] font-bold leading-none">{focused.name}</div>
                      {carried && (
                        <div className="mt-3 whitespace-nowrap text-[1.1rem] text-muted">
                          Moving {carried.name}. Choose the app whose place it should take.
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        )}

        {/* Not over results, a carried tile, or a grid tall enough to scroll: there is no room left for it. */}
        <AnimatePresence>{!introduced && !searching && !moving && !scrolls && <Introduction />}</AnimatePresence>

        {/* Room for the action row. */}
        <div className="h-[8.5rem] flex-none" />
      </motion.main>
    </FocusScope>
  );
}
