import type { SessionState } from "../../core/agent/sessionState";
import type { AgentAvailability, PermissionReply } from "../../core/agent/types";
import type { ActionContext, ContextAction } from "../../core/context/types";
import type { SceneAvailability, SceneObject } from "../../core/scene/types";

export const OBJECT_PREFIX = "three-d.object.";
export const PROMPT_ID = "three-d.prompt";

/** Second-level menus an object's actions can open. */
export type ObjectMenu = "move" | "scale" | "material";

/** Everything a 3D context action can do. */
export interface SceneOps {
  /** Hands a task to the agent, with the current selection as context. */
  send(task: string): void;
  compose(prefill?: string): void;
  openMenu(menu: ObjectMenu | null): void;
  retry(): void;
  stop(): void;
  respond(reply: PermissionReply, answer?: string): void;
  dismissError(): void;
  undo(): void;
  redo(): void;
  refresh(): void;
  openBlender(): void;
  reconnect(): void;
  newSession(): void;
  toggleDetails(): void;
  pickModel(): void;
  useMockAgent(): void;
  goHome(): void;
  say(title: string, detail?: string): void;
}

export interface SceneViewState {
  scene: SceneAvailability | null;
  sceneConnecting: boolean;
  agent: AgentAvailability | null;
  agentConnecting: boolean;
  agentName: string;
  session: SessionState;
  undoable: number;
  redoable: number;
}

/**
 * The module-wide context for 3D: what can be done given whether Blender
 * and the agent are there, and where the conversation with the agent stands.
 */
export function sceneAgentContext(view: SceneViewState, ops: SceneOps): ActionContext | null {
  const { session } = view;
  if (view.scene === null || view.agent === null) return null;

  if (!view.scene.available) {
    return {
      id: "three-d.blender.unavailable",
      label: "Blender is not connected",
      detail: view.sceneConnecting ? "Waiting for Blender to start…" : view.scene.detail,
      actions: [
        { id: "open", label: "Open Blender", icon: "run", disabled: view.sceneConnecting, execute: ops.openBlender },
        { id: "reconnect", label: "Try again", icon: "retry", execute: ops.reconnect },
        { id: "home", label: "Home", icon: "back", exit: true, execute: ops.goHome },
      ],
    };
  }

  if (!view.agent.available) {
    return {
      id: "three-d.agent.unavailable",
      label: `${view.agentName || "Agent"} is not available`,
      detail: view.agent.detail,
      actions: [
        { id: "reconnect", label: "Try again", icon: "retry", execute: ops.reconnect },
        { id: "mock", label: "Use mock agent", icon: "sparkles", execute: ops.useMockAgent },
        { id: "home", label: "Home", icon: "back", exit: true, execute: ops.goHome },
      ],
    };
  }

  const undo: ContextAction = {
    id: "undo",
    label: "Undo",
    icon: "undo",
    disabled: view.undoable === 0,
    description: "Takes back everything the last task changed in Blender",
    execute: ops.undo,
  };

  switch (session.status) {
    case "working":
      return {
        id: "three-d.agent.working",
        label: "The assistant is working in Blender",
        detail: session.lastTask?.text,
        actions: [
          { id: "status", label: "Status", icon: "info", execute: () => ops.say("The assistant is working in Blender", session.lastTask?.text) },
          { id: "stop", label: "Stop", icon: "stop", execute: ops.stop },
          { id: "details", label: "Details", icon: "explain", execute: ops.toggleDetails },
          { id: "background", label: "Background", icon: "back", exit: true, execute: ops.goHome },
        ],
      };

    case "waiting": {
      const request = session.request;
      if (request?.reason === "question") {
        return {
          id: "three-d.agent.question",
          label: request.title,
          actions: [
            ...(request.options ?? []).slice(0, 3).map((option, index) => ({
              id: `answer-${index}`,
              label: option,
              execute: () => ops.respond("once", option),
            })),
            { id: "skip", label: "Skip", icon: "x", exit: true, execute: () => ops.respond("reject") },
          ],
        };
      }
      return {
        id: "three-d.agent.permission",
        label: "The assistant needs your OK",
        detail: request?.detail,
        actions: [
          { id: "allow", label: "Allow", icon: "permit", execute: () => ops.respond("once") },
          { id: "always", label: "Always allow", icon: "check", execute: () => ops.respond("always") },
          { id: "reject", label: "Reject", icon: "x", exit: true, execute: () => ops.respond("reject") },
          { id: "stop", label: "Stop", icon: "stop", execute: ops.stop },
        ],
      };
    }

    case "error":
      return {
        id: "three-d.agent.error",
        label: "The assistant ran into a problem",
        detail: session.error?.message,
        actions: [
          { id: "retry", label: "Retry", icon: "retry", disabled: !session.lastTask, execute: ops.retry },
          { id: "model", label: "Change model", icon: "model", execute: ops.pickModel },
          { id: "details", label: "Details", icon: "info", execute: () => ops.say("Agent error", session.error?.message) },
          { id: "dismiss", label: "Dismiss", icon: "x", exit: true, execute: ops.dismissError },
        ],
      };

    default:
      return {
        id: "three-d.scene",
        label: "Scene",
        detail: view.undoable ? "The last task can be undone" : "Look at an object, or give a task",
        actions: [
          // The assistant's ideas for what next lead; Undo stays within reach.
          ...session.suggestions.slice(0, 2).map((suggestion, index) => ({
            id: `suggestion-${index}`,
            label: suggestion,
            icon: "sparkles",
            description: "Suggested by the assistant",
            execute: () => ops.send(suggestion),
          })),
          ...(session.suggestions.length ? [undo] : []),
          ...session.suggestions.slice(2).map((suggestion, index) => ({
            id: `suggestion-${index + 2}`,
            label: suggestion,
            icon: "sparkles",
            execute: () => ops.send(suggestion),
          })),
          { id: "new-task", label: "New task", icon: "new", execute: () => ops.compose() },
          ...(session.suggestions.length ? [] : [undo]),
          { id: "refresh", label: "Refresh", icon: "retry", execute: ops.refresh },
          { id: "redo", label: "Redo", icon: "run", disabled: view.redoable === 0, execute: ops.redo },
          { id: "model", label: "Model", icon: "model", execute: ops.pickModel },
          { id: "new-session", label: "New session", icon: "new", execute: ops.newSession },
        ],
      };
  }
}

