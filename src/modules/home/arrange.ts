/** The most tiles the automatic layout puts in one row. */
const MAX_COLUMNS = 5;

/**
 * The tiles to show, in the user's order. Apps the saved order does not
 * mention (newly installed ones) follow in the registry's order; ids it
 * mentions that no longer exist are ignored.
 */
export function arrange<T extends { id: string }>(modules: T[], order: string[], hidden: string[]): T[] {
  const placed = order.flatMap((id) => modules.find((module) => module.id === id) ?? []);
  return [...placed, ...modules.filter((module) => !order.includes(module.id))].filter(
    (module) => !hidden.includes(module.id),
  );
}

/** The order after `id` takes `target`'s place and the tiles between shift over. */
export function moveTo(ids: string[], id: string, target: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(target);
  if (from < 0 || to < 0) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/**
 * How many tiles go in a row. `chosen` is the user's setting, 0 for
 * automatic: two rows when they fit, like a console shelf; more rows scroll.
 */
export function columnsFor(count: number, chosen: number): number {
  if (chosen > 0) return Math.max(Math.min(chosen, count), 1);
  if (count <= 4) return Math.max(count, 1);
  return Math.min(MAX_COLUMNS, Math.ceil(count / 2));
}
