import { describe, expect, it } from "vitest";
import type { ReminderTask } from "../reminders/model";
import { searchReminders } from "../search";

const lists = [{ id: "l1", name: "Escuela" }];
const tasks: ReminderTask[] = [
  { id: "t1", title: "Comprar leche", date: "2026-10-04", listId: "l1", category: "Compras", completed: false },
  { id: "t2", title: "Llamar al médico", date: "2026-10-05", listId: "gone", category: "Personal", completed: true },
];

describe("searching reminders", () => {
  it("finds tasks by title on any day, with their list and date", () => {
    const found = searchReminders(tasks, lists, "medico", () => undefined);
    expect(found.map((r) => r.id)).toEqual(["t2"]);
    const [milk] = searchReminders(tasks, lists, "leche", () => undefined);
    expect(milk.title).toBe("Comprar leche");
    expect(milk.detail).toContain("Escuela");
    expect(milk.detail).toContain("4");
  });

  it("opens the task it found", () => {
    const opened: string[] = [];
    searchReminders(tasks, lists, "leche", (task) => opened.push(task.id))[0].open();
    expect(opened).toEqual(["t1"]);
  });
});
