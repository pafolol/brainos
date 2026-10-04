import { AnimatePresence, motion, type Variants } from "framer-motion";
import { Component, Suspense, type CSSProperties, type ReactNode } from "react";
import { FocusScope } from "../../core/focus/Focusable";
import { moduleScope, type Rect } from "../../core/focus/types";
import { moduleRegistry } from "../../core/modules/registry";
import type { BrainModule } from "../../core/modules/types";
import { useShell } from "../../stores/shellStore";

const EASE = [0.22, 1, 0.36, 1] as const;
const FULL = "inset(0px 0px 0px 0px round 0px)";

/** Clip rectangle matching the home tile the module grows out of. */
function tileClip(origin: Rect | null): string {
  if (!origin) return "inset(38% 40% 38% 40% round 32px)";
  const { innerWidth: w, innerHeight: h } = window;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const top = origin.top * h;
  const left = origin.left * w;
  const right = w - (origin.left + origin.width) * w;
  const bottom = h - (origin.top + origin.height) * h;
  return `inset(${top}px ${right}px ${bottom}px ${left}px round ${rem * 2.1}px)`;
}

// The tile "becomes" the app: the surface is revealed through a clip that
// starts as the tile's rectangle and opens to the full screen. Clip-path,
// opacity and transform only, so nothing is laid out during the transition.
const surface: Variants = {
  initial: (origin: Rect | null) => ({ clipPath: tileClip(origin) }),
  open: { clipPath: FULL, transition: { duration: 0.55, ease: EASE } },
  exit: (origin: Rect | null) => ({
    clipPath: tileClip(origin),
    opacity: [1, 1, 0],
    transition: { duration: 0.42, ease: EASE, opacity: { duration: 0.42, times: [0, 0.75, 1] } },
  }),
};

const cover: Variants = {
  initial: { opacity: 1 },
  open: { opacity: 0, transition: { duration: 0.38, delay: 0.16, ease: "easeOut" } },
  exit: { opacity: 1, transition: { duration: 0.22 } },
};

const content: Variants = {
  initial: { opacity: 0, scale: 0.965 },
  open: { opacity: 1, scale: 1, transition: { duration: 0.5, delay: 0.14, ease: EASE } },
  exit: { opacity: 0, scale: 0.975, transition: { duration: 0.18 } },
};

class ModuleBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`[module:${this.props.name}]`, error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid h-full place-items-center text-center">
        <div>
          <div className="font-display text-[1.8rem] font-light">{this.props.name} stopped working</div>
          <div className="mt-3 text-[1.1rem] text-muted">Go home, then open it again.</div>
        </div>
      </div>
    );
  }
}

function ModuleSurface({ module, origin }: { module: BrainModule; origin: Rect | null }) {
  const App = module.component;
  return (
    <motion.section
      custom={origin}
      variants={surface}
      initial="initial"
      animate="open"
      exit="exit"
      className="absolute inset-0 z-20 overflow-hidden"
      style={{ "--accent": module.accent ?? "var(--focus)", willChange: "clip-path" } as CSSProperties}
    >
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(70% 55% at 8% 0%, color-mix(in srgb, var(--accent) 15%, transparent), transparent 65%), var(--ink)",
        }}
      />
      <motion.div
        variants={content}
        className="absolute inset-0 transition-[padding] duration-200"
        style={{
          // Below the Start selection button (4rem down, 2.9rem tall), which
          // keeps its place on every screen and must never cover a control.
          // The top action marker shares that strip, so its room is not added on top.
          paddingTop: "max(7.7rem, calc(4.4rem + var(--action-top, 0rem)))",
          paddingInline: "calc(2rem + var(--action-side, 0rem))",
          paddingBottom: "calc(2rem + var(--dev-dock, 0rem) + var(--action-dock, 0rem))",
        }}
      >
        <FocusScope name={moduleScope(module.id)}>
          <ModuleBoundary name={module.name}>
            <Suspense fallback={null}>
              <App />
            </Suspense>
          </ModuleBoundary>
        </FocusScope>
      </motion.div>

      {/* The tile's face, carried along for the first moments of the zoom. */}
      <motion.div
        variants={cover}
        className="pointer-events-none absolute inset-0 grid place-items-center"
        style={{
          background:
            "radial-gradient(90% 80% at 15% 0%, color-mix(in srgb, var(--accent) 38%, transparent), transparent 62%), linear-gradient(160deg, #141724, #0b0d15 70%)",
        }}
      >
        <div className="flex flex-col items-center gap-5 text-[color-mix(in_srgb,var(--accent)_55%,white)] [&_svg]:size-[8rem] [&_svg]:drop-shadow-[0_0_2rem_currentColor]">
          {module.icon}
          <span className="font-display text-[1.6rem] font-light text-text">{module.name}</span>
        </div>
      </motion.div>
    </motion.section>
  );
}

/** Renders the active module and owns the home <-> app transition. */
export function ModuleHost() {
  const activeModuleId = useShell((s) => s.activeModuleId);
  const origin = useShell((s) => s.origin);
  const module = activeModuleId ? moduleRegistry.get(activeModuleId) : undefined;

  return (
    <AnimatePresence custom={origin}>
      {module && <ModuleSurface key={module.id} module={module} origin={origin} />}
    </AnimatePresence>
  );
}
