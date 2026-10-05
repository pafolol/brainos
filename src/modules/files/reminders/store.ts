import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { DEFAULT_LISTS, makeReminderId, todayKey, type ReminderCategory, type ReminderList, type ReminderTask } from "./model";

export const REMINDERS_STORAGE_KEY = "brainos.reminders";

export interface NewReminder {
  title: string;
  date: string;
  listId: string;
  category: ReminderCategory;
}

interface ReminderState {
  lists: ReminderList[];
  tasks: ReminderTask[];
  selectedDate: string;
  selectedListId: string;
  selectedTaskId: string | null;
  addTask: (input: NewReminder) => string;
  addList: (name: string) => string | null;
  selectDate: (date: string) => void;
  selectList: (id: string) => void;
  selectTask: (id: string) => void;
  toggleTask: (id: string) => void;
  deleteTask: (id: string) => void;
  /** False when the name is empty or the task is gone: nothing changed. */
  renameTask: (id: string, title: string) => boolean;
  /** False when the name is empty, taken by another list, or the list is gone. */
  renameList: (id: string, name: string) => boolean;
}

type PersistedReminderState = Pick<ReminderState, "lists" | "tasks" | "selectedDate" | "selectedListId" | "selectedTaskId">;

const RETIRED_DEFAULT_LISTS: Record<string, string> = {
  "list-mercado": "list-escuela",
  "list-compras": "list-escuela",
  "list-ropa": "list-general",
  "list-trabajo": "list-tareas",
  "list-personal": "list-general",
  "list-casa": "list-general",
};

const memoryStorage = (): StateStorage => {
  const values = new Map<string, string>();
  return {
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => void values.set(name, value),
    removeItem: (name) => void values.delete(name),
  };
};

/** Whether a list other than `exceptId` already has this name. */
function nameTaken(lists: ReminderList[], name: string, exceptId?: string): boolean {
  const wanted = name.toLocaleLowerCase("es");
  return lists.some((list) => list.id !== exceptId && list.name.toLocaleLowerCase("es") === wanted);
}

export function createRemindersStore(storage?: StateStorage) {
  const localStorageStorage: StateStorage =
    storage ??
    (typeof localStorage === "undefined"
      ? memoryStorage()
      : {
          getItem: (name) => localStorage.getItem(name),
          setItem: (name, value) => localStorage.setItem(name, value),
          removeItem: (name) => localStorage.removeItem(name),
        });

  return create<ReminderState>()(
    persist(
      (set, get) => ({
        lists: DEFAULT_LISTS.map((list) => ({ ...list })),
        tasks: [],
        selectedDate: todayKey(),
        selectedListId: DEFAULT_LISTS[0].id,
        selectedTaskId: null,
        addTask: (input) => {
          const id = makeReminderId();
          const task: ReminderTask = {
            ...input,
            id,
            title: input.title.trim(),
            completed: false,
          };
          set((state) => ({ tasks: [...state.tasks, task], selectedTaskId: id }));
          return id;
        },
        addList: (name) => {
          const cleanName = name.trim();
          if (!cleanName || nameTaken(get().lists, cleanName)) {
            return null;
          }
          const id = makeReminderId();
          set((state) => ({ lists: [...state.lists, { id, name: cleanName }], selectedListId: id, selectedTaskId: null }));
          return id;
        },
        selectDate: (selectedDate) => set({ selectedDate, selectedTaskId: null }),
        selectList: (selectedListId) => set({ selectedListId, selectedTaskId: null }),
        selectTask: (selectedTaskId) => set({ selectedTaskId }),
        toggleTask: (id) =>
          set((state) => ({
            tasks: state.tasks.map((task) => (task.id === id ? { ...task, completed: !task.completed } : task)),
            selectedTaskId: id,
          })),
        deleteTask: (id) =>
          set((state) => ({
            tasks: state.tasks.filter((task) => task.id !== id),
            selectedTaskId: state.selectedTaskId === id ? null : state.selectedTaskId,
          })),
        renameTask: (id, title) => {
          const clean = title.trim();
          if (!clean || !get().tasks.some((task) => task.id === id)) return false;
          set((state) => ({ tasks: state.tasks.map((task) => (task.id === id ? { ...task, title: clean } : task)) }));
          return true;
        },
        renameList: (id, name) => {
          const clean = name.trim();
          const { lists } = get();
          if (!clean || !lists.some((list) => list.id === id) || nameTaken(lists, clean, id)) return false;
          set((state) => ({ lists: state.lists.map((list) => (list.id === id ? { ...list, name: clean } : list)) }));
          return true;
        },
      }),
      {
        name: REMINDERS_STORAGE_KEY,
        version: 1,
        storage: createJSONStorage(() => localStorageStorage),
        partialize: (state) => ({
          lists: state.lists,
          tasks: state.tasks,
          selectedDate: state.selectedDate,
          selectedListId: state.selectedListId,
          selectedTaskId: state.selectedTaskId,
        }),
        merge: (persisted, current) => {
          const saved = (persisted ?? {}) as Partial<PersistedReminderState>;
          const savedLists = Array.isArray(saved.lists) && saved.lists.length
            ? saved.lists.filter((list) => !RETIRED_DEFAULT_LISTS[list.id])
            : current.lists;
          const defaultListIds = new Set(DEFAULT_LISTS.map((list) => list.id));
          const lists = [
            ...DEFAULT_LISTS.map((defaultList) => savedLists.find((list) => list.id === defaultList.id) ?? defaultList),
            ...savedLists.filter((list) => !defaultListIds.has(list.id)),
          ];
          const availableLists = lists.length ? lists : current.lists;
          const validCategories = new Set<string>(["Compras", "Trabajo", "Casa", "Personal", "Otro"]);
          const tasks = (Array.isArray(saved.tasks) ? saved.tasks : current.tasks).map((task) => {
            const { time: _legacyTime, ...withoutLegacyTime } = task as ReminderTask & { time?: unknown };
            return {
              ...withoutLegacyTime,
              listId: RETIRED_DEFAULT_LISTS[task.listId] ?? task.listId,
              category: validCategories.has(task.category) ? task.category : "Otro",
            };
          });
          return {
            ...current,
            ...saved,
            lists: availableLists,
            tasks,
            selectedListId: availableLists.some((list) => list.id === saved.selectedListId)
              ? saved.selectedListId!
              : RETIRED_DEFAULT_LISTS[saved.selectedListId ?? ""] ?? availableLists[0].id,
            selectedTaskId: tasks.some((task) => task.id === saved.selectedTaskId) ? saved.selectedTaskId! : null,
          };
        },
      },
    ),
  );
}

export const useReminders = createRemindersStore();
