import type { SessionState } from "../../core/agent/sessionState";
import type { AgentAvailability, PermissionReply, TaskMode } from "../../core/agent/types";
import type { ActionContext, ContextAction } from "../../core/context/types";
import {
  DEFAULT_ELEMENT_SUGGESTIONS,
  describeElement,
  elementKind,
  labelElement,
  type CodeSheet,
  type PreviewElement,
} from "./codeUi";

/**
 * Everything a Code context action can do. Keeping this an interface (rather
 * than importing the controller) makes the contexts pure functions of state:
 * the same state always offers the same actions, which is what makes them
 * testable and what lets an SSVEP drive them.
 */
export interface CodeOps {
  /** Puts the cursor in the task prompt, optionally pre-filled. */
  compose(prefill?: string, mode?: TaskMode): void;
  send(text: string, mode?: TaskMode): void;
  retry(): void;
  stop(): void;
  respond(reply: PermissionReply, answer?: string): void;
  runTests(): void;
  undo(): void;
  accept(): void;
  dismissError(): void;
  newSession(): void;
  continueLatest(): void;
  /** Opens a sheet over the page, or closes whichever is open. */
  show(sheet: CodeSheet | null): void;
  showChange(path: string): void;
  toggleDetails(): void;
  pickModel(): void;
  reconnect(): void;
  /** Makes a starter project and opens it. */
  newProject(): void;
  useMockAgent(): void;
  goHome(): void;
  say(title: string, detail?: string): void;
}

