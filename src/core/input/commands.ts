/**
 * The vocabulary of BrainOS.
 *
 * Every input source — keyboard, mouse, gaze, SSVEP, controller, an external
 * process — is reduced to one of these commands before the UI sees it.
 */

export type Direction = "up" | "down" | "left" | "right";

export type SystemAction =
  | "toggle-dev-overlay"
  | "toggle-demo-console"
  | "toggle-debug"
  | "toggle-fullscreen"
  | "toggle-mute"
  | "quit";

export type BrainCommand =
  | { type: "MOVE_UP" }
  | { type: "MOVE_DOWN" }
  | { type: "MOVE_LEFT" }
  | { type: "MOVE_RIGHT" }
  | { type: "SELECT" }
  | { type: "BACK" }
  | { type: "HOME" }
  | { type: "FOCUS"; target: string }
  | { type: "OPEN"; target: string }
  /** Runs a target's select action without moving focus to it. */
  | { type: "ACTIVATE"; target: string }
  | { type: "CLOSE"; target?: string }
  | { type: "TEXT"; value: string }
  | { type: "SYSTEM"; action: SystemAction };

export type BrainCommandType = BrainCommand["type"];

export type InputSource =
  | "keyboard"
  | "mouse"
  | "controller"
  | "gaze"
  | "ssvep"
  | "websocket"
  | "api"
  | "demo"
  | "system";

export const INPUT_SOURCES: readonly InputSource[] = [
  "ssvep",
  "gaze",
  "keyboard",
  "mouse",
  "controller",
  "websocket",
  "api",
  "demo",
  "system",
];

/** A command as it travelled through the Input Engine. */
export interface CommandEvent {
  id: number;
  command: BrainCommand;
  source: InputSource;
  /** `performance.now()` at dispatch. */
  timestamp: number;
}

const MOVE_BY_DIRECTION: Record<Direction, BrainCommand> = {
  up: { type: "MOVE_UP" },
  down: { type: "MOVE_DOWN" },
  left: { type: "MOVE_LEFT" },
  right: { type: "MOVE_RIGHT" },
};

export function moveCommand(direction: Direction): BrainCommand {
  return MOVE_BY_DIRECTION[direction];
}

export function directionOf(command: BrainCommand): Direction | null {
  switch (command.type) {
    case "MOVE_UP":
      return "up";
    case "MOVE_DOWN":
      return "down";
    case "MOVE_LEFT":
      return "left";
    case "MOVE_RIGHT":
      return "right";
    default:
      return null;
  }
}

const SYSTEM_ACTIONS: readonly SystemAction[] = [
  "toggle-dev-overlay",
  "toggle-demo-console",
  "toggle-debug",
  "toggle-fullscreen",
  "toggle-mute",
  "quit",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates untrusted input (a WebSocket frame, a plugin) into a command.
 * Returns `null` for anything that is not a well-formed BrainCommand.
 */
export function parseCommand(value: unknown): BrainCommand | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;
  const type = value.type.toUpperCase();
  switch (type) {
    case "MOVE_UP":
    case "MOVE_DOWN":
    case "MOVE_LEFT":
    case "MOVE_RIGHT":
    case "SELECT":
    case "BACK":
    case "HOME":
      return { type };
    case "FOCUS":
    case "OPEN":
    case "ACTIVATE":
      return typeof value.target === "string" && value.target.length > 0
        ? { type, target: value.target }
        : null;
    case "CLOSE":
      if (value.target === undefined || value.target === null) return { type };
      return typeof value.target === "string" ? { type, target: value.target } : null;
    case "TEXT":
      return typeof value.value === "string" ? { type, value: value.value } : null;
    case "SYSTEM":
      return SYSTEM_ACTIONS.includes(value.action as SystemAction)
        ? { type, action: value.action as SystemAction }
        : null;
    default:
      return null;
  }
}

/** Short human-readable form, e.g. `OPEN code`. */
export function describeCommand(command: BrainCommand): string {
  switch (command.type) {
    case "FOCUS":
    case "OPEN":
    case "ACTIVATE":
      return `${command.type} ${command.target}`;
    case "CLOSE":
      return command.target ? `CLOSE ${command.target}` : "CLOSE";
    case "TEXT":
      return `TEXT ${JSON.stringify(command.value)}`;
    case "SYSTEM":
      return `SYSTEM ${command.action}`;
    default:
      return command.type;
  }
}
