import type { Move } from "../../../core/suggest/types";
import type { ReminderList, ReminderTask } from "./model";

/** How many of a day's tasks the suggestions are told about. */
const LISTED = 30;

const realDate = (text: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[3]);
};

/** The day's tasks, for the suggestion model. */
export function tasksSituation(date: string, lists: ReminderList[], tasks: ReminderTask[], listId: string): string {
  const today = tasks.filter((task) => task.date === date).slice(0, LISTED);
  const listName = (id: string) => lists.find((list) => list.id === id)?.name ?? "no list";
  return [
    "Module: BrainOS Reminders, the list of tasks for one day. The interface is in Spanish.",
    `Day shown: ${date}. Lists: ${lists.map((list) => list.name).join(", ")}. New tasks go to: ${listName(listId)}.`,
    today.length
      ? `Tasks that day: ${today.map((task) => `${task.id} "${task.title}" (${listName(task.listId)}, ${task.completed ? "done" : "not done"})`).join("; ")}`
      : "No tasks that day yet.",
    "Suggest what helps most now: a useful, concrete new task that fits the lists and the day, ticking one that is likely done, or another day worth looking at. Write labels and task titles in natural Spanish.",
  ].join("\n");
}

export interface TaskOps {
  add(title: string): void;
  toggle(id: string): void;
  goTo(date: string): void;
}

/** Adding, ticking and changing day only: nothing a suggestion does deletes or renames. */
export function tasksMoves(tasks: ReminderTask[], ops: TaskOps): Move[] {
  return [
    {
      id: "add_task",
      describe: "adds a task to the day shown; arg is its title, a short phrase in Spanish",
      accepts: (arg) => arg.trim().length >= 3 && arg.trim().length <= 80,
      run: (arg) => ops.add(arg.trim().replace(/\s+/g, " ")),
    },
    {
      id: "toggle_task",
      describe: "ticks a task as done, or unticks it; arg is its id exactly as listed",
      accepts: (arg) => tasks.some((task) => task.id === arg),
      run: ops.toggle,
    },
    {
      id: "go_to_day",
      describe: "shows another day; arg is the date as YYYY-MM-DD",
      accepts: realDate,
      run: ops.goTo,
    },
  ];
}
