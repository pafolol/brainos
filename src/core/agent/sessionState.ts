import { extractSuggestions } from "./suggestions";
import type { AgentEvent, AgentProject, FileChange, TaskMode, WaitingReason } from "./types";

/**
 * Where the conversation with the agent stands. This is what contextual
 * actions key off: each status offers a different set of things to do.
 */
export type SessionStatus =
  /** Nothing in flight; ready for a task. */
  | "idle"
  | "working"
  /** The agent asked for permission or an answer. */
  | "waiting"
  /** A plan was proposed and awaits a decision. */
  | "plan_ready"
  /** Files were changed and await review. */
  | "changed"
  | "tests_passed"
  | "tests_failed"
  /** The agent answered without changing anything. */
  | "answered"
  | "error";

export type TimelineItem =
  | { kind: "message"; id: string; role: "user" | "assistant"; text: string; streaming: boolean }
  | { kind: "thinking"; id: string; text: string }
  | { kind: "tool"; id: string; tool: string; title: string; state: "running" | "done" | "failed"; detail?: string }
  | { kind: "command"; id: string; command: string; output: string; state: "running" | "done" | "failed"; exitCode: number | null }
  | { kind: "test"; id: string; command: string; state: "running" | "passed" | "failed"; summary: string; output: string }
  | { kind: "request"; id: string; reason: WaitingReason; title: string; detail?: string; resolved: boolean }
  | { kind: "error"; id: string; message: string }
  | { kind: "notice"; id: string; text: string };

export interface PendingRequest {
  requestId: string;
  reason: WaitingReason;
  title: string;
  detail?: string;
  options?: string[];
}

export interface SessionState {
  sessionId: string | null;
  project: AgentProject | null;
  title: string;
  status: SessionStatus;
  timeline: TimelineItem[];
  /** Files changed since the user last accepted or undid. */
  changes: Record<string, FileChange>;
  request: PendingRequest | null;
  lastTest: { passed: boolean; summary: string; output: string } | null;
  error: { message: string; retryable: boolean } | null;
  /** The most recent task, so it can be retried. */
  lastTask: { text: string; mode: TaskMode } | null;
  /** Mode of the turn that is running or just finished. */
  turnMode: TaskMode;
  /** Follow-ups the assistant proposed at the end of its latest reply. */
  suggestions: string[];
  /**
   * Follow-ups for one kind of thing the user can point at (an image, a
   * heading…), keyed by kind. Sent along with a reply, so pointing at
   * something never waits for the assistant.
   */
  targetSuggestions: Record<string, string[]>;
}

export const EMPTY_SESSION: SessionState = {
  sessionId: null,
  project: null,
  title: "",
  status: "idle",
  timeline: [],
  changes: {},
  request: null,
  lastTest: null,
  error: null,
  lastTask: null,
  turnMode: "build",
  suggestions: [],
  targetSuggestions: {},
};

const MAX_TIMELINE = 200;

function upsert(timeline: TimelineItem[], item: TimelineItem): TimelineItem[] {
  const index = timeline.findIndex((existing) => existing.kind === item.kind && existing.id === item.id);
  if (index < 0) return [...timeline, item].slice(-MAX_TIMELINE);
  const next = [...timeline];
  next[index] = item;
  return next;
}

function patchItem<K extends TimelineItem["kind"]>(
  timeline: TimelineItem[],
  kind: K,
  id: string,
  patch: Partial<Extract<TimelineItem, { kind: K }>>,
): TimelineItem[] {
  return timeline.map((item) => (item.kind === kind && item.id === id ? ({ ...item, ...patch } as TimelineItem) : item));
}

/** What a turn that ended normally leaves the user looking at. */
function restingStatus(state: SessionState): SessionStatus {
  if (state.turnMode === "plan") return "plan_ready";
  if (state.lastTest) return state.lastTest.passed ? "tests_passed" : "tests_failed";
  return Object.keys(state.changes).length > 0 ? "changed" : "answered";
}

/**
 * Folds agent events into session state. Pure, so the same reducer serves
 * the live session, history replay and tests.
 */