/** Fixed choices, so each one is a single selection with nothing to type. */
const MENUS: Record<ObjectMenu, { title: string; options: { id: string; label: string; task: (name: string) => string }[] }> = {
  move: {
    title: "Move",
    options: [
      { id: "left", label: "Left", task: (n) => `Move the object "${n}" by -1 on the world X axis.` },
      { id: "right", label: "Right", task: (n) => `Move the object "${n}" by +1 on the world X axis.` },
      { id: "up", label: "Up", task: (n) => `Move the object "${n}" by +1 on the world Z axis.` },
      { id: "down", label: "Down", task: (n) => `Move the object "${n}" by -1 on the world Z axis.` },
      { id: "forward", label: "Forward", task: (n) => `Move the object "${n}" by -1 on the world Y axis.` },
      { id: "back", label: "Back", task: (n) => `Move the object "${n}" by +1 on the world Y axis.` },
    ],
  },
  scale: {
    title: "Scale",
    options: [
      { id: "bigger", label: "Bigger", task: (n) => `Scale the object "${n}" uniformly by a factor of 1.5.` },
      { id: "smaller", label: "Smaller", task: (n) => `Scale the object "${n}" uniformly by a factor of 0.67.` },
      { id: "taller", label: "Taller", task: (n) => `Scale the object "${n}" by 1.5 on its Z axis only.` },
      { id: "wider", label: "Wider", task: (n) => `Scale the object "${n}" by 1.5 on its X axis only.` },
    ],
  },
  material: {
    title: "Material",
    options: [
      { id: "red", label: "Red", task: (n) => `Give the object "${n}" a glossy red material.` },
      { id: "blue", label: "Blue", task: (n) => `Give the object "${n}" a matte blue material.` },
      { id: "metal", label: "Metal", task: (n) => `Give the object "${n}" a brushed metal material.` },
      { id: "glass", label: "Glass", task: (n) => `Give the object "${n}" a clear glass material.` },
      { id: "wood", label: "Wood", task: (n) => `Give the object "${n}" a wood material.` },
      { id: "white", label: "White", task: (n) => `Give the object "${n}" a plain white material.` },
    ],
  },
};

const TYPE_NAMES: Record<string, string> = { MESH: "Mesh", LIGHT: "Light", CAMERA: "Camera", EMPTY: "Empty", CURVE: "Curve" };

/**
 * An object the user pointed at: change it without describing it.
 * `suggestions` are ideas for this very object; they lead when there are any.
 */
export function objectContext(
  object: SceneObject,
  menu: ObjectMenu | null,
  ops: SceneOps,
  suggestions: string[] = [],
): ActionContext {
  const label = `${TYPE_NAMES[object.type] ?? object.type} “${object.name}”`;

  if (menu) {
    const { title, options } = MENUS[menu];
    return {
      id: `three-d.object.${menu}`,
      label: `${title} ${object.name}`,
      detail: "Back returns to the object's actions",
      actions: options.map((option) => ({
        id: option.id,
        label: option.label,
        execute: () => {
          ops.openMenu(null);
          ops.send(option.task(object.name));
        },
      })),
    };
  }

  return {
    id: "three-d.object.selected",
    label,
    detail: `at ${object.location.map((v) => Number(v.toFixed(2))).join(", ")}`,
    actions: [
      ...suggestions.map((suggestion, index) => ({
        id: `suggestion-${index}`,
        label: suggestion,
        icon: "sparkles",
        description: "Suggested for this object",
        execute: () => ops.send(suggestion),
      })),
      { id: "move", label: "Move", icon: "move", execute: () => ops.openMenu("move") },
      { id: "scale", label: "Scale", icon: "new", execute: () => ops.openMenu("scale") },
      {
        id: "material",
        label: "Material",
        icon: "style",
        // Lights and cameras have no surface to put a material on.
        disabled: object.type !== "MESH" && object.type !== "CURVE",
        execute: () => ops.openMenu("material"),
      },
      // Anything else (duplicate, delete, rotate…) is one sentence to the agent.
      { id: "ask", label: "Ask agent", icon: "sparkles", execute: () => ops.compose() },
    ],
  };
}