export interface CodeView {
  availability: AgentAvailability | null;
  connecting: boolean;
  agentName: string;
  projectName: string | null;
  hasProjects: boolean;
  hasEarlierSessions: boolean;
  testCommand: string | null;
  session: SessionState;
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * The module-wide context: what can be done given where the conversation
 * with the agent stands. Every agent state offers a different set.
 */
export function agentContext(view: CodeView, ops: CodeOps): ActionContext | null {
  const { session } = view;
  if (view.connecting || view.availability === null) return null;

  if (!view.availability.available) {
    return {
      id: "code.agent.unavailable",
      label: `${view.agentName || "Agent"} is not available`,
      detail: view.availability.detail,
      actions: [
        { id: "reconnect", label: "Try again", icon: "retry", execute: ops.reconnect },
        { id: "mock", label: "Use mock agent", icon: "sparkles", execute: ops.useMockAgent },
        { id: "home", label: "Home", icon: "back", execute: ops.goHome },
      ],
    };
  }

  if (!view.projectName) {
    return {
      id: "code.agent.no-project",
      label: view.hasProjects ? "Choose a project" : "No projects yet",
      actions: [
        // With nothing to choose from, starting one is the only way on.
        view.hasProjects
          ? { id: "projects", label: "Projects", icon: "open", execute: () => ops.show("projects") }
          : { id: "new-project", label: "New project", icon: "new", execute: ops.newProject },
        { id: "reconnect", label: "Look again", icon: "retry", execute: ops.reconnect },
        { id: "home", label: "Home", icon: "back", execute: ops.goHome },
      ],
    };
  }

  const changed = Object.keys(session.changes).length;
  const test: ContextAction = {
    id: "test",
    label: "Test",
    icon: "test",
    disabled: !view.testCommand,
    description: view.testCommand ?? "This project has no test script",
    execute: ops.runTests,
  };
  const modify: ContextAction = { id: "modify", label: "Modify", icon: "edit", execute: () => ops.compose() };
  const changes: ContextAction = { id: "changes", label: "What changed", icon: "changes", execute: () => ops.show("changes") };
  const accept: ContextAction = { id: "accept", label: "Accept", icon: "check", execute: ops.accept };
  // What the assistant thinks you might want next. One selection sends it.
  const suggested: ContextAction[] = session.suggestions.map((suggestion, index) => ({
    id: `suggestion-${index}`,
    label: suggestion,
    icon: "sparkles",
    description: "Suggested by the assistant",
    execute: () => ops.send(suggestion),
  }));
  const undo = (label = "Undo"): ContextAction => ({
    id: "undo",
    label,
    icon: "undo",
    danger: true,
    description: `Puts ${count(changed, "file")} back as ${changed === 1 ? "it was" : "they were"}`,
    execute: ops.undo,
  });

  switch (session.status) {
    case "working":
      return {
        id: "code.agent.working",
        label: "The assistant is working",
        detail: session.lastTask?.text,
        actions: [
          {
            id: "status",
            label: "Status",
            icon: "info",
            execute: () =>
              ops.say("The assistant is working", changed ? `${count(changed, "file")} changed so far` : "No files changed yet"),
          },
          { id: "stop", label: "Stop", icon: "stop", execute: ops.stop },
          { id: "details", label: "Details", icon: "explain", execute: ops.toggleDetails },
          { id: "background", label: "Background", icon: "back", execute: ops.goHome },
        ],
      };

    case "waiting": {
      const request = session.request;
      if (request?.reason === "question") {
        const options = (request.options ?? []).slice(0, 3);
        return {
          id: "code.agent.question",
          label: request.title,
          actions: [
            ...options.map((option, index) => ({
              id: `answer-${index}`,
              label: option,
              execute: () => ops.respond("once", option),
            })),
            { id: "skip", label: "Skip", icon: "x", execute: () => ops.respond("reject") },
          ],
        };
      }
      return {
        id: "code.agent.permission",
        label: "The assistant needs your OK",
        detail: request?.detail,
        actions: [
          { id: "allow", label: "Allow", icon: "permit", execute: () => ops.respond("once") },
          { id: "always", label: "Always allow", icon: "check", execute: () => ops.respond("always") },
          { id: "reject", label: "Reject", icon: "x", execute: () => ops.respond("reject") },
          { id: "stop", label: "Stop", icon: "stop", execute: ops.stop },
        ],
      };
    }

    case "plan_ready":
      return {
        id: "code.agent.plan",
        label: "The assistant has a plan",
        actions: [
          {
            id: "accept",
            label: "Accept",
            icon: "check",
            execute: () => ops.send("Go ahead and implement the plan you proposed.", "build"),
          },
          { id: "modify", label: "Modify", icon: "edit", execute: () => ops.compose("Change the plan: ", "plan") },
          {
            id: "explain",
            label: "Explain",
            icon: "explain",
            execute: () => ops.send("Explain the plan in more detail, step by step. Do not change any files.", "plan"),
          },
          { id: "cancel", label: "Cancel", icon: "x", execute: ops.accept },
        ],
      };

    case "changed":
      return {
        id: "code.agent.changed",
        label: `${count(changed, "change")} to review`,
        detail: Object.keys(session.changes).join(", "),
        // The decision comes first; the assistant's ideas for what next follow.
        actions: [accept, test, modify, undo(), ...suggested],
      };

    case "tests_passed":
      return {
        id: "code.agent.tests_passed",
        label: "The checks passed",
        detail: session.lastTest?.summary,
        actions: changed ? [accept, modify, changes, undo(), ...suggested] : [accept, modify, test, ...suggested],
      };

    case "tests_failed":
      return {
        id: "code.agent.tests_failed",
        label: "The checks found a problem",
        detail: session.lastTest?.summary,
        actions: [
          {
            id: "fix",
            label: "Fix",
            icon: "fix",
            execute: () =>
              ops.send(
                `The tests fail. Fix the code so they pass, then run them again.\n\nTest output:\n${session.lastTest?.output ?? ""}`,
                "build",
              ),
          },
          { id: "show", label: "Show", icon: "preview", execute: () => ops.show("tests") },
          { ...undo("Rollback"), id: "rollback", disabled: changed === 0 },
          { id: "ignore", label: "Ignore", icon: "x", execute: ops.accept },
        ],
      };

    case "error":
      return {
        id: "code.agent.error",
        label: "The assistant ran into a problem",
        detail: session.error?.message,
        actions: [
          { id: "retry", label: "Retry", icon: "retry", disabled: !session.lastTask, execute: ops.retry },
          { id: "model", label: "Change model", icon: "model", execute: ops.pickModel },
          {
            id: "details",
            label: "Details",
            icon: "info",
            execute: () => ops.say("Agent error", session.error?.message),
          },
          { id: "dismiss", label: "Dismiss", icon: "x", execute: ops.dismissError },
        ],
      };

    case "answered":
    case "idle":
    default:
      return {
        id: "code.project",
        label: view.projectName,
        detail: session.status === "answered" ? "The agent answered. What next?" : "Ready for a task",
        // With nothing to decide, the assistant's suggestions lead.
        actions: [
          ...suggested,
          { id: "new-task", label: "New task", icon: "new", execute: () => ops.compose(undefined, "build") },
          {
            id: "continue",
            label: "Continue",
            icon: "history",
            disabled: !view.hasEarlierSessions,
            description: "Reopen the most recent session",
            execute: ops.continueLatest,
          },
          { id: "plan", label: "Plan first", icon: "plan", execute: () => ops.compose(undefined, "plan") },
          { id: "projects", label: "Projects", icon: "open", execute: () => ops.show("projects") },
          test,
          { id: "model", label: "Model", icon: "model", execute: ops.pickModel },
          { id: "new-session", label: "New session", icon: "new", execute: ops.newSession },
        ],
      };
  }
}

/**
 * A page element the user pointed at: change it without writing code.
 *
 * What leads depends on what the element is. `suggestions` are the
 * assistant's ideas per kind of element, delivered with its last reply;
 * kinds it has not covered fall back to built-in ones.
 */
export function elementContext(
  element: PreviewElement,
  busy: boolean,
  ops: CodeOps,
  suggestions: Record<string, string[]> = {},
): ActionContext {
  const target = describeElement(element);
  const kind = elementKind(element);
  const fromAssistant = suggestions[kind]?.length ? suggestions[kind] : null;
  return {
    id: "code.preview.element.selected",
    label: labelElement(element),
    detail: busy ? "The agent is busy" : element.selector,
    actions: [
      ...(fromAssistant ?? DEFAULT_ELEMENT_SUGGESTIONS[kind]).map((suggestion, index) => ({
        id: `suggestion-${index}`,
        label: suggestion,
        icon: "sparkles",
        disabled: busy,
        description: fromAssistant ? "Suggested by the assistant" : undefined,
        execute: () => ops.send(`${suggestion}. This is about ${target}. Keep the rest of the page unchanged.`),
      })),
      {
        id: "edit",
        label: "Edit",
        icon: "edit",
        disabled: busy,
        execute: () => ops.compose(`Change ${target} to say: `, "build"),
      },
      {
        id: "restyle",
        label: "Restyle",
        icon: "style",
        disabled: busy,
        execute: () =>
          ops.send(`Restyle ${target} so it stands out more. Keep its content and the rest of the page unchanged.`),
      },
      {
        id: "move",
        label: "Move up",
        icon: "move",
        disabled: busy,
        execute: () => ops.send(`Move ${target} one position earlier among its sibling elements. Change nothing else.`),
      },
      {
        id: "ask",
        label: "Ask agent",
        icon: "sparkles",
        disabled: busy,
        execute: () => ops.compose(`About ${target}: `, "plan"),
      },
      {
        id: "delete",
        label: "Delete",
        icon: "delete",
        danger: true,
        disabled: busy,
        description: `Removes ${labelElement(element)} from the page`,
        execute: () => ops.send(`Remove ${target} from the page. Change nothing else.`),
      },
    ],
  };
}

/** A file the agent changed. */
export function changeContext(path: string, busy: boolean, ops: CodeOps): ActionContext {
  return {
    id: "code.file.selected",
    label: path,
    actions: [
      { id: "open", label: "Open", icon: "open", execute: () => ops.showChange(path) },
      {
        id: "ask",
        label: "Ask agent",
        icon: "sparkles",
        disabled: busy,
        execute: () => ops.compose(`In ${path}: `, "build"),
      },
      { id: "undo", label: "Undo all", icon: "undo", danger: true, disabled: busy, execute: ops.undo },
      { id: "accept", label: "Accept", icon: "check", disabled: busy, execute: ops.accept },
    ],
  };
}
