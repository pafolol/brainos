import { ChevronDown, ChevronUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DwellControl } from "../ui/DwellControl";
import { useFocusStore } from "../../core/focus/focusStore";
import { useSettings } from "../../stores/settingsStore";

function isScrollable(element: HTMLElement): boolean {
  const overflow = getComputedStyle(element).overflowY;
  return (overflow === "auto" || overflow === "scroll" || overflow === "overlay") && element.scrollHeight > element.clientHeight + 1;
}

function findScrollable(root: HTMLElement, focusedId: string | null): HTMLElement | null {
  const elements = Array.from(root.querySelectorAll<HTMLElement>("*"));
  const focused = focusedId ? elements.find((element) => element.getAttribute("data-focus-id") === focusedId) : null;
  for (let parent = focused?.parentElement ?? null; parent && parent !== root; parent = parent.parentElement) {
    if (isScrollable(parent)) return parent;
  }

  return elements
    .filter(isScrollable)
    .sort((left, right) => right.scrollHeight - right.clientHeight - (left.scrollHeight - left.clientHeight))[0] ?? null;
}

/** Shared gaze/mouse scrolling controls for modules with a scrollable view. */
export function ModuleScrollRail({ moduleId }: { moduleId: string }) {
  const focusedId = useFocusStore((state) => state.focusedId);
  const { scrollSpeed, scrollStep, dwellMs, toleranceMs } = useSettings((state) => state.view);
  const target = useRef<HTMLElement | null>(null);
  const [edges, setEdges] = useState({ top: true, bottom: true });

  const updateEdges = useCallback((element: HTMLElement | null) => {
    const next = {
      top: !element || element.scrollTop <= 1,
      bottom: !element || element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
    };
    setEdges((current) => current.top === next.top && current.bottom === next.bottom ? current : next);
  }, []);

  const measure = useCallback(() => {
    const root = document.querySelector<HTMLElement>(`[data-module-surface="${moduleId}"]`);
    target.current = root ? findScrollable(root, focusedId) : null;
    updateEdges(target.current);
  }, [focusedId, moduleId, updateEdges]);

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    const root = document.querySelector<HTMLElement>(`[data-module-surface="${moduleId}"]`);
    const mutation = root ? new MutationObserver(measure) : null;
    mutation?.observe(root!, { subtree: true, childList: true, attributes: true });
    const onScroll = (event: Event) => {
      if (event.target === target.current) updateEdges(target.current);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", measure);
      document.removeEventListener("scroll", onScroll, true);
      mutation?.disconnect();
    };
  }, [measure, moduleId]);

  const scroll = (pixels: number) => {
    if (!target.current) measure();
    if (target.current) target.current.scrollTop += pixels;
    updateEdges(target.current);
  };

  return (
    <div className="dwell-rail" aria-label="Controles de desplazamiento">
      <DwellControl
        id={`${moduleId}.scroll.up`}
        label="Desplazar hacia arriba"
        icon={<ChevronUp />}
        disabled={edges.top}
        dwellMs={dwellMs}
        toleranceMs={toleranceMs}
        onHold={(seconds) => scroll(-scrollSpeed * seconds)}
        onStep={() => scroll(-scrollStep)}
      />
      <DwellControl
        id={`${moduleId}.scroll.down`}
        label="Desplazar hacia abajo"
        icon={<ChevronDown />}
        disabled={edges.bottom}
        dwellMs={dwellMs}
        toleranceMs={toleranceMs}
        onHold={(seconds) => scroll(scrollSpeed * seconds)}
        onStep={() => scroll(scrollStep)}
      />
    </div>
  );
}
