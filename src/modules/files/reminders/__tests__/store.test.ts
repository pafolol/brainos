import { describe, expect, it } from "vitest";
import type { StateStorage } from "zustand/middleware";
import { createRemindersStore } from "../store";
import { DEFAULT_LISTS, listIdeasSituation, parseListIdeas, shiftDate, tasksForDateAndList, type ReminderTask } from "../model";

function testStorage(): StateStorage {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

describe("reminders store", () => {
  it("starts with separate default lists and no invented tasks", () => {
    const store = createRemindersStore(testStorage());
    expect(store.getState().lists.map((list) => list.name)).toEqual(["Mercado", "Ropa", "Compras", "Trabajo", "Personal", "Casa", "General"]);
    expect(store.getState().tasks).toEqual([]);
  });

  it("keeps task date, time, list, category and completion as separate fields", () => {
    const store = createRemindersStore(testStorage());
    const listId = DEFAULT_LISTS[0].id;
    const id = store.getState().addTask({
      title: "  Comprar leche  ",
      date: "2026-10-04",
      time: "18:00",
      listId,
      category: "Compras",
    });

    expect(store.getState().tasks[0]).toMatchObject({ id, title: "Comprar leche", date: "2026-10-04", time: "18:00", listId, category: "Compras", completed: false });
    store.getState().toggleTask(id);
    expect(store.getState().tasks[0].completed).toBe(true);
    expect(tasksForDateAndList(store.getState().tasks, "2026-10-04", listId)).toHaveLength(1);
    expect(tasksForDateAndList(store.getState().tasks, "2026-10-05", listId)).toHaveLength(0);
  });

  it("adds and selects a new list but rejects empty or duplicate names", () => {
    const store = createRemindersStore(testStorage());
    expect(store.getState().addList("  ")).toBeNull();
    expect(store.getState().addList(" mercado ")).toBeNull();
    const id = store.getState().addList("Viajes");
    expect(id).toBeTruthy();
    expect(store.getState().lists[store.getState().lists.length - 1]).toEqual({ id, name: "Viajes" });
    expect(store.getState().selectedListId).toBe(id);
  });

  it("persists lists and tasks across store instances", () => {
    const storage = testStorage();
    const first = createRemindersStore(storage);
    const id = first.getState().addTask({ title: "Huevos", date: "2026-10-04", listId: DEFAULT_LISTS[0].id, category: "Compras" });
    first.getState().selectDate("2026-10-05");
    const restarted = createRemindersStore(storage);
    expect(restarted.getState().tasks).toHaveLength(1);
    expect(restarted.getState().tasks[0].id).toBe(id);
    expect(restarted.getState().selectedDate).toBe("2026-10-05");
  });

  it("deletes only the selected task and retains other list items", () => {
    const store = createRemindersStore(testStorage());
    const add = (title: string) => store.getState().addTask({ title, date: "2026-10-04", listId: DEFAULT_LISTS[0].id, category: "Compras" });
    const removed = add("Leche");
    const kept = add("Café");
    store.getState().deleteTask(removed);
    expect(store.getState().tasks.map((task: ReminderTask) => task.id)).toEqual([kept]);
  });
});

describe("calendar date helpers", () => {
  it("moves dates across month, year and leap-day boundaries", () => {
    expect(shiftDate("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDate("2024-02-28", 1)).toBe("2024-02-29");
  });
});

describe("AI ideas for lists", () => {
  it("accepts short task ideas for every exact list without confusing them with list names", () => {
    const lists = DEFAULT_LISTS.slice(0, 2);
    const ideas = parseListIdeas(
      JSON.stringify({
        ideas: [
          { listId: lists[0].id, tasks: ["Separar colores", "Lavar ropa", "Lavar ropa"] },
          { listId: lists[1].id, tasks: ["Comprar leche", "Comprar fruta"] },
        ],
      }),
      lists,
    );

    expect(ideas).toEqual({
      [lists[0].id]: ["Separar colores", "Lavar ropa"],
      [lists[1].id]: ["Comprar leche", "Comprar fruta"],
    });
  });

  it("rejects incomplete results and ignores ideas that name a different list", () => {
    const lists = DEFAULT_LISTS.slice(0, 2);
    expect(parseListIdeas(JSON.stringify({ ideas: [{ listId: lists[0].id, tasks: ["Lavar ropa"] }] }), lists)).toBeNull();
    expect(
      parseListIdeas(
        JSON.stringify({ ideas: lists.map((list) => ({ listId: list.id, tasks: ["Idea válida"] })).concat([{ listId: "unknown", tasks: ["Idea ajena"] }]) }),
        lists,
      ),
    ).toEqual({ [lists[0].id]: ["Idea válida"], [lists[1].id]: ["Idea válida"] });
  });

  it("tells the model that each list needs separate, Spanish task ideas", () => {
    const situation = listIdeasSituation(DEFAULT_LISTS.slice(0, 1));
    expect(situation).toContain("natural Spanish");
    expect(situation).toContain(DEFAULT_LISTS[0].id);
    expect(situation).toContain('"ideas"');
  });
});
