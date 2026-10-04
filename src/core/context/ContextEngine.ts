import type { ContextRegistry } from "./ContextRegistry";
import {
  SLOT_COUNT,
  isSlotId,
  slotId,
  type ActionContext,
  type ActionSlot,
  type ContextAction,
} from "./types";

export interface ContextState {
  scope: string;
  moduleId: string | null;
  /** The thing actions apply to. Sticky: it survives focus moving onto a slot. */
  entityId: string | null;
  context: ActionContext | null;
  /** True while the user is being asked to confirm a destructive action. */
  confirming: boolean;
  slots: ActionSlot[];
  page: number;
  pageCount: number;
  /** Id of the action currently running, for progress feedback. */
  runningActionId: string | null;
}

export interface ContextEngineOptions {
  registry: ContextRegistry;
  /**
   * How long focus or gaze must rest on a target before it becomes the
   * entity. Without this, travelling from an entity to the action bar would
   * re-target everything passed on the way (the "Midas touch" problem).
   */
  dwellMs?: number;
  slotCount?: number;
  /**
   * What can be done with an entity that no provider has actions for, or
   * only supplementary ones: its
   * name and the one action of activating it. With this, selecting anything
   * on any screen leads somewhere, whether or not its module thought of it.
   * Null for things that cannot be activated.
   */
  entityFallback?: (entityId: string) => { label: string; action: ContextAction } | null;
  /**
   * The way out the shell itself offers (leaving the module), for situations
   * that name none of their own. Null where there is nowhere to go back to.
   */
  exit?: (input: { scope: string; moduleId: string | null; entityId: string | null }) => ContextAction | null;
  onError?: (action: ContextAction, error: unknown) => void;
  onExecuted?: (action: ContextAction, context: ActionContext) => void;
}

type Listener = (state: ContextState) => void;

/**
 * Splits actions into pages of the slots left for them (all but the way
 * out); pages after the first are reached with MORE.
 */
export function paginate(actions: ContextAction[], slotCount: number): ContextAction[][] {
  if (actions.length <= slotCount) return [actions];
  const perPage = slotCount - 1; // the last of them is MORE
  const pages: ContextAction[][] = [];
  for (let i = 0; i < actions.length; i += perPage) pages.push(actions.slice(i, i + perPage));
  return pages;
}

/**
 * Tracks the current entity, resolves its context, lays the actions out in
 * slots and executes them. Framework-free: the shell renders `state.slots`
 * as focus targets and calls `executeSlot`.
 */
export class ContextEngine {
  private state: ContextState;
  private listeners = new Set<Listener>();
  private dwellTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingEntity: string | null = null;
  /** A context that temporarily replaces the resolved one (confirmation). */
  private override: ActionContext | null = null;
  /** Everything visible about the current state, to tell real changes apart. */
  private signature = "";
  private readonly registry: ContextRegistry;
  private readonly dwellMs: number;
  private readonly slotCount: number;

  constructor(private options: ContextEngineOptions) {
    this.registry = options.registry;
    this.dwellMs = options.dwellMs ?? 280;
    this.slotCount = options.slotCount ?? SLOT_COUNT;
    this.state = {
      scope: "home",
      moduleId: null,
      entityId: null,
      context: null,
      confirming: false,
      slots: this.emptySlots(),
      page: 0,
      pageCount: 1,
      runningActionId: null,
    };
    this.registry.subscribe(() => this.refresh());
  }

  getState = (): ContextState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The screen changed; the old entity no longer exists. */
  setScope(scope: string, moduleId: string | null): void {
    if (scope === this.state.scope && moduleId === this.state.moduleId) return;
    clearTimeout(this.dwellTimer);
    this.pendingEntity = null;
    this.override = null;
    this.update({ scope, moduleId, entityId: null, page: 0 });
  }

  /**
   * Focus or gaze landed on a target. It becomes the entity once it has held
   * for the dwell time. Action slots are never entities.
   */
  considerEntity(targetId: string | null): void {
    if (!targetId || isSlotId(targetId)) {
      // Leaving for the action bar (or nowhere): keep the current entity.
      clearTimeout(this.dwellTimer);
      this.pendingEntity = null;
      return;
    }
    if (targetId === this.state.entityId) {
      clearTimeout(this.dwellTimer);
      this.pendingEntity = null;
      return;
    }
    if (targetId === this.pendingEntity) return;
    this.pendingEntity = targetId;
    clearTimeout(this.dwellTimer);
    if (this.dwellMs <= 0) this.setEntity(targetId);
    else this.dwellTimer = setTimeout(() => this.setEntity(targetId), this.dwellMs);
  }

  /** Selects an entity immediately (an explicit choice, e.g. SELECT on it). */
  setEntity(targetId: string | null): void {
    clearTimeout(this.dwellTimer);
    this.pendingEntity = null;
    if (targetId === this.state.entityId) return;
    this.override = null;
    this.update({ entityId: targetId, page: 0 });
  }

