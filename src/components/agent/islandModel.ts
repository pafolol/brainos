import type { TimelineItem } from "../../core/agent/sessionState";

/**
 * What a status island says. Modules build one of these from their own
 * state; everything technical (tool names, code, provider errors) is
 * translated into plain words before it gets here.
 */
export type IslandKind = "offline" | "idle" | "working" | "waiting" | "done" | "error";

export interface IslandView {
  kind: IslandKind;
  title: string;
  detail?: string;
  /** 0-1 while working; how far along the task appears to be. */
  progress?: number;
  /** The current task as plain steps, oldest first, for the expanded view. */
  steps: string[];
}

/** A provider's error message, as something a person can act on. */
export function friendlyError(message: string | undefined): string {
  const text = (message ?? "").toLowerCase();
  if (/model|provider|subscription|not supported|free tier|quota|api key|unauthor/.test(text)) {
    return "The AI model isn't available right now. Choose Change model to try another.";
  }
  if (/reach|network|fetch|connect|timed? ?out/.test(text)) return "Couldn't reach the assistant. Check it is running, then retry.";
  if (/blender/.test(text)) return "Blender didn't respond. Make sure it is still open.";
  return "Something went wrong. Retry, or try saying it differently.";
}

/** The assistant's reply without markdown, cut to its first sentence or two. */
export function plainReply(text: string, maxLength = 110): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/[`*_#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= maxLength) return clean;
  const cut = clean.slice(0, maxLength);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "));
  return stop > 40 ? cut.slice(0, stop + 1) : `${cut.trimEnd()}…`;
}

/** Everything since the user's latest request. */
export function currentTurn(timeline: TimelineItem[]): TimelineItem[] {
  let start = 0;
  timeline.forEach((item, index) => {
    if (item.kind === "message" && item.role === "user") start = index + 1;
  });
  return timeline.slice(start);
}

/** The assistant's latest words in a turn, if it said anything. */
export function lastReply(turn: TimelineItem[]): string | null {
  const reply = [...turn].reverse().find((item) => item.kind === "message" && item.role === "assistant");
  return reply && reply.kind === "message" && reply.text ? reply.text : null;
}

/** The turn as a list of plain steps; a kind of step repeated in a row is said once. */
export function stepsOf(turn: TimelineItem[], describe: (item: TimelineItem) => string | null): string[] {
  const steps: string[] = [];
  for (const item of turn) {
    const step = describe(item);
    if (step && steps[steps.length - 1] !== step) steps.push(step);
  }
  return steps;
}

/**
 * Where a running task stands, from what has actually happened rather than
 * a timer: it moves when the assistant starts, as each step finishes, and
 * when it begins its summary.
 */
export function progressOf(turn: TimelineItem[], steps: string[]): { title: string; progress: number } {
  const work = turn.filter((item) => item.kind === "tool" || item.kind === "command" || item.kind === "test");
  const finished = work.filter((item) => "state" in item && item.state !== "running").length;
  const running = work.some((item) => "state" in item && item.state === "running");
  const last = turn[turn.length - 1];
  const wrappingUp = work.length > 0 && !running && last?.kind === "message" && last.role === "assistant";

  let progress = 0.1;
  if (work.length > 0) progress = 0.3 + 0.45 * (1 - Math.pow(0.55, finished));
  if (wrappingUp) progress = 0.92;

  const title = wrappingUp
    ? "Almost done"
    : running
      ? (steps[steps.length - 1] ?? "Working on it")
      : work.length > 0
        ? "Checking the result"
        : "Getting started";
  return { title, progress };
}
