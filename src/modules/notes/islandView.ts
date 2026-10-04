import {
  currentTurn,
  friendlyError,
  lastReply,
  plainReply,
  progressOf,
  stepsOf,
  type IslandView,
} from "../../components/agent/islandModel";
import type { SessionState, TimelineItem } from "../../core/agent/sessionState";

export interface IslandInput {
  agentAvailable: boolean;
  session: SessionState;
  /** The note's title. */
  title: string;
  /** Text of the shape the user has selected, if any. */
  selectedText: string | null;
  nodeCount: number;
}

/** A file tool call, described as what it does to the note. */
export function friendlyStep(item: TimelineItem): string | null {
  switch (item.kind) {
    case "thinking":
      return "Thinking it through";
    case "tool": {
      const tool = item.tool.toLowerCase();
      if (/read|list|glob|grep/.test(tool)) return "Reading the board";
      if (/edit|write|patch/.test(tool)) return "Updating the board";
      return "Working on the note";
    }
    case "command":
    case "test":
      return "Running a step";
    default:
      return null;
  }
}

/** What the Notes status island says, in plain language. */
export function islandView(input: IslandInput): IslandView {
  const { session } = input;
  const turn = currentTurn(session.timeline);
  const steps = stepsOf(turn, friendlyStep);

  if (input.agentAvailable) {
    if (session.status === "error") {
      return { kind: "error", title: "That didn't work", detail: friendlyError(session.error?.message), steps };
    }
    if (session.status === "waiting") {
      const question = session.request?.reason === "question";
      return {
        kind: "waiting",
        title: question ? "The assistant has a question" : "Needs your OK",
        detail: question ? session.request?.title : "The assistant wants to change the note. Allow it below.",
        steps,
      };
    }
    if (session.status === "working") {
      return { kind: "working", ...progressOf(turn, steps), detail: session.lastTask?.text, steps };
    }
    const reply = lastReply(turn);
    if (reply) return { kind: "done", title: "Done", detail: plainReply(reply), steps };
  }

  // The board works without the assistant, so at rest it is simply the note.
  if (input.selectedText !== null) {
    return { kind: "idle", title: `“${input.selectedText || "Shape"}” selected`, detail: "Pick an action below, or say what to change", steps: [] };
  }
  return {
    kind: "idle",
    title: input.title,
    detail: input.nodeCount
      ? `${input.nodeCount} ${input.nodeCount === 1 ? "shape" : "shapes"}. Look at one to change it.`
      : "Add a shape, or say what to draw.",
    steps: [],
  };
}
