import { ChevronDown, ChevronUp, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DwellControl } from "../../components/ui/DwellControl";
import { Focusable } from "../../core/focus/Focusable";
import { contextEngine } from "../../core/runtime";
import { useContextState } from "../../hooks/useContextActions";
import { useAgentStore } from "../../stores/agentStore";
import { MAX_ZOOM, MIN_ZOOM, useSettings } from "../../stores/settingsStore";
import { PREVIEW_PREFIX, useCodeUi, type PreviewElement } from "./codeUi";

/** The page is laid out at this width (at 100% zoom) and scaled to fit the pane. */
const VIRTUAL_WIDTH = 1180;
const MAX_ELEMENTS = 18;
/** What counts as something a user would point at. */
const SELECTABLE = "h1,h2,h3,h4,p,a,button,img,li,nav,footer,figure,blockquote,input,label";

/** Zoom change per second while a zoom control is held (as a ratio). */
const ZOOM_RATE = 1.6;
const ZOOM_STEP = 1.2;
/** The element targets are re-measured once the page has been still for this long. */
const SETTLE_MS = 140;

/** A CSS path from <body>, specific enough for an agent to find the element. */
function cssPath(element: Element): string {
  const steps: string[] = [];
  for (let node: Element | null = element; node && node.tagName !== "BODY"; node = node.parentElement) {
    const tag = node.tagName.toLowerCase();
    const cls = node.classList.length ? `.${node.classList[0]}` : "";
    const siblings = node.parentElement
      ? [...node.parentElement.children].filter((child) => child.tagName === node!.tagName)
      : [];
    const nth = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(node) + 1})` : "";
    steps.unshift(`${tag}${cls}${nth}`);
  }
  return ["body", ...steps].join(" > ");
}

/**
 * The project's page, with its elements exposed to BrainOS.
 *
 * The page is rendered in a sandboxed, script-less frame that never takes
 * input. BrainOS reads its DOM, and lays a focus target over each element a
 * person would point at. From then on an element behaves like any other
 * target: arrows reach it, gaze lands on it, and it
 * becomes the entity that contextual actions apply to.
 *
 * Scrolling and zooming are done by BrainOS as well, through dwell controls
 * on the right edge: rest your eyes (or the pointer) on one and the page
 * moves until you look away.
 */
export function PreviewPane({ interactive = true }: { interactive?: boolean }) {
  const html = useAgentStore((s) => s.previewHtml);
  const version = useAgentStore((s) => s.previewVersion);
  const elements = useCodeUi((s) => s.elements);
  // Scroll speed, step and dwell time are the user's to tune (Settings → Eye tracking).
  const { scrollSpeed, scrollStep, dwellMs, toleranceMs } = useSettings((s) => s.view);
  const { entityId } = useContextState();
  const pane = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // Zoom lives in a ref and is written straight to the frame's style, so
  // holding a zoom control costs no React work per frame.
  // A page opens zoomed out as far as it goes, unless the user chose otherwise.
  const defaultZoom = useSettings((s) => s.view.defaultZoom);
  const zoomRef = useRef(defaultZoom);
  const [edges, setEdges] = useState({ top: true, bottom: true, zoomedIn: false, zoomedOut: false });
  const pendingMeasure = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** Sizes the frame for the current zoom: laid out narrower, scaled up to fit the pane. */
  const applyLayout = useCallback(() => {
    const host = pane.current;
    const element = frame.current;
    if (!host || !element) return 1;
    const factor = (host.clientWidth * zoomRef.current) / VIRTUAL_WIDTH;
    element.style.width = `${VIRTUAL_WIDTH / zoomRef.current}px`;
    element.style.height = `${100 / factor}%`;
    element.style.transform = `scale(${factor})`;
    return factor;
  }, []);

  const measure = useCallback(() => {
    const host = pane.current;
    const view = frame.current?.contentWindow;
    const doc = frame.current?.contentDocument;
    if (!host || !view || !doc?.body) return;
    // BrainOS scrolls the page itself; the frame's own scrollbar would only
    // be a second, unreachable control.
    if (!doc.getElementById("brainos-preview")) {
      const style = doc.createElement("style");
      style.id = "brainos-preview";
      // Pages often ask for animated scrolling. BrainOS scrolls a little on
      // every frame, and an animation restarted every frame crawls and
      // stutters, so the page's own setting is overridden here.
      style.textContent =
        "html{scrollbar-width:none;scroll-behavior:auto!important}::-webkit-scrollbar{display:none}";
      doc.head.appendChild(style);
    }
    const factor = applyLayout();
    const viewportHeight = host.clientHeight / factor;
    const viewportWidth = host.clientWidth / factor;

    const scrolled = view.scrollY;
    const tallest = doc.documentElement.scrollHeight;
    const next = {
      top: scrolled <= 1,
      bottom: scrolled + viewportHeight >= tallest - 1,
      zoomedIn: zoomRef.current >= MAX_ZOOM,
      zoomedOut: zoomRef.current <= MIN_ZOOM,
    };
    setEdges((current) =>
      (Object.keys(next) as (keyof typeof next)[]).every((key) => current[key] === next[key]) ? current : next,
    );

    const found: PreviewElement[] = [];
    const candidates = [...doc.body.querySelectorAll(SELECTABLE)];
    for (const [index, node] of candidates.entries()) {
      if (found.length >= MAX_ELEMENTS) break;
      // Leaves only: a container that holds other selectable things would
      // sit on top of them and swallow every glance.
      if (node.querySelector(SELECTABLE)) continue;
      const rect = node.getBoundingClientRect();
      const visible = rect.width >= 8 && rect.height >= 8 && rect.bottom > 0 && rect.top < viewportHeight && rect.left < viewportWidth;
      if (!visible) continue;
      const top = Math.max(rect.top, 0);
      found.push({
        // Numbered by position in the document, so an element keeps its id as the page scrolls.
        id: `${PREVIEW_PREFIX}${index}`,
        tag: node.tagName.toLowerCase(),
        text: (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48),
        selector: cssPath(node),
        rect: {
          left: rect.left * factor,
          top: top * factor,
          width: Math.min(rect.width, viewportWidth - rect.left) * factor,
          height: (Math.min(rect.bottom, viewportHeight) - top) * factor,
        },
      });
    }
    useCodeUi.setState({ elements: found });
    host.removeAttribute("data-moving");
  }, [applyLayout]);

  /**
   * Called on every frame of a scroll or zoom. While the page is moving
   * nothing is measured and nothing re-renders: the element targets are
   * simply hidden, and put back in their new places once it stops. Measuring
   * mid-motion is what makes scrolling stutter.
   */
  const measureSoon = useCallback(() => {
    pane.current?.setAttribute("data-moving", "");
    clearTimeout(pendingMeasure.current);
    pendingMeasure.current = setTimeout(measure, SETTLE_MS);
  }, [measure]);

  const scrollBy = useCallback(
    (pixels: number) => {
      frame.current?.contentWindow?.scrollBy({ top: pixels, behavior: "instant" });
      measureSoon();
    },
    [measureSoon],
  );

  const zoomBy = useCallback(
    (ratio: number) => {
      zoomRef.current = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomRef.current * ratio));
      applyLayout();
      measureSoon();
    },
    [applyLayout, measureSoon],
  );

  // Changing the setting takes the page to it straight away.
  useEffect(() => {
    if (zoomRef.current === defaultZoom) return;
    zoomRef.current = defaultZoom;
    applyLayout();
    measureSoon();
  }, [defaultZoom, applyLayout, measureSoon]);

  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      clearTimeout(pendingMeasure.current);
      useCodeUi.setState({ elements: [] });
    };
  }, [measure]);

  if (html === null) {
    return (
      <div className="grid h-full place-items-center px-8 text-center">
        <div>
          <div className="font-display text-[2rem] font-semibold leading-tight">Nothing to show yet</div>
          <p className="mt-4 text-[1.15rem] text-muted">Ask for a page and it will appear here.</p>
        </div>
      </div>
    );
  }

  return (
    <div ref={pane} className="relative h-full overflow-hidden rounded-xl bg-white">
      <iframe
        ref={frame}
        // Remount on every re-read so the measured elements match the page.
        key={version}
        title="Project preview"
        srcDoc={html}
        sandbox="allow-same-origin"
        onLoad={measure}
        // Width, height and scale are set by `applyLayout`, not by React.
        className="pointer-events-none absolute left-0 top-0 h-full w-full origin-top-left border-0"
      />

      {/* While a sheet is open the page is only a backdrop: nothing on it can be reached. */}
      {interactive &&
        elements.map((element) => (
          <Focusable
            key={element.id}
            id={element.id}
            actions={["select-entity"]}
            active={entityId === element.id}
            // Selecting an element picks it at once, without waiting for the dwell.
            onSelect={() => contextEngine.setEntity(element.id)}
            className="preview-hit"
            style={{
              position: "absolute",
              left: element.rect.left,
              top: element.rect.top,
              width: element.rect.width,
              height: element.rect.height,
            }}
          />
        ))}

      {interactive && (
        <div className="dwell-rail">
          <DwellControl
            id="code.view.up"
            label="Scroll up"
            icon={<ChevronUp />}
            disabled={edges.top}
            dwellMs={dwellMs}
            toleranceMs={toleranceMs}
            onHold={(seconds) => scrollBy(-scrollSpeed * seconds)}
            onStep={() => scrollBy(-scrollStep)}
          />
          <DwellControl
            id="code.view.down"
            label="Scroll down"
            icon={<ChevronDown />}
            disabled={edges.bottom}
            dwellMs={dwellMs}
            toleranceMs={toleranceMs}
            onHold={(seconds) => scrollBy(scrollSpeed * seconds)}
            onStep={() => scrollBy(scrollStep)}
          />
          <span className="dwell-rail-gap" />
          <DwellControl
            id="code.view.zoom-in"
            label="Zoom in"
            icon={<ZoomIn />}
            disabled={edges.zoomedIn}
            dwellMs={dwellMs}
            toleranceMs={toleranceMs}
            onHold={(seconds) => zoomBy(Math.pow(ZOOM_RATE, seconds))}
            onStep={() => zoomBy(ZOOM_STEP)}
          />
          <DwellControl
            id="code.view.zoom-out"
            label="Zoom out"
            icon={<ZoomOut />}
            disabled={edges.zoomedOut}
            dwellMs={dwellMs}
            toleranceMs={toleranceMs}
            onHold={(seconds) => zoomBy(Math.pow(1 / ZOOM_RATE, seconds))}
            onStep={() => zoomBy(1 / ZOOM_STEP)}
          />
        </div>
      )}
    </div>
  );
}
