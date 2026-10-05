import type { SearchResult } from "../../core/modules/types";
import { matches } from "../../core/search/match";
import type { ReminderList, ReminderTask } from "./reminders/model";

const DAY = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });

function day(dateKey: string): string {
  const [year, month, date] = dateKey.split("-").map(Number);
  return DAY.format(new Date(year, month - 1, date));
}

/** Tasks whose title fits the words, on any day and in any list. */
export function searchReminders(
  tasks: ReminderTask[],
  lists: ReminderList[],
  query: string,
  open: (task: ReminderTask) => void,
): SearchResult[] {
  return tasks
    .filter((task) => matches(query, task.title))
    .map((task) => ({
      id: task.id,
      title: task.title,
      detail: [lists.find((list) => list.id === task.listId)?.name, day(task.date)].filter(Boolean).join(" · "),
      open: () => open(task),
    }));
}
