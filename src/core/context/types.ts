/**
 * Contextual actions: the small set of things the user can do right now,
 * given the module they are in, the entity they have selected, and the
 * state that entity (or the module) is in.
 *
 *   module + entity + state -> ContextRegistry -> ActionContext -> slots
 *
 * Nothing here knows how the entity was selected or how an action will be
 * chosen. Keyboard, mouse, gaze and SSVEP all arrive as focus changes and
 * commands; this layer only decides what is on offer.
 */

export interface ContextAction {
  /** Stable within its context, e.g. `undo`. */
  id: string;
  label: string;
  /** Name of an icon from the action icon set (see ContextActionBar). */
  icon?: string;
  description?: string;
  /** Destructive: the user is asked to confirm before it runs. */
  danger?: boolean;
  disabled?: boolean;
  /**
   * The way out of this situation (cancel, dismiss, leave). It is always
   * shown on the last slot, so "no" and "back" are in one place everywhere.
   */
  exit?: boolean;
  execute: () => void | Promise<void>;
}

export interface ActionContext {
  /** Identifies the situation, e.g. `code.agent.tests_failed`. */
  id: string;
  /** What the actions apply to, in the user's words. */
  label?: string;
  detail?: string;
  actions: ContextAction[];
  /**
   * Extras for the screen as a whole (suggestions), not a statement about
   * what is happening: a selected entity's own activation goes ahead of them.
   */
  supplementary?: true;
}

export interface ContextInput {
  /** Active focus scope: `home` or `module:<id>`. */
  scope: string;
  moduleId: string | null;
  /** The focus target currently selected as the thing to act on. */
  entityId: string | null;
}

/**
 * A source of contexts. Modules register providers for their own scope; the
 * shell never contains module-specific action logic.
 */
export interface ContextProvider {
  id: string;
  /** Only consulted while this focus scope is active. */
  scope: string;
  /** Higher is asked first; the first provider to return a context wins. */
  priority?: number;
  resolve(input: ContextInput): ActionContext | null;
}

/**
 * How many actions are shown at once. Four is the SSVEP control
 * surface; contexts may hold any number and are paged to fit.
 *
 * The slots keep their roles in every situation, because the markers carry
 * no text and position is all there is to learn: the first is the main
 * action, the second the alternative, the third the next one or More, and
 * the last is the way out.
 */
export const SLOT_COUNT = 4;

const SLOT_PREFIX = "context-action-";

/** Focus-target id of a visible action slot (1-based), e.g. `context-action-2`. */
export function slotId(position: number): string {
  return `${SLOT_PREFIX}${position}`;
}

export function isSlotId(id: string | null | undefined): boolean {
  return Boolean(id?.startsWith(SLOT_PREFIX));
}

/** 1-based slot position, or null if `id` is not a slot. */
export function slotPosition(id: string): number | null {
  if (!id.startsWith(SLOT_PREFIX)) return null;
  const position = Number(id.slice(SLOT_PREFIX.length));
  return Number.isInteger(position) && position >= 1 ? position : null;
}

/** What one visible slot currently holds. */
export interface ActionSlot {
  /** 1-based. */
  position: number;
  id: string;
  action: ContextAction | null;
}
