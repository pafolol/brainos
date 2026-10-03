import { useEffect, useRef } from "react";
import { focusManager } from "../../core/focus/FocusManager";
import { useFocusStore } from "../../core/focus/focusStore";
import { HOME_SCOPE } from "../../core/focus/types";
import { moduleRegistry } from "../../core/modules/registry";

/**
 * The room the tiles sit in: a dot lattice and one pool of light that drifts
 * to whichever tile has focus and takes on its colour.
 */
export function Backdrop() {
  const field = useRef<HTMLDivElement>(null);
  const focusedId = useFocusStore((s) => (s.scope === HOME_SCOPE ? s.focusedId : null));

  useEffect(() => {
    const place = () => {
      const element = field.current;
      if (!element) return;
      const rect = focusedId ? focusManager.getRect(focusedId) : null;
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
      const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
      element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      const accent = focusedId ? moduleRegistry.get(focusedId)?.accent : undefined;
      if (accent) element.style.setProperty("--ambient", accent);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [focusedId]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(120% 80% at 50% 110%, color-mix(in srgb, var(--focus) 10%, transparent), transparent 60%)",
        }}
      />
      <div ref={field} className="ambient-field" />
      <div className="dot-grid absolute inset-0" />
    </div>
  );
}
