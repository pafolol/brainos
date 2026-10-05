export const REMINDER_CATEGORIES = ["Compras", "Trabajo", "Casa", "Personal", "Otro"] as const;

export type ReminderCategory = (typeof REMINDER_CATEGORIES)[number];

export interface ReminderList {
  id: string;
  name: string;
}

export interface ReminderTask {
  id: string;
  title: string;
  date: string;
  listId: string;
  category: ReminderCategory;
  completed: boolean;
}

export type IdeasByList = Record<string, string[]>;

export const DEFAULT_LISTS: ReminderList[] = ["Compras", "Tareas", "General"].map(
  (name) => ({ id: `list-${name.toLocaleLowerCase("es")}`, name }),
);

export function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function todayKey(): string {
  return localDateKey(new Date());
}

export function shiftDate(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day + days);
  return localDateKey(date);
}

export function tasksForDateAndList(tasks: ReminderTask[], date: string, listId: string): ReminderTask[] {
  return tasks.filter((task) => task.date === date && task.listId === listId);
}

export function tasksForDate(tasks: ReminderTask[], date: string): ReminderTask[] {
  return tasks.filter((task) => task.date === date);
}

/** Accepts only a complete, bounded set of suggestions for the lists on screen. */
export function parseListIdeas(argument: string, lists: ReminderList[]): IdeasByList | null {
  try {
    const payload = JSON.parse(argument) as { ideas?: unknown };
    if (!Array.isArray(payload.ideas)) return null;

    const allowed = new Set(lists.map((list) => list.id));
    const ideas: IdeasByList = {};
    for (const raw of payload.ideas) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as { listId?: unknown; tasks?: unknown };
      if (typeof item.listId !== "string" || !allowed.has(item.listId) || !Array.isArray(item.tasks)) continue;
      const titles = item.tasks
        .filter((title): title is string => typeof title === "string")
        .map((title) => title.trim().replace(/\s+/g, " "))
        .filter((title) => title.length >= 3 && title.length <= 80)
        .filter((title, index, all) => all.findIndex((other) => other.toLocaleLowerCase("es") === title.toLocaleLowerCase("es")) === index)
        .slice(0, 3);
      if (titles.length) ideas[item.listId] = titles;
    }

    return lists.length > 0 && lists.every((list) => ideas[list.id]?.length) ? ideas : null;
  } catch {
    return null;
  }
}

export function listIdeasSituation(lists: ReminderList[]): string {
  const choices = lists.map((list) => `- ${list.id}: ${list.name}`).join("\n");
  return [
    "Module: BrainOS Reminders. Suggest useful, concrete, short task ideas for every list below.",
    "The list names are categories for organizing tasks, not tasks themselves. Write each task in natural Spanish, without repeating the list name as a heading.",
    "For each exact list id, provide 2 or 3 different actions. For example, a clothing list can suggest laundry care or planning an outfit; invent fitting ideas for the other lists too.",
    'Return one suggestion whose arg is valid compact JSON in this exact shape: {"ideas":[{"listId":"exact-id","tasks":["task idea","task idea"]}]}. Include every listed id exactly once. Do not include markdown.',
    "Lists:",
    choices,
  ].join("\n");
}

export function makeReminderId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `reminder-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
