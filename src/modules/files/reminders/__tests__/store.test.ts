import { describe, expect, it } from "vitest";
import type { StateStorage } from "zustand/middleware";
import { createRemindersStore } from "../store";
import { DEFAULT_LISTS, listIdeasSituation, parseListIdeas, shiftDate, tasksForDate, tasksForDateAndList, type ReminderTask } from "../model";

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
    expect(store.getState().lists.map((list) => list.name)).toEqual(["Escuela", "Tareas", "General"]);
    expect(store.getState().tasks).toEqual([]);
  });

  it("keeps task date, list, category and completion as separate fields", () => {
    const store = createRemindersStore(testStorage());
    const listId = DEFAULT_LISTS[0].id;
    const id = store.getState().addTask({
      title: "  Comprar leche  ",
      date: "2026-10-04",
      listId,
      category: "Compras",
    });

    expect(store.getState().tasks[0]).toMatchObject({ id, title: "Comprar leche", date: "2026-10-04", listId, category: "Compras", completed: false });
    expect(store.getState().tasks[0]).not.toHaveProperty("time");
    store.getState().toggleTask(id);
    expect(store.getState().tasks[0].completed).toBe(true);
    expect(tasksForDateAndList(store.getState().tasks, "2026-10-04", listId)).toHaveLength(1);
    expect(tasksForDateAndList(store.getState().tasks, "2026-10-05", listId)).toHaveLength(0);
    expect(tasksForDate(store.getState().tasks, "2026-10-04")).toHaveLength(1);
    expect(tasksForDate(store.getState().tasks, "2026-10-05")).toHaveLength(0);
  });

  it("shows tasks for the selected day across all lists", () => {
    const store = createRemindersStore(testStorage());
    const add = (title: string, listId: string) => store.getState().addTask({ title, date: "2026-10-04", listId, category: "Otro" });
    add("Comprar leche", DEFAULT_LISTS[0].id);
    add("Lavar ropa", DEFAULT_LISTS[1].id);
    add("Llamar al dentista", DEFAULT_LISTS[2].id);
    expect(tasksForDate(store.getState().tasks, "2026-10-04").map((task) => task.title)).toEqual([
      "Comprar leche",
      "Lavar ropa",
      "Llamar al dentista",
    ]);
  });

  it("adds and selects a new list but rejects empty or duplicate names", () => {
    const store = createRemindersStore(testStorage());
    expect(store.getState().addList("  ")).toBeNull();
    expect(store.getState().addList(" escuela ")).toBeNull();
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

  it("migrates retired default lists and removes saved task times", () => {
    const storage = testStorage();
    storage.setItem("brainos.reminders", JSON.stringify({
      state: {
        lists: [DEFAULT_LISTS[0], { id: "list-compras", name: "Compras" }, { id: "list-mercado", name: "Mercado" }, { id: "list-ropa", name: "Ropa" }, { id: "list-trabajo", name: "Trabajo" }, { id: "custom", name: "Viajes" }],
        tasks: [
          { id: "old-market", title: "Huevos", date: "2026-10-04", time: "09:30", listId: "list-mercado", category: "Compras", completed: false },
          { id: "old-shopping", title: "Leche", date: "2026-10-04", time: "09:45", listId: "list-compras", category: "Compras", completed: false },
          { id: "old-clothes", title: "Lavar", date: "2026-10-04", time: "10:00", listId: "list-ropa", category: "Ropa", completed: false },
        ],
        selectedDate: "2026-10-04",
        selectedListId: "list-mercado",
        selectedTaskId: null,
      },
      version: 1,
    }));

    const store = createRemindersStore(storage);
    expect(store.getState().lists.map((list) => list.id)).toContain("custom");
    expect(store.getState().lists.map((list) => list.name).slice(0, 3)).toEqual(["Escuela", "Tareas", "General"]);
    expect(store.getState().lists.some((list) => ["list-compras", "list-mercado", "list-ropa"].includes(list.id))).toBe(false);
    expect(store.getState().tasks).toMatchObject([
      { id: "old-market", listId: "list-escuela", category: "Compras" },
      { id: "old-shopping", listId: "list-escuela", category: "Compras" },
      { id: "old-clothes", listId: "list-general", category: "Otro" },
    ]);
    expect(store.getState().tasks[0]).not.toHaveProperty("time");
    expect(store.getState().selectedListId).toBe("list-escuela");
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

describe("renaming", () => {
  it("renames a task, trimmed, and refuses an empty name or an unknown task", () => {
    const store = createRemindersStore(testStorage());
    const id = store.getState().addTask({ title: "Comprar leche", date: "2026-10-04", listId: DEFAULT_LISTS[0].id, category: "Compras" });

    expect(store.getState().renameTask(id, "  Comprar pan  ")).toBe(true);
    expect(store.getState().tasks[0].title).toBe("Comprar pan");
    expect(store.getState().renameTask(id, "   ")).toBe(false);
    expect(store.getState().renameTask("nobody", "Algo")).toBe(false);
    expect(store.getState().tasks[0].title).toBe("Comprar pan");
  });

  it("renames a list, and refuses an empty name or one another list has", () => {
    const store = createRemindersStore(testStorage());
    const [first, second] = store.getState().lists;

    expect(store.getState().renameList(first.id, " Colegio ")).toBe(true);
    expect(store.getState().lists[0]).toEqual({ id: first.id, name: "Colegio" });
    expect(store.getState().renameList(first.id, "")).toBe(false);
    expect(store.getState().renameList(first.id, second.name.toUpperCase())).toBe(false);
    expect(store.getState().renameList("nobody", "Otra")).toBe(false);
    expect(store.getState().lists[0].name).toBe("Colegio");
  });

  it("lets a list keep its own name with different capitals", () => {
    const store = createRemindersStore(testStorage());
    const [first] = store.getState().lists;
    expect(store.getState().renameList(first.id, first.name.toUpperCase())).toBe(true);
    expect(store.getState().lists[0].name).toBe(first.name.toUpperCase());
  });
});
