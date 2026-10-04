import { create } from "zustand";
import { targetSuggestionInstructions } from "../../core/agent/suggestions";
import type { TaskMode } from "../../core/agent/types";

/** Things shown over the page only when asked for. */
export type CodeSheet = "projects" | "model" | "changes" | "tests";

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
  sheet: CodeSheet | null;
  /** Whether the status island lists the steps of the current task. */
  details: boolean;
  /** Path of the diff shown in the Changes tab. */
  selectedChange: string | null;
  elements: PreviewElement[];
}

export const useCodeUi = create<CodeUi>(() => ({
  draft: "",
  mode: "build",
  sheet: null,
  details: false,
  selectedChange: null,
  elements: [],
}));

/** The kinds of page element the assistant writes suggestions for. */
export const ELEMENT_KINDS = ["heading", "text", "image", "button", "link", "section"] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

const KIND_BY_TAG: Record<string, ElementKind> = {
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  img: "image",
  figure: "image",
  button: "button",
  input: "button",
  a: "link",
  nav: "section",
  footer: "section",
};

export function elementKind(element: PreviewElement): ElementKind {
  // A link dressed as a button is a button to whoever is looking at it.
  const own = element.selector.split(">").pop() ?? "";
  if (element.tag === "a" && /btn|button|cta/i.test(own)) return "button";
  return KIND_BY_TAG[element.tag] ?? "text";
}

/** Offered until the assistant has said something about that kind on this page. */
export const DEFAULT_ELEMENT_SUGGESTIONS: Record<ElementKind, string[]> = {
  heading: ["Change text colour", "Make it bigger", "Rewrite it"],
  text: ["Make it shorter", "Change text colour", "Rewrite it"],
  image: ["Change image", "Find new image", "Make it bigger"],
  button: ["Change its colour", "Make it bigger", "Change the label"],
  link: ["Change its colour", "Rename it", "Make it a button"],
  section: ["Change background", "Restyle it", "Add an item"],
};

/** What Code asks the assistant to add to every reply. */
export const ELEMENT_SUGGESTION_INSTRUCTIONS = targetSuggestionInstructions(
  [...ELEMENT_KINDS],
  "image: Find new image | Round the corners | Make it bigger",
);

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
