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

export interface CodeIslandInput {
  connecting: boolean;
  agentAvailable: boolean;
  projectName: string | null;
  /** False when there is nothing to choose from; left out where it is not known. */
  hasProjects?: boolean;
  session: SessionState;
  /** What the user has pointed at on the page, in their words. */
  selectedLabel: string | null;
}

/** A coding tool call, described the way a person would describe it. */
export function friendlyStep(item: TimelineItem): string | null {
  switch (item.kind) {
    case "thinking":
      return "Thinking it through";
    case "tool": {
      const tool = item.tool.toLowerCase();
      if (/read/.test(tool)) return "Reading the page";
      if (/edit|write|patch/.test(tool)) return "Making the change";
      if (/grep|glob|list|find|search/.test(tool)) return "Looking through the project";
      if (/fetch|web/.test(tool)) return "Looking something up";
      if (/todo|task/.test(tool)) return "Planning the steps";
      return "Working on it";
    }
    case "command":
      return "Running a step";
    case "test":
      return "Checking it still works";
    default:
      return null;
  }
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * What the Code status island says, in plain language.
 *
 * With `resting`, a finished task is no longer news: the island describes
 * what is waiting for the user instead of repeating the result.
 */
export function codeIslandView(input: CodeIslandInput, resting = false): IslandView {
  const { session } = input;
  const turn = currentTurn(session.timeline);
  const steps = stepsOf(turn, friendlyStep);
  const changed = Object.keys(session.changes).length;

  if (input.connecting) return { kind: "working", title: "Connecting to the assistant", steps: [] };
  if (!input.agentAvailable) {
    return { kind: "offline", title: "The assistant isn't available", detail: "Choose Try again below", steps: [] };
  }
  if (!input.projectName && input.hasProjects === false) {
    return { kind: "offline", title: "No projects yet", detail: "Choose New project below to start one", steps: [] };
  }
  if (!input.projectName) {
    return { kind: "offline", title: "Choose a project", detail: "Pick one from the list to begin", steps: [] };
  }

  switch (session.status) {
    case "error":
      return { kind: "error", title: "That didn't work", detail: friendlyError(session.error?.message), steps };

    case "waiting": {
      const question = session.request?.reason === "question";
      return {
        kind: "waiting",
        title: question ? "The assistant has a question" : "Needs your OK",
        detail: question ? session.request?.title : "The assistant wants to run a step. Allow it below.",
        steps,
      };
    }

    case "working":
      return { kind: "working", ...progressOf(turn, steps), detail: session.lastTask?.text, steps };

    case "plan_ready":
      return {
        kind: "waiting",
        title: "Here is the plan",
        detail: plainReply(lastReply(turn) ?? "Accept it below to go ahead.", 220),
        steps,
      };

    case "tests_failed":
      return {
        kind: "error",
        title: "The checks found a problem",
        detail: `${session.lastTest?.summary ?? "Something no longer works"}. Choose Fix below to let the assistant repair it.`,
        steps,
      };
  }

  const reply = lastReply(turn);
  if (!resting && reply) {
    const title = session.status === "tests_passed" ? "Done, and the checks pass" : "Done";
    return { kind: "done", title, detail: plainReply(reply), steps };
  }

  if (changed > 0) {
    return {
      kind: "idle",
      title: `${plural(changed, "change")} to review`,
      detail: "Keep it with Accept, or take it back with Undo",
      steps,
    };
  }
  return input.selectedLabel
    ? { kind: "idle", title: `${input.selectedLabel} selected`, detail: "Pick an action below, or say what to change", steps }
    : { kind: "idle", title: "Ready", detail: `${input.projectName}. Point at something on the page, or say what to change.`, steps };
}