export function reduceSession(state: SessionState, event: AgentEvent): SessionState {
  // Events for another session are not ours to apply.
  if (state.sessionId && event.sessionId !== state.sessionId && event.type !== "session_started") return state;

  switch (event.type) {
    case "session_started":
      return { ...EMPTY_SESSION, sessionId: event.sessionId, project: event.project, title: event.title };

    case "message": {
      // The assistant ends its reply with a line of suggested follow-ups.
      // That line becomes actions; it is never shown as part of the reply.
      const parsed =
        event.role === "assistant" ? extractSuggestions(event.text, event.streaming)
          : { text: event.text, suggestions: [], byTarget: {} };
      return {
        ...state,
        suggestions: parsed.suggestions.length > 0 ? parsed.suggestions : state.suggestions,
        // Kinds the reply does not mention keep what was last said about them.
        targetSuggestions:
          Object.keys(parsed.byTarget).length > 0 ? { ...state.targetSuggestions, ...parsed.byTarget } : state.targetSuggestions,
        timeline: upsert(state.timeline, {
          kind: "message",
          id: event.id,
          role: event.role,
          text: parsed.text,
          streaming: event.streaming,
        }),
      };
    }

    case "thinking":
      return { ...state, timeline: upsert(state.timeline, { kind: "thinking", id: event.id, text: event.text }) };

    case "tool_started":
      return {
        ...state,
        timeline: upsert(state.timeline, { kind: "tool", id: event.id, tool: event.tool, title: event.title, state: "running" }),
      };

    case "tool_finished":
      return {
        ...state,
        timeline: upsert(state.timeline, {
          kind: "tool",
          id: event.id,
          tool: event.tool,
          title: event.title,
          state: event.ok ? "done" : "failed",
          detail: event.detail,
        }),
      };

    case "file_read":
      return state;

    case "file_changed": {
      const previous = state.changes[event.path];
      // Agents re-send the same summary after every step. Only a real edit
      // (a new file, an edit reported by a tool, or different counts)
      // outdates the last test result.
      const repeated =
        previous !== undefined &&
        event.additions !== undefined &&
        event.additions === previous.additions &&
        event.deletions === previous.deletions;
      return {
        ...state,
        lastTest: repeated ? state.lastTest : null,
        changes: {
          ...state.changes,
          [event.path]: {
            path: event.path,
            additions: event.additions ?? previous?.additions ?? 0,
            deletions: event.deletions ?? previous?.deletions ?? 0,
          },
        },
      };
    }

    case "command_started":
      return {
        ...state,
        timeline: upsert(state.timeline, {
          kind: "command",
          id: event.id,
          command: event.command,
          output: "",
          state: "running",
          exitCode: null,
        }),
      };

    case "command_output":
      return { ...state, timeline: patchItem(state.timeline, "command", event.id, { output: event.text }) };

    case "command_finished":
      return {
        ...state,
        timeline: patchItem(state.timeline, "command", event.id, {
          state: event.ok ? "done" : "failed",
          exitCode: event.exitCode,
        }),
      };

    case "test_started":
      return {
        ...state,
        status: "working",
        timeline: upsert(state.timeline, {
          kind: "test",
          id: event.id,
          command: event.command,
          state: "running",
          summary: "Running",
          output: "",
        }),
      };

    case "test_result":
      // Recorded here; the turn's `completed` event decides what it means.
      return {
        ...state,
        lastTest: { passed: event.passed, summary: event.summary, output: event.output },
        timeline: patchItem(state.timeline, "test", event.id, {
          state: event.passed ? "passed" : "failed",
          summary: event.summary,
          output: event.output,
        }),
      };

    case "waiting_for_user":
      return {
        ...state,
        status: "waiting",
        request: {
          requestId: event.requestId,
          reason: event.reason,
          title: event.title,
          detail: event.detail,
          options: event.options,
        },
        timeline: upsert(state.timeline, {
          kind: "request",
          id: event.requestId,
          reason: event.reason,
          title: event.title,
          detail: event.detail,
          resolved: false,
        }),
      };

    case "error":
      return {
        ...state,
        status: "error",
        request: null,
        error: { message: event.message, retryable: event.retryable },
        timeline: upsert(state.timeline, { kind: "error", id: `error-${event.at}`, message: event.message }),
      };

    case "completed": {
      // An error already ended this turn; the idle that follows adds nothing.
      if (state.status === "error") return state;
      const next = { ...state, request: null, turnMode: event.mode };
      return { ...next, status: restingStatus(next) };
    }

    case "cancelled": {
      const next: SessionState = {
        ...state,
        request: null,
        timeline: upsert(state.timeline, { kind: "notice", id: `cancel-${event.at}`, text: "Stopped" }),
      };
      // Anything already written to disk still needs a decision.
      return { ...next, status: Object.keys(next.changes).length > 0 ? "changed" : "idle" };
    }
  }
}

// ---- transitions the user causes, as opposed to the agent ------------------

export function taskSent(state: SessionState, text: string, mode: TaskMode): SessionState {
  return {
    ...state,
    status: "working",
    error: null,
    request: null,
    lastTest: null,
    lastTask: { text, mode },
    turnMode: mode,
    // Suggestions were about the previous result; the new one brings its own.
    suggestions: [],
  };
}

export function testsRequested(state: SessionState): SessionState {
  return { ...state, status: "working", error: null, lastTest: null, turnMode: "build" };
}

export function requestAnswered(state: SessionState, requestId: string): SessionState {
  return {
    ...state,
    status: "working",
    request: null,
    timeline: patchItem(state.timeline, "request", requestId, { resolved: true }),
  };
}

/** The user kept the changes: nothing is pending any more. */
export function changesAccepted(state: SessionState): SessionState {
  return { ...state, status: "idle", changes: {}, lastTest: null, error: null };
}

export function changesUndone(state: SessionState): SessionState {
  return {
    ...state,
    status: "idle",
    changes: {},
    lastTest: null,
    error: null,
    // The suggestions built on the work that was just taken back.
    suggestions: [],
    timeline: upsert(state.timeline, { kind: "notice", id: `undo-${state.timeline.length}`, text: "Changes undone" }),
  };
}

export function errorDismissed(state: SessionState): SessionState {
  return { ...state, error: null, status: Object.keys(state.changes).length > 0 ? "changed" : "idle" };
}
