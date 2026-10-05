import type { BrainSignal, IntentContext, IntentDecision, IntentPolicy, InteractionMode } from "./types";

type Ssvep = Extract<BrainSignal, { kind: "ssvep" }>;

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function reject(signal: Ssvep, reason: string): IntentDecision {
  return { accepted: false, reason, confidence: signal.confidence, commands: [], source: "ssvep" };
}

/** Checks every policy shares: BCI on, confidence above the bar. */
function gate(signal: Ssvep, context: IntentContext, threshold: number): IntentDecision | null {
  if (!context.config.bciEnabled) return reject(signal, "BCI input is switched off");
  if (signal.confidence < threshold) {
    return reject(signal, `Confidence ${pct(signal.confidence)} is below ${pct(threshold)}`);
  }
  return null;
}

/**
 * A detection on something other than an action slot: "go there and activate
 * it", optionally only when gaze agrees. Gaze alone never selects.
 *
 * BrainOS itself only flickers the four action slots, so with its own
 * stimulus this is reached by simulators and by decoders that name a target
 * directly. A frequency that matches no slot ends here too, and is refused.
 */
export class NavigationPolicy implements IntentPolicy {
  evaluate(signal: BrainSignal, context: IntentContext): IntentDecision | null {
    if (signal.kind !== "ssvep") return null;
    const { config } = context;
    if (!config.bciEnabled) return reject(signal, "BCI input is switched off");
    if (!signal.target) return reject(signal, `${signal.frequency ?? "That"} Hz is not the frequency of any action`);
    if (!context.targetExists(signal.target)) return reject(signal, `"${signal.target}" is not on screen`);
    const blocked = gate(signal, context, config.ssvepThreshold);
    if (blocked) return blocked;
    if (config.requireGazeAgreement && context.gazeTargetId !== signal.target) {
      return reject(
        signal,
        context.gazeTargetId ? `Gaze is on "${context.gazeTargetId}" instead` : "No gaze on that target",
      );
    }
    return {
      accepted: true,
      reason: context.gazeTargetId === signal.target ? "SSVEP and gaze agree" : "SSVEP above threshold",
      confidence: signal.confidence,
      commands: [{ type: "FOCUS", target: signal.target }, { type: "SELECT" }],
      source: "ssvep",
    };
  }
}

/** The original name of the navigation policy. */
export const ThresholdPolicy = NavigationPolicy;

/**
 * Choosing an action for the selected entity: gaze (or focus) already said
 * WHAT, the SSVEP says WHICH action. The slot is activated in place, so the
 * entity stays selected.
 *
 * This is the hybrid gaze + SSVEP model. The eyes have to leave the entity
 * for the flickering slot, which is why slots never become the entity, and
 * why agreement with the earlier gaze target is not demanded here.
 */
export class ContextMenuPolicy implements IntentPolicy {
  /** Lets a stricter policy reuse the logic with a higher bar. */
  constructor(private minimumConfidence = 0) {}

  evaluate(signal: BrainSignal, context: IntentContext): IntentDecision | null {
    if (signal.kind !== "ssvep") return null;
    const slot = context.interaction.slot;
    if (!slot) return reject(signal, `"${signal.target}" is not an action slot`);
    const threshold = Math.max(context.config.ssvepThreshold, this.minimumConfidence);
    const blocked = gate(signal, context, threshold);
    if (blocked) return blocked;
    if (slot.label === null) return reject(signal, `Action slot ${slot.position} is empty`);
    if (slot.disabled) return reject(signal, `"${slot.label}" is not available right now`);
    return {
      accepted: true,
      reason: slot.entityLabel ? `SSVEP chose "${slot.label}" for ${slot.entityLabel}` : `SSVEP chose "${slot.label}"`,
      confidence: signal.confidence,
      commands: [{ type: "ACTIVATE", target: signal.target }],
      source: "ssvep",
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
 * Text entry: a detection on a key target becomes a TEXT command. Key
 * targets are focus targets whose id is `key:<text>`, registered by the
 * on-screen keyboard (`components/keyboard/GazeKeyboard.tsx`).
 */
export class KeyboardPolicy implements IntentPolicy {
  static readonly PREFIX = "key:";

  evaluate(signal: BrainSignal, context: IntentContext): IntentDecision | null {
    if (signal.kind !== "ssvep") return null;
    const blocked = gate(signal, context, context.config.ssvepThreshold);
    if (blocked) return blocked;
    const value = signal.target.slice(KeyboardPolicy.PREFIX.length);
    return {
      accepted: true,
      reason: `Typed "${value === "\b" ? "backspace" : value}"`,
      confidence: signal.confidence,
      commands: [{ type: "TEXT", value }],
      source: "ssvep",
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
