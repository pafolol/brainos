import { create } from "zustand";
import type { TaskMode } from "../../core/agent/types";

export type CodeTab = "preview" | "changes" | "tests";

/** Something on the previewed page the user can point at. */
export interface PreviewElement {
  /** Focus-target id, e.g. `code.preview.el.3`. */
  id: string;
  tag: string;
  /** Visible text, shortened. */
  text: string;
  /** CSS path from <body>, for the agent. */
  selector: string;
  /** Position inside the preview pane, in pane pixels. */
  rect: { left: number; top: number; width: number; height: number };
}

export const PREVIEW_PREFIX = "code.preview.el.";
export const CHANGE_PREFIX = "code.change.";
export const PROMPT_ID = "code.prompt";

/** View state of the Code module. Agent state lives in the agent store. */
interface CodeUi {
  /** The task being written. Fed by TEXT commands, whatever their source. */
  draft: string;
  /** Mode the next typed task is sent in. */
  mode: TaskMode;
  tab: CodeTab;
  /** Show the agent's reasoning and command output in the timeline. */
  details: boolean;
  modelPicker: boolean;
  /** Path of the diff shown in the Changes tab. */
  selectedChange: string | null;
  elements: PreviewElement[];
}

export const useCodeUi = create<CodeUi>(() => ({
  draft: "",
  mode: "build",
  tab: "preview",
  details: false,
  modelPicker: false,
  selectedChange: null,
  elements: [],
}));

/** How the agent is told which element is meant. */
export function describeElement(element: PreviewElement): string {
  const text = element.text ? ` with the text "${element.text}"` : "";
  return `the <${element.tag}> element${text} (CSS path: ${element.selector})`;
}

/** How the user is told. */
export function labelElement(element: PreviewElement): string {
  const names: Record<string, string> = {
    h1: "Heading",
    h2: "Subheading",
    h3: "Subheading",
    p: "Paragraph",
    a: "Link",
    button: "Button",
    img: "Image",
    nav: "Navigation",
    footer: "Footer",
    li: "List item",
    span: "Text",
  };
  const name = names[element.tag] ?? `<${element.tag}>`;
  return element.text ? `${name} “${element.text}”` : name;
}
