import { useCallback, useEffect, useRef, useState } from "react";
import { Focusable } from "../../core/focus/Focusable";
import { contextEngine } from "../../core/runtime";
import { useContextState } from "../../hooks/useContextActions";
import { useAgentStore } from "../../stores/agentStore";
import { PREVIEW_PREFIX, useCodeUi, type PreviewElement } from "./codeUi";

/** The page is laid out at this width and scaled to fit the pane. */
const VIRTUAL_WIDTH = 1180;
const MAX_ELEMENTS = 18;
/** What counts as something a user would point at. */
const SELECTABLE = "h1,h2,h3,h4,p,a,button,img,li,nav,footer,figure,blockquote,input,label";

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
 * target: arrows reach it, gaze lands on it, a stimulus can flash it, and it
 * becomes the entity that contextual actions apply to.
 */
export function PreviewPane() {
  const html = useAgentStore((s) => s.previewHtml);
  const version = useAgentStore((s) => s.previewVersion);
  const elements = useCodeUi((s) => s.elements);
  const { entityId } = useContextState();
  const pane = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(1);

  const measure = useCallback(() => {
    const host = pane.current;
    const doc = frame.current?.contentDocument;
    if (!host || !doc?.body) return;
    const factor = host.clientWidth / VIRTUAL_WIDTH;
    const viewportHeight = host.clientHeight / factor;
    setScale(factor);

    const found: PreviewElement[] = [];
    for (const node of doc.body.querySelectorAll(SELECTABLE)) {
      if (found.length >= MAX_ELEMENTS) break;
      // Leaves only: a container that holds other selectable things would
      // sit on top of them and swallow every glance.
      if (node.querySelector(SELECTABLE)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8 || rect.bottom <= 0 || rect.top >= viewportHeight) continue;
      found.push({
        id: `${PREVIEW_PREFIX}${found.length}`,
        tag: node.tagName.toLowerCase(),
        text: (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48),
        selector: cssPath(node),
        rect: {
          left: rect.left * factor,
          top: rect.top * factor,
          width: rect.width * factor,
          height: Math.min(rect.height, viewportHeight - rect.top) * factor,
        },
      });
    }
    useCodeUi.setState({ elements: found });
  }, []);

  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      useCodeUi.setState({ elements: [] });
    };
  }, [measure]);

  if (html === null) {
    return (
      <div className="grid h-full place-items-center px-8 text-center text-[1.05rem] text-muted">
        This project has no index.html to preview.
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
        className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
        style={{ width: VIRTUAL_WIDTH, height: `${100 / scale}%`, transform: `scale(${scale})` }}
      />
      {elements.map((element) => (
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
    </div>
  );
}
