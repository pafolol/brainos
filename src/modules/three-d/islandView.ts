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

export { friendlyError, plainReply };

export interface IslandInput {
  blenderConnected: boolean;
  blenderConnecting: boolean;
  agentAvailable: boolean;
  session: SessionState;
  /** Name of the object the user has selected, if any. */
  selectedName: string | null;
  objectCount: number;
}

/** A Blender tool call, described the way a person would describe it. */
export function friendlyStep(item: TimelineItem): string | null {
  switch (item.kind) {
    case "thinking":
      return "Thinking it through";
    case "tool": {
      const tool = item.tool.toLowerCase();
      if (/scene_info|object_info|screenshot|viewport|world_state/.test(tool)) return "Looking at the scene";
      if (/polyhaven|sketchfab|polypizza|hyper3d|hunyuan|rodin|download|import/.test(tool)) return "Fetching a model or texture";
      if (/texture/.test(tool)) return "Applying a texture";
      if (/execute|code/.test(tool)) return "Making the change";
      return "Working in Blender";
    }
    case "command":
    case "test":
      return "Running a step";
    default:
      return null;
  }
}

/** What the 3D status island says, in plain language. */
export function islandView(input: IslandInput): IslandView {
  const { session } = input;
  const turn = currentTurn(session.timeline);
  const steps = stepsOf(turn, friendlyStep);

  if (!input.blenderConnected) {
    return input.blenderConnecting
      ? { kind: "working", title: "Opening Blender", detail: "This takes a few seconds", steps: [] }
      : { kind: "offline", title: "Blender isn't open", detail: "Choose Open Blender below to start", steps: [] };
  }
  if (!input.agentAvailable) {
    return { kind: "offline", title: "The assistant isn't available", detail: "Choose Try again below", steps: [] };
  }

  if (session.status === "error") {
    return { kind: "error", title: "That didn't work", detail: friendlyError(session.error?.message), steps };
  }

  if (session.status === "waiting") {
    const question = session.request?.reason === "question";
    return {
      kind: "waiting",
      title: question ? "The assistant has a question" : "Needs your OK",
      detail: question ? session.request?.title : "The assistant wants to run a step. Allow it below.",
      steps,
    };
  }

  if (session.status === "working") {
    return { kind: "working", ...progressOf(turn, steps), detail: session.lastTask?.text, steps };
  }

  // Any turn that ended with the assistant saying something is a result.
  const reply = lastReply(turn);
  if (reply) return { kind: "done", title: "Done", detail: plainReply(reply), steps };

  return input.selectedName
    ? { kind: "idle", title: `${input.selectedName} selected`, detail: "Pick an action below, or say what to change", steps: [] }
    : {
        kind: "idle",
        title: "Ready",
        detail: `${input.objectCount} ${input.objectCount === 1 ? "object" : "objects"} in the scene. Look at one to select it.`,
        steps: [],
      };
}
