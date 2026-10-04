import type { GazePoint } from "../focus/types";
import type { Dispatch } from "../input/InputEngine";
import { defaultPolicies } from "./policies";
import type {
  BrainSignal,
  IntentConfig,
  IntentDecision,
  IntentPolicy,
  IntentRecord,
  Interaction,
  InteractionMode,
} from "./types";

export { NavigationPolicy, ThresholdPolicy } from "./policies";

/** What the Intent Engine needs from the rest of the system. */
export interface IntentEnvironment {
  dispatch: Dispatch;
  getConfig: () => IntentConfig & { gazeEnabled: boolean; gazeSmoothing: number; gazeMinConfidence: number };
  getFocusedId: () => string | null;
  getGazeTargetId: () => string | null;
  targetExists: (id: string) => boolean;
  /** Hit-tests a viewport point against the registered focus targets. */
  targetAt: (x: number, y: number) => string | null;
  setGaze: (point: GazePoint | null, targetId: string | null) => void;
  /** Corrects a gaze point (viewport px) for how the user's aim is off; see `core/gaze/aim.ts`. */
  adjust?: (point: { x: number; y: number }) => { x: number; y: number };
  /**
   * Classifies the interaction a target belongs to (navigation, action
   * slot, confirmation…), which selects the policy. Defaults to navigation.
   */
  getInteraction?: (targetId: string) => Interaction;
}

export type IntentListener = (record: IntentRecord) => void;

/**
 * Sits between raw signals and the Input Engine.
 *
 *   gaze  -> where      (updates gazeTarget, never dispatches)
 *   ssvep -> which      (goes through the policy for the current
 *                        interaction mode; may dispatch commands)
 *
 * It has no React or DOM dependencies; everything it touches is injected.
 */
export class IntentEngine {
  private listeners = new Set<IntentListener>();
  private sequence = 0;
  private smoothed: { x: number; y: number } | null = null;
  private gazeListeners = new Set<(timestamp: number) => void>();
  private policies: Record<InteractionMode, IntentPolicy>;

  constructor(
    private env: IntentEnvironment,
    policies: Partial<Record<InteractionMode, IntentPolicy>> = {},
  ) {
    this.policies = { ...defaultPolicies(), ...policies };
  }

  /** Replaces the policy for one interaction mode (default: navigation). */
  setPolicy(policy: IntentPolicy, mode: InteractionMode = "navigation"): void {
    this.policies[mode] = policy;
  }

  getPolicy(mode: InteractionMode): IntentPolicy {
    return this.policies[mode];
  }

  subscribe(listener: IntentListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Fires for every accepted gaze sample (high frequency; keep handlers light). */
  onGaze(listener: (timestamp: number) => void): () => void {
    this.gazeListeners.add(listener);
    return () => {
      this.gazeListeners.delete(listener);
    };
  }

  signal(signal: BrainSignal): IntentDecision | null {
    if (signal.kind === "gaze") {
      this.handleGaze(signal);
      return null;
    }

    const interaction = this.env.getInteraction?.(signal.target) ?? { mode: "navigation" as const };
    const decision = this.policies[interaction.mode].evaluate(signal, {
      gazeTargetId: this.env.getGazeTargetId(),
      focusedId: this.env.getFocusedId(),
      targetExists: this.env.targetExists,
      config: this.env.getConfig(),
      interaction,
    });
    if (!decision) return null;
    decision.mode = interaction.mode;

    const record: IntentRecord = { id: ++this.sequence, timestamp: performance.now(), signal, decision };
    for (const listener of [...this.listeners]) listener(record);

    if (decision.accepted) {
      for (const command of decision.commands) this.env.dispatch(command, decision.source);
    }
    return decision;
  }

  clearGaze(): void {
    this.smoothed = null;
    this.env.setGaze(null, null);
  }

  private handleGaze(signal: Extract<BrainSignal, { kind: "gaze" }>): void {
    const config = this.env.getConfig();
    if (!config.gazeEnabled || signal.confidence < config.gazeMinConfidence) {
      this.clearGaze();
      return;
    }

    const point = { x: signal.x * window.innerWidth, y: signal.y * window.innerHeight };
    const { x: rawX, y: rawY } = this.env.adjust?.(point) ?? point;
    // Exponential smoothing takes the jitter out of real trackers.
    const keep = this.smoothed ? Math.min(0.95, Math.max(0, config.gazeSmoothing)) : 0;
    const x = this.smoothed ? this.smoothed.x * keep + rawX * (1 - keep) : rawX;
    const y = this.smoothed ? this.smoothed.y * keep + rawY * (1 - keep) : rawY;
    this.smoothed = { x, y };

    this.env.setGaze({ x, y, confidence: signal.confidence }, this.env.targetAt(x, y));
    const now = performance.now();
    for (const listener of this.gazeListeners) listener(now);
  }
}