  /** Re-asks the providers; call when module state changed. */
  refresh(): void {
    this.update({});
  }

  /** Runs whatever the given slot (1-based) currently holds. */
  async executeSlot(position: number): Promise<boolean> {
    const action = this.state.slots[position - 1]?.action;
    return action ? this.execute(action) : false;
  }

  async execute(action: ContextAction): Promise<boolean> {
    const context = this.state.context;
    if (!context || action.disabled || this.state.runningActionId) return false;

    if (action.danger && !this.state.confirming) {
      this.override = this.confirmationFor(action, context);
      this.update({ page: 0 });
      return true;
    }

    this.override = null;
    this.update({ runningActionId: action.id, page: this.state.confirming ? 0 : this.state.page });
    try {
      await action.execute();
      this.options.onExecuted?.(action, context);
      return true;
    } catch (error) {
      this.options.onError?.(action, error);
      return false;
    } finally {
      this.update({ runningActionId: null });
    }
  }

  private confirmationFor(action: ContextAction, context: ActionContext): ActionContext {
    return {
      id: `${context.id}.confirm.${action.id}`,
      label: `${action.label}?`,
      detail: action.description ?? context.label,
      actions: [
        // Same closure, no longer flagged, so confirming runs it for real.
        { ...action, id: "confirm", label: `Yes, ${action.label.toLowerCase()}`, icon: "check", danger: false, exit: false },
        { id: "cancel", label: "Cancel", icon: "x", exit: true, execute: () => undefined },
      ],
    };
  }

  /** The providers' answer, or failing one about the entity itself, the fallback's. */
  private resolve({ scope, moduleId, entityId }: ContextState): ActionContext | null {
    const resolved = this.registry.resolve({ scope, moduleId, entityId });
    if (!entityId || !this.options.entityFallback) return resolved;
    // A module that answers on purpose (an agent waiting to be allowed) keeps its slots.
    if (resolved && !resolved.supplementary) return resolved;
    const own = this.options.entityFallback(entityId);
    if (!own) return resolved;
    return { id: "entity.activate", label: own.label, actions: [own.action, ...(resolved?.actions ?? [])] };
  }

  private emptySlots(): ActionSlot[] {
    return Array.from({ length: this.slotCount }, (_, index) => ({
      position: index + 1,
      id: slotId(index + 1),
      action: null,
    }));
  }

  private update(patch: Partial<ContextState>): void {
    const next = { ...this.state, ...patch };
    const shellExit = this.options.exit?.(next) ?? null;
    // Something nobody has actions for is selected: the way out is still on offer.
    const resolved =
      this.override ?? this.resolve(next) ?? (next.entityId && shellExit ? { id: "shell.exit", actions: [] } : null);

    // A different situation always starts on its first page.
    if (resolved?.id !== this.state.context?.id && patch.page === undefined) next.page = 0;

    const last = this.slotCount - 1;
    const own = resolved?.actions.find((action) => action.exit) ?? null;
    const pages = paginate(resolved?.actions.filter((action) => action !== own) ?? [], last);
    next.pageCount = pages.length;
    next.page = Math.min(next.page, pages.length - 1);
    const visible = new Array<ContextAction | null>(this.slotCount).fill(null);
    // "Yes" is kept off the first slot, where a habitual look would confirm.
    const lead = this.override ? 1 : 0;
    pages[next.page].forEach((action, index) => {
      visible[index + lead] = action;
    });
    if (pages.length > 1) {
      visible[last - 1] = {
        id: "more",
        label: "More",
        icon: "more",
        description: `Page ${next.page + 1} of ${pages.length}`,
        execute: () => this.update({ page: (this.state.page + 1) % this.state.pageCount }),
      };
    }
    if (resolved) visible[last] = own ?? shellExit;

    next.context = resolved;
    next.confirming = this.override !== null;
    next.slots = this.emptySlots().map((slot, index) => ({ ...slot, action: visible[index] ?? null }));

    // Providers hand back fresh objects every time they are asked. If nothing
    // a user could see has changed, keep the same state object (so observers
    // are not woken, and cannot feed back into another refresh) and only
    // swap in the new closures so a later execute runs current code.
    const signature = this.signatureOf(next);
    if (signature === this.signature) {
      this.state.context = next.context;
      this.state.slots.forEach((slot, index) => {
        slot.action = next.slots[index].action;
      });
      return;
    }
    this.signature = signature;
    this.state = next;
    for (const listener of [...this.listeners]) listener(next);
  }

  private signatureOf(state: ContextState): string {
    return JSON.stringify([
      state.scope,
      state.moduleId,
      state.entityId,
      state.page,
      state.pageCount,
      state.confirming,
      state.runningActionId,
      state.context && [state.context.id, state.context.label, state.context.detail],
      state.slots.map(({ action }) => action && [action.id, action.label, action.icon, action.danger, action.disabled]),
    ]);
  }
}
