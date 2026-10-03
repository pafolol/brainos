import type { BrainCommand, InputSource } from "../input/commands";

/**
 * Raw evidence about what the user might want. Signals are not commands:
 * the Intent Engine decides whether they amount to one.
 */
export type BrainSignal =
  /** WHERE the user is looking, in normalised (0-1) screen coordinates. */
  | { kind: "gaze"; x: number; y: number; confidence: number }
  /** WHICH flashed target the brain responded to. */
  | { kind: "p300"; target: string; confidence: number };

export type BrainSignalKind = BrainSignal["kind"];

/**
 * What kind of interaction a signal belongs to. Each mode has its own policy,
 * so "pick a tile", "pick an action for the selected entity" and "confirm
 * something destructive" can weigh the same P300 differently.
 */
export type InteractionMode = "navigation" | "context-menu" | "confirmation" | "keyboard";

/** The action slot a signal points at, when it points at one. */
export interface SlotInfo {
  position: number;
  /** Label of the action in the slot, or null when the slot is empty. */
  label: string | null;
  disabled: boolean;
  /** What the action would apply to, in the user's words. */
  entityLabel?: string;
}

export interface Interaction {
  mode: InteractionMode;
  slot?: SlotInfo;
}

export interface IntentContext {
  gazeTargetId: string | null;
  focusedId: string | null;
  targetExists: (id: string) => boolean;
  config: IntentConfig;
  interaction: Interaction;
}

export interface IntentConfig {
  bciEnabled: boolean;
  p300Threshold: number;
  requireGazeAgreement: boolean;
}

export interface IntentDecision {
  accepted: boolean;
  /** Plain-language explanation, shown in the Brain module. */
  reason: string;
  confidence: number;
  commands: BrainCommand[];
  source: InputSource;
  /** Which policy made the decision. Filled in by the Intent Engine. */
  mode?: InteractionMode;
}

/**
 * Turns signals into decisions. Swap the policy to change how gaze, P300 and
 * anything else are fused; the rest of BrainOS only ever sees commands.
 */
export interface IntentPolicy {
  evaluate(signal: BrainSignal, context: IntentContext): IntentDecision | null;
}

export interface IntentRecord {
  id: number;
  timestamp: number;
  signal: BrainSignal;
  decision: IntentDecision;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function unit(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}

/** Validates an untrusted `{ "signal": "gaze" | "p300", ... }` message. */
export function parseSignal(value: unknown): BrainSignal | null {
  if (!isRecord(value)) return null;
  if (value.signal === "gaze") {
    if (typeof value.x !== "number" || typeof value.y !== "number") return null;
    return { kind: "gaze", x: unit(value.x, 0), y: unit(value.y, 0), confidence: unit(value.confidence, 1) };
  }
  if (value.signal === "p300") {
    if (typeof value.target !== "string" || value.target.length === 0) return null;
    return { kind: "p300", target: value.target, confidence: unit(value.confidence, 1) };
  }
  return null;
}
