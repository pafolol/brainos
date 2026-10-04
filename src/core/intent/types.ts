import { slotId } from "../context/types";
import type { BrainCommand, InputSource } from "../input/commands";
import { positionOf } from "../stimulus/ssvep";

/**
 * Raw evidence about what the user might want. Signals are not commands:
 * the Intent Engine decides whether they amount to one.
 */
export type BrainSignal =
  /** WHERE the user is looking, in normalised (0-1) screen coordinates. */
  | { kind: "gaze"; x: number; y: number; confidence: number }
  /**
   * WHICH flickering target the visual cortex is following. A decoder names
   * the target, or only the frequency it found; an empty `target` means the
   * frequency has not been matched to a slot (yet).
   */
  | { kind: "ssvep"; target: string; confidence: number; frequency?: number };

export type BrainSignalKind = BrainSignal["kind"];

/**
 * What kind of interaction a signal belongs to. Each mode has its own policy,
 * so "pick a tile", "pick an action for the selected entity" and "confirm
 * something destructive" can weigh the same SSVEP detection differently.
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
  ssvepThreshold: number;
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
 * Turns signals into decisions. Swap the policy to change how gaze, SSVEP and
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

/**
 * Validates an untrusted `{ "signal": "gaze" | "ssvep", ... }` message.
 *
 * An SSVEP detection may say what it found in three ways: the `target` id,
 * the slot's `position` ("N", "W", "S", "E" or 1-4), or the `frequency` in
 * Hz, which is matched to a slot by whoever knows the current frequencies.
 */
export function parseSignal(value: unknown): BrainSignal | null {
  if (!isRecord(value)) return null;
  if (value.signal === "gaze") {
    if (typeof value.x !== "number" || typeof value.y !== "number") return null;
    return { kind: "gaze", x: unit(value.x, 0), y: unit(value.y, 0), confidence: unit(value.confidence, 1) };
  }
  if (value.signal === "ssvep") {
    const confidence = unit(value.confidence, 1);
    if (typeof value.target === "string" && value.target.length > 0) return { kind: "ssvep", target: value.target, confidence };
    const position = positionOf(value.position);
    if (position !== null) return { kind: "ssvep", target: slotId(position), confidence };
    if (typeof value.frequency === "number" && Number.isFinite(value.frequency) && value.frequency > 0) {
      return { kind: "ssvep", target: "", confidence, frequency: value.frequency };
    }
    return null;
  }
  return null;
}
