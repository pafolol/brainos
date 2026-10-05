import { ChevronDown, ChevronUp, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DwellControl } from "../ui/DwellControl";
import { useFocusStore } from "../../core/focus/focusStore";
import { MAX_ZOOM, MIN_ZOOM, useSettings } from "../../stores/settingsStore";

const ZOOM_STEP = 1.2;
const ZOOM_RATE = 1.6;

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
  const zoomTarget = useRef<HTMLElement | null>(null);
  const zoomFactor = useRef(1);
  const [edges, setEdges] = useState({ top: true, bottom: true });
  const [zoomEdges, setZoomEdges] = useState({ in: false, out: false });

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
    const content = target.current?.firstElementChild instanceof HTMLElement ? target.current.firstElementChild : target.current;
    if (content !== zoomTarget.current) {
      if (zoomTarget.current) zoomTarget.current.style.zoom = "";
      zoomTarget.current = content;
      zoomFactor.current = 1;
      setZoomEdges({ in: false, out: false });
    }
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

  const zoomBy = (ratio: number) => {
    if (!target.current) measure();
    const content = target.current?.firstElementChild instanceof HTMLElement ? target.current.firstElementChild : target.current;
    if (!content) return;
    if (content !== zoomTarget.current) {
      zoomTarget.current = content;
      zoomFactor.current = 1;
    }
    zoomFactor.current = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoomFactor.current * ratio));
    content.style.zoom = String(zoomFactor.current);
    const next = { in: zoomFactor.current >= MAX_ZOOM, out: zoomFactor.current <= MIN_ZOOM };
    setZoomEdges((current) => current.in === next.in && current.out === next.out ? current : next);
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
      <span className="dwell-rail-gap" />
      <DwellControl
        id={`${moduleId}.zoom.in`}
        label="Acercar"
        icon={<ZoomIn />}
        disabled={zoomEdges.in}
        dwellMs={dwellMs}
        toleranceMs={toleranceMs}
        onHold={(seconds) => zoomBy(Math.pow(ZOOM_RATE, seconds))}
        onStep={() => zoomBy(ZOOM_STEP)}
      />
      <DwellControl
        id={`${moduleId}.zoom.out`}
        label="Alejar"
        icon={<ZoomOut />}
        disabled={zoomEdges.out}
        dwellMs={dwellMs}
        toleranceMs={toleranceMs}
        onHold={(seconds) => zoomBy(Math.pow(1 / ZOOM_RATE, seconds))}
        onStep={() => zoomBy(1 / ZOOM_STEP)}
      />
    </div>
  );
}
