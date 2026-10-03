import type { BrainSignal, IntentContext, IntentDecision, IntentPolicy, InteractionMode } from "./types";

type P300 = Extract<BrainSignal, { kind: "p300" }>;

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function reject(signal: P300, reason: string): IntentDecision {
  return { accepted: false, reason, confidence: signal.confidence, commands: [], source: "p300" };
}

/** Checks every P300 policy shares: BCI on, confidence above the bar. */
function gate(signal: P300, context: IntentContext, threshold: number): IntentDecision | null {
  if (!context.config.bciEnabled) return reject(signal, "BCI input is switched off");
  if (signal.confidence < threshold) {
    return reject(signal, `Confidence ${pct(signal.confidence)} is below ${pct(threshold)}`);
  }
  return null;
}

/**
 * Moving around: a confident P300 on a target means "go there and activate
 * it", optionally only when gaze agrees. Gaze alone never selects.
 */
export class NavigationPolicy implements IntentPolicy {
  evaluate(signal: BrainSignal, context: IntentContext): IntentDecision | null {
    if (signal.kind !== "p300") return null;
    const { config } = context;
    if (!config.bciEnabled) return reject(signal, "BCI input is switched off");
    if (!context.targetExists(signal.target)) return reject(signal, `"${signal.target}" is not on screen`);
    const blocked = gate(signal, context, config.p300Threshold);
    if (blocked) return blocked;
    if (config.requireGazeAgreement && context.gazeTargetId !== signal.target) {
      return reject(
        signal,
        context.gazeTargetId ? `Gaze is on "${context.gazeTargetId}" instead` : "No gaze on that target",
      );
    }
    return {
      accepted: true,
      reason: context.gazeTargetId === signal.target ? "P300 and gaze agree" : "P300 above threshold",
      confidence: signal.confidence,
      commands: [{ type: "FOCUS", target: signal.target }, { type: "SELECT" }],
      source: "p300",
    };
  }
}

/** The original name of the navigation policy. */
export const ThresholdPolicy = NavigationPolicy;

/**
 * Choosing an action for the selected entity: gaze (or focus) already said
 * WHAT, the P300 says WHICH action. The slot is activated in place, so the
 * entity keeps the user's focus and gaze.
 *
 * This is the hybrid gaze + P300 model: gaze agreement is not demanded on the
 * slot itself, because the eyes are expected to be on the flashing action
 * bar, not on the entity.
 */
export class ContextMenuPolicy implements IntentPolicy {
  /** Lets a stricter policy reuse the logic with a higher bar. */
  constructor(private minimumConfidence = 0) {}

  evaluate(signal: BrainSignal, context: IntentContext): IntentDecision | null {
    if (signal.kind !== "p300") return null;
    const slot = context.interaction.slot;
    if (!slot) return reject(signal, `"${signal.target}" is not an action slot`);
    const threshold = Math.max(context.config.p300Threshold, this.minimumConfidence);
    const blocked = gate(signal, context, threshold);
    if (blocked) return blocked;
    if (slot.label === null) return reject(signal, `Action slot ${slot.position} is empty`);
    if (slot.disabled) return reject(signal, `"${slot.label}" is not available right now`);
    return {
      accepted: true,
      reason: slot.entityLabel ? `P300 chose "${slot.label}" for ${slot.entityLabel}` : `P300 chose "${slot.label}"`,
      confidence: signal.confidence,
      commands: [{ type: "ACTIVATE", target: signal.target }],
      source: "p300",
    };
  }
}

/** Confirming something destructive takes a stronger signal than choosing it. */
export class ConfirmationPolicy extends ContextMenuPolicy {
  constructor(minimumConfidence = 0.8) {
    super(minimumConfidence);
  }
}

/**
 * Text entry from a P300 speller: a detection on a key target becomes a TEXT
 * command. Key targets are focus targets whose id is `key:<text>`; the
 * on-screen keyboard that registers them does not exist yet.
 */
export class KeyboardPolicy implements IntentPolicy {
  static readonly PREFIX = "key:";

  evaluate(signal: BrainSignal, context: IntentContext): IntentDecision | null {
    if (signal.kind !== "p300") return null;
    const blocked = gate(signal, context, context.config.p300Threshold);
    if (blocked) return blocked;
    const value = signal.target.slice(KeyboardPolicy.PREFIX.length);
    return {
      accepted: true,
      reason: `P300 typed "${value === "\b" ? "backspace" : value}"`,
      confidence: signal.confidence,
      commands: [{ type: "TEXT", value }],
      source: "p300",
    };
  }
}

export function defaultPolicies(): Record<InteractionMode, IntentPolicy> {
  return {
    navigation: new NavigationPolicy(),
    "context-menu": new ContextMenuPolicy(),
    confirmation: new ConfirmationPolicy(),
    keyboard: new KeyboardPolicy(),
  };
}
