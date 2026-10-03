import { useEffect, useRef, useState } from "react";
import { focusManager, type TargetSnapshot } from "../../core/focus/FocusManager";
import { useFocusStore } from "../../core/focus/focusStore";

/**
 * The screen as the focus system sees it: every registered target as a
 * rectangle, with focus, gaze and stimulus drawn on top.
 */
export function GazeMap() {
  const revision = useFocusStore((s) => s.revision);
  const focusedId = useFocusStore((s) => s.focusedId);
  const gazeTargetId = useFocusStore((s) => s.gazeTargetId);
  const stimulatedIds = useFocusStore((s) => s.stimulatedIds);
  const [targets, setTargets] = useState<TargetSnapshot[]>([]);
  const dot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Measure after layout has settled.
    const measure = () => setTargets(focusManager.snapshot());
    const frame = requestAnimationFrame(measure);
    const timer = setTimeout(measure, 700);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      window.removeEventListener("resize", measure);
    };
  }, [revision]);

  useEffect(() => {
    const apply = () => {
      const element = dot.current;
      if (!element) return;
      const point = useFocusStore.getState().gazePoint;
      element.style.opacity = point ? "1" : "0";
      if (point) {
        element.style.left = `${(point.x / window.innerWidth) * 100}%`;
        element.style.top = `${(point.y / window.innerHeight) * 100}%`;
      }
    };
    apply();
    return useFocusStore.subscribe((state, previous) => {
      if (state.gazePoint !== previous.gazePoint) apply();
    });
  }, []);

  return (
    <div
      className="relative max-h-full w-full overflow-hidden rounded-xl border border-line bg-black/30"
      style={{ aspectRatio: `${window.innerWidth} / ${window.innerHeight}` }}
    >
      {targets.map((target) => {
        const focused = target.id === focusedId;
        const gazed = target.id === gazeTargetId;
        const lit = stimulatedIds.includes(target.id);
        return (
          <div
            key={target.id}
            className="absolute rounded-[3px] border transition-colors duration-150"
            style={{
              left: `${target.rect.left * 100}%`,
              top: `${target.rect.top * 100}%`,
              width: `${target.rect.width * 100}%`,
              height: `${target.rect.height * 100}%`,
              borderColor: gazed ? "var(--sig-gaze)" : focused ? "var(--focus)" : "rgba(255,255,255,0.18)",
              background: lit
                ? "var(--stim)"
                : focused
                  ? "color-mix(in srgb, var(--focus) 45%, transparent)"
                  : "rgba(255,255,255,0.05)",
            }}
          />
        );
      })}
      <div
        ref={dot}
        className="pointer-events-none absolute size-[0.9rem] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-gaze opacity-0 shadow-[0_0_0.8rem_var(--sig-gaze)] transition-opacity duration-200"
      />
    </div>
  );
}
