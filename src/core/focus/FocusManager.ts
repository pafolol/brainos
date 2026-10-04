import type { Direction } from "../input/commands";
import { useFocusStore } from "./focusStore";
import { contains, distanceToRect, findNext } from "./spatial";
import type { FocusTarget, FocusTargetOptions, GazePoint, Rect } from "./types";

const STIMULUS_ATTRIBUTE = "data-stimulated";
const STIMULUS_LEVEL = "--flicker";
const SELECT_FEEDBACK_MS = 220;

export interface TargetSnapshot {
  id: string;
  scope: string;
  /** Viewport-normalised (0-1) rectangle. */
  rect: Rect;
  actions: string[];
}

function rectOf(element: HTMLElement): Rect | null {
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/**
 * Registry of focus targets plus the logic that moves between them.
 *
 * Owns no React state: components register through `useFocusable`, and read
 * the resulting focus/hover/gaze/stimulus state from `useFocusStore`.
 */
export class FocusManager {
  private targets = new Map<string, FocusTarget>();
  /** Last focused target per scope, restored when the scope returns. */
  private remembered = new Map<string, string>();
  private ensureScheduled = false;
  private selectTimer: ReturnType<typeof setTimeout> | undefined;

  // ---- registry -----------------------------------------------------------

  register(options: FocusTargetOptions): () => void {
    // Explicit defaults: callers routinely pass `undefined` for optional fields.
    const target: FocusTarget = {
      ...options,
      priority: options.priority ?? 0,
      disabled: options.disabled ?? false,
      actions: options.actions ?? (options.onSelect ? ["select"] : []),
    };
    this.targets.set(target.id, target);
    this.touch();
    return () => {
      // A re-render may have replaced this registration with a newer one.
      if (this.targets.get(target.id) !== target) return;
      target.element.removeAttribute(STIMULUS_ATTRIBUTE);
      this.targets.delete(target.id);
      this.touch();
    };
  }

  get(id: string): FocusTarget | undefined {
    return this.targets.get(id);
  }

  has(id: string): boolean {
    return this.targets.has(id);
  }

  getRect(id: string): Rect | null {
    const target = this.targets.get(id);
    return target ? rectOf(target.element) : null;
  }

  /** Enabled targets of a scope (default: the active one). */
  targetsInScope(scope = useFocusStore.getState().scope): FocusTarget[] {
    return [...this.targets.values()].filter((t) => t.scope === scope && !t.disabled);
  }

  snapshot(): TargetSnapshot[] {
    const { innerWidth: w, innerHeight: h } = window;
    const result: TargetSnapshot[] = [];
    for (const target of this.targetsInScope()) {
      const rect = rectOf(target.element);
      if (!rect) continue;
      result.push({
        id: target.id,
        scope: target.scope,
        actions: target.actions,
        rect: { left: rect.left / w, top: rect.top / h, width: rect.width / w, height: rect.height / h },
      });
    }
    return result;
  }

  // ---- scope --------------------------------------------------------------

  get scope(): string {
    return useFocusStore.getState().scope;
  }

  setScope(scope: string): void {
    const state = useFocusStore.getState();
    if (state.scope === scope) return;
    // Stimulus and gaze belong to the screen that is leaving.
    this.clearStimulus();
    useFocusStore.setState({ scope, focusedId: null, gazeTargetId: null, hoveredId: null });
    this.ensureFocus();
  }

  // ---- focus --------------------------------------------------------------

  get focusedId(): string | null {
    return useFocusStore.getState().focusedId;
  }

  focus(id: string): boolean {
    const target = this.targets.get(id);
    if (!target || target.disabled || target.scope !== this.scope) return false;
    if (this.focusedId !== id) {
      useFocusStore.setState({ focusedId: id });
      target.element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
    this.remembered.set(target.scope, id);
    return true;
  }

  move(direction: Direction): boolean {
    const current = this.focusedId ? this.targets.get(this.focusedId) : undefined;
    const from = current ? rectOf(current.element) : null;
    if (!current || !from) return this.ensureFocus();

    const candidates = [];
    for (const target of this.targetsInScope()) {
      if (target.id === current.id) continue;
      const rect = rectOf(target.element);
      if (rect) candidates.push({ id: target.id, rect });
    }
    const next = findNext(from, candidates, direction);
    return next ? this.focus(next) : false;
  }

  /** Runs the focused (or given) target's select action. */
  activate(id: string | null = this.focusedId): boolean {
    const target = id ? this.targets.get(id) : undefined;
    if (!target || target.disabled || !target.onSelect || target.scope !== this.scope) return false;
    useFocusStore.setState({ selectedId: target.id });
    clearTimeout(this.selectTimer);
    this.selectTimer = setTimeout(() => useFocusStore.setState({ selectedId: null }), SELECT_FEEDBACK_MS);
    target.onSelect();
    return true;
  }

  /** Chooses what a scope focuses the next time it becomes active. */
  remember(scope: string, id: string): void {
    this.remembered.set(scope, id);
  }

  focusedAcceptsText(): boolean {
    const target = this.focusedId ? this.targets.get(this.focusedId) : undefined;
    return Boolean(target?.onText);
  }

  sendText(value: string): boolean {
    const target = this.focusedId ? this.targets.get(this.focusedId) : undefined;
    if (!target?.onText) return false;
    target.onText(value);
    return true;
  }

  /**
   * Makes sure the active scope has a valid focused target: the remembered
   * one if it still exists, otherwise the highest-priority, top-left-most.
   */
  ensureFocus = (): boolean => {
    const { focusedId, scope } = useFocusStore.getState();
    const current = focusedId ? this.targets.get(focusedId) : undefined;
    if (current && current.scope === scope && !current.disabled) return true;

    const remembered = this.remembered.get(scope);
    if (remembered && this.focus(remembered)) return true;

    const fallback = this.defaultTarget(scope);
    if (fallback) return this.focus(fallback.id);
    if (focusedId !== null) useFocusStore.setState({ focusedId: null });
    return false;
  };

  private defaultTarget(scope: string): FocusTarget | undefined {
    let best: FocusTarget | undefined;
    let bestRect: Rect | null = null;
    for (const target of this.targetsInScope(scope)) {
      const rect = rectOf(target.element);
      if (!rect) continue;
      const better =
        !best ||
        !bestRect ||
        target.priority > best.priority ||
        (target.priority === best.priority &&
          (rect.top < bestRect.top - 4 || (Math.abs(rect.top - bestRect.top) <= 4 && rect.left < bestRect.left)));
      if (better) {
        best = target;
        bestRect = rect;
      }
    }
    return best;
  }

  /** Registry changed: bump the revision and repair focus after layout. */
  private touch(): void {
    useFocusStore.setState((s) => ({ revision: s.revision + 1 }));
    if (this.ensureScheduled) return;
    this.ensureScheduled = true;
    requestAnimationFrame(() => {
      this.ensureScheduled = false;
      this.ensureFocus();
    });
  }

  // ---- hover / gaze -------------------------------------------------------

  setHovered(id: string | null): void {
    if (useFocusStore.getState().hoveredId !== id) useFocusStore.setState({ hoveredId: id });
  }

  /** The target under a viewport point, or the nearest one within `tolerance` px. */
  targetAt(x: number, y: number, tolerance = 0): string | null {
    let nearest: string | null = null;
    let nearestDistance = Infinity;
    let inside: string | null = null;
    let insideArea = Infinity;
    for (const target of this.targetsInScope()) {
      const rect = rectOf(target.element);
      if (!rect) continue;
      if (contains(rect, x, y)) {
        // Targets can overlap (a small object in front of a large one); the
        // smallest one under the point is the one being looked at.
        const area = rect.width * rect.height;
        if (area < insideArea) {
          inside = target.id;
          insideArea = area;
        }
        continue;
      }
      const distance = distanceToRect(rect, x, y);
      if (distance <= tolerance && distance < nearestDistance) {
        nearest = target.id;
        nearestDistance = distance;
      }
    }
    return inside ?? nearest;
  }

  setGaze(point: GazePoint | null, targetId: string | null): void {
    useFocusStore.setState({ gazePoint: point, gazeTargetId: targetId });
  }

  // ---- stimulus -----------------------------------------------------------

  /**
   * Sets how bright a target's stimulus is right now (0 to 1), without
   * touching focus or selection.
   *
   * Brightness is written straight to the DOM so that, called from a
   * `requestAnimationFrame` callback, it lands on that exact frame; the
   * store update that follows is only for observers, and only happens when
   * a target starts or stops being a stimulus.
   */
  setStimulus(id: string, active: boolean, level = 1): void {
    const target = this.targets.get(id);
    if (!target) return;
    if (active) {
      target.element.style.setProperty(STIMULUS_LEVEL, level.toFixed(3));
      if (!target.element.hasAttribute(STIMULUS_ATTRIBUTE)) target.element.setAttribute(STIMULUS_ATTRIBUTE, "true");
    } else if (target.element.hasAttribute(STIMULUS_ATTRIBUTE)) {
      target.element.removeAttribute(STIMULUS_ATTRIBUTE);
      target.element.style.removeProperty(STIMULUS_LEVEL);
    }

    const { stimulatedIds } = useFocusStore.getState();
    const has = stimulatedIds.includes(id);
    if (active && !has) useFocusStore.setState({ stimulatedIds: [...stimulatedIds, id] });
    else if (!active && has) useFocusStore.setState({ stimulatedIds: stimulatedIds.filter((s) => s !== id) });
  }

  clearStimulus(): void {
    for (const id of useFocusStore.getState().stimulatedIds) {
      this.targets.get(id)?.element.removeAttribute(STIMULUS_ATTRIBUTE);
    }
    if (useFocusStore.getState().stimulatedIds.length > 0) useFocusStore.setState({ stimulatedIds: [] });
  }
}

export const focusManager = new FocusManager();
