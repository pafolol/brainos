# Search and Text Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give BrainOS places to type with the on-screen keyboard: a global search on Home, a filter in Store, Notes, Reminders and Settings, and editing of reminder and list names.

**Architecture:** One accent-insensitive `matches` function does all matching. Modules answer Home's search through an optional `search` on their module definition, so Home stays ignorant of individual apps. Every field is the existing `TextTarget`, which already opens `KeyboardSheet`; no keyboard code changes.

**Tech Stack:** React 18, TypeScript, zustand, Tailwind classes, vitest (node environment, `src/**/*.test.ts` only), lucide-react icons.

**Spec:** `docs/superpowers/specs/2026-10-04-keyboard-search-design.md`

## Global Constraints

- No new dependencies.
- No new field component: search fields are `TextTarget` from `src/components/ui/controls.tsx` with `prefix={<Search className="size-5" />}`; do not pass `plain` or `mono`.
- `TextTarget`'s `onChange` is a `Dispatch<SetStateAction<string>>`: it may be called with a function. Anything passed to it must accept both forms.
- Reminders (`src/modules/files/`) is in Spanish; every other screen is in English.
- Unit tests run in node with no DOM. Test only `.ts` logic; never import a `.tsx` component from a test.
- Commit messages: plain sentence, no prefix, no attribution lines of any kind (no `Co-Authored-By`).
- Commands: `npm test` (all unit tests), `npx vitest run <path>` (one file), `npm run typecheck`.
- Not built: SSVEP keyboard in the sheet, searching inside a note's shapes, filtering individual Settings rows, history, ranking, fuzzy matching, a system-bar entry.

## File Structure

| File | Responsibility |
|---|---|
| `src/core/search/match.ts` (new) | `matches(query, ...fields)` |
| `src/core/modules/types.ts` | `SearchResult`, `BrainModule.search` |
| `src/modules/files/reminders/store.ts` | `renameTask`, `renameList` |
| `src/modules/notes/search.ts` (new) | Notes results from a list of summaries |
| `src/modules/files/search.ts` (new) | Reminders results from tasks and lists |
| `src/modules/store/query.ts` (new) | The Store's filter text, shared with its module definition |
| `src/modules/{notes,files,store}/index.tsx` | Wire `search` into each module definition |
| `src/modules/home/results.ts` (new) | Assemble Home's result groups |
| `src/modules/home/HomeScreen.tsx` | The search field and result rows |
| `src/modules/store/StoreApp.tsx` | Filter field and filtered lists |
| `src/modules/notes/NoteList.tsx` | Filter field and filtered tiles |
| `src/modules/files/FilesApp.tsx` | Search field, cross-day results, edit and rename buttons |
| `src/modules/settings/sections.ts` (new) | Section labels, keywords, `sectionsMatching` |
| `src/modules/settings/SettingsApp.tsx` | Filter field above the tabs |

---

### Task 1: `matches`

**Files:**
- Create: `src/core/search/match.ts`
- Test: `src/core/search/__tests__/match.test.ts`

**Interfaces:**
- Produces: `matches(query: string, ...fields: (string | undefined)[]): boolean`

- [ ] **Step 1: Write the failing test**

`src/core/search/__tests__/match.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { matches } from "../match";

describe("matches", () => {
  it("ignores case and accents, in both directions", () => {
    expect(matches("musica", "Música")).toBe(true);
    expect(matches("MÚSICA", "musica")).toBe(true);
  });

  it("finds a word anywhere in a field", () => {
    expect(matches("lech", "Comprar leche")).toBe(true);
    expect(matches("pan", "Comprar leche")).toBe(false);
  });

  it("needs every word, each in any field", () => {
    expect(matches("notes board", "Notes", "Boards for notes and diagrams")).toBe(true);
    expect(matches("notes weather", "Notes", "Boards for notes and diagrams")).toBe(false);
  });

  it("matches everything when the query is empty or blank", () => {
    expect(matches("", "anything")).toBe(true);
    expect(matches("   ", "anything")).toBe(true);
  });

  it("treats a missing field as empty", () => {
    expect(matches("store", "Store", undefined)).toBe(true);
    expect(matches("store", undefined)).toBe(false);
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/core/search/__tests__/match.test.ts`
Expected: FAIL, cannot resolve `../match`.

- [ ] **Step 3: Implement**

`src/core/search/match.ts`:

```ts
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Whether every word of `query` appears in at least one of `fields`, ignoring
 * case and accents. An empty query matches everything.
 */
export function matches(query: string, ...fields: (string | undefined)[]): boolean {
  const texts = fields.map((field) => fold(field ?? ""));
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => texts.some((text) => text.includes(word)));
}
```

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/core/search/__tests__/match.test.ts`
Expected: 5 passed.

- [ ] **Step 5: Commit**

```bash
git add src/core/search
git commit -m "Match text ignoring case and accents"
```

---

### Task 2: Rename reminders and lists in the store

**Files:**
- Modify: `src/modules/files/reminders/store.ts`
- Test: `src/modules/files/reminders/__tests__/store.test.ts` (append)

**Interfaces:**
- Produces, on the state of `useReminders` / `createRemindersStore()`:
  - `renameTask(id: string, title: string): boolean`
  - `renameList(id: string, name: string): boolean`
  - `false` means nothing changed.

- [ ] **Step 1: Write the failing tests**

Append to `src/modules/files/reminders/__tests__/store.test.ts` (it already imports `createRemindersStore`, `DEFAULT_LISTS` and defines `testStorage`):

```ts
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
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/modules/files/reminders/__tests__/store.test.ts`
Expected: the three new tests FAIL with `renameTask is not a function` / `renameList is not a function`.

- [ ] **Step 3: Implement**

In `src/modules/files/reminders/store.ts`:

Add to `interface ReminderState`, after `deleteTask`:

```ts
  /** False when the name is empty or the task is gone: nothing changed. */
  renameTask: (id: string, title: string) => boolean;
  /** False when the name is empty, taken by another list, or the list is gone. */
  renameList: (id: string, name: string) => boolean;
```

Add above `createRemindersStore`:

```ts
/** Whether a list other than `exceptId` already has this name. */
function nameTaken(lists: ReminderList[], name: string, exceptId?: string): boolean {
  const wanted = name.toLocaleLowerCase("es");
  return lists.some((list) => list.id !== exceptId && list.name.toLocaleLowerCase("es") === wanted);
}
```

Replace the condition in `addList` so the check is shared:

```ts
          if (!cleanName || nameTaken(get().lists, cleanName)) {
            return null;
          }
```

Add after `deleteTask` inside the store:

```ts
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
```

- [ ] **Step 4: Run and see them pass**

Run: `npx vitest run src/modules/files/reminders/__tests__/store.test.ts`
Expected: all pass, the earlier tests included.

- [ ] **Step 5: Commit**

```bash
git add src/modules/files/reminders
git commit -m "Rename reminders and their lists"
```

---

### Task 3: Modules answer a search

**Files:**
- Modify: `src/core/modules/types.ts`
- Create: `src/modules/notes/search.ts`, `src/modules/files/search.ts`, `src/modules/store/query.ts`
- Modify: `src/modules/notes/index.tsx`, `src/modules/files/index.tsx`, `src/modules/store/index.tsx`
- Test: `src/modules/notes/__tests__/search.test.ts`, `src/modules/files/__tests__/search.test.ts`

**Interfaces:**
- Consumes: `matches` (Task 1).
- Produces:
  - `SearchResult { id: string; title: string; detail?: string; open: () => void }` and `BrainModule.search?: (query: string) => SearchResult[] | Promise<SearchResult[]>` from `src/core/modules/types.ts`
  - `searchNotes(notes: NoteSummary[], query: string, open: (name: string) => void): SearchResult[]`
  - `searchReminders(tasks: ReminderTask[], lists: ReminderList[], query: string, open: (task: ReminderTask) => void): SearchResult[]`
  - `useStoreQuery` from `src/modules/store/query.ts`: state `{ query: string; setQuery: (next: SetStateAction<string>) => void }`

- [ ] **Step 1: Add the contract**

In `src/core/modules/types.ts`, above `BrainModule`:

```ts
/** One thing a module found for the home screen's search. */
export interface SearchResult {
  /** Unique within the module. */
  id: string;
  title: string;
  detail?: string;
  /** Opens the thing found. */
  open: () => void;
}
```

and inside `BrainModule`, after `commands`:

```ts
  /** What this module has that fits the words typed into the home screen's search. */
  search?: (query: string) => SearchResult[] | Promise<SearchResult[]>;
```

- [ ] **Step 2: Write the failing tests**

`src/modules/notes/__tests__/search.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { searchNotes } from "../search";

const notes = [
  { name: "a.board.json", title: "Plan de música", nodes: 1 },
  { name: "b.board.json", title: "Ideas", nodes: 3 },
  { name: "c.board.json", title: "musica rota", nodes: 0, error: "The note has no title" },
];

describe("searching notes", () => {
  it("finds notes by title and says how big they are", () => {
    const found = searchNotes(notes, "musica", () => undefined);
    expect(found.map((r) => [r.id, r.title, r.detail])).toEqual([["a.board.json", "Plan de música", "1 shape"]]);
    expect(searchNotes(notes, "ideas", () => undefined)[0].detail).toBe("3 shapes");
  });

  it("leaves out notes that cannot be opened", () => {
    expect(searchNotes(notes, "rota", () => undefined)).toEqual([]);
  });

  it("opens the note it found", () => {
    const opened: string[] = [];
    searchNotes(notes, "ideas", (name) => opened.push(name))[0].open();
    expect(opened).toEqual(["b.board.json"]);
  });
});
```

`src/modules/files/__tests__/search.test.ts`:

```ts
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
```

- [ ] **Step 3: Run and see them fail**

Run: `npx vitest run src/modules/notes/__tests__/search.test.ts src/modules/files/__tests__/search.test.ts`
Expected: FAIL, cannot resolve `../search` in both.

- [ ] **Step 4: Implement the two searches**

`src/modules/notes/search.ts`:

```ts
import type { SearchResult } from "../../core/modules/types";
import type { NoteSummary } from "../../core/notes/NotesStore";
import { matches } from "../../core/search/match";

/** Notes whose title fits the words. Only titles: the list does not hold what is on a board. */
export function searchNotes(notes: NoteSummary[], query: string, open: (name: string) => void): SearchResult[] {
  return notes
    .filter((note) => !note.error && matches(query, note.title))
    .map((note) => ({
      id: note.name,
      title: note.title,
      detail: `${note.nodes} ${note.nodes === 1 ? "shape" : "shapes"}`,
      open: () => open(note.name),
    }));
}
```

`src/modules/files/search.ts`:

```ts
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
```

- [ ] **Step 5: Run and see them pass**

Run: `npx vitest run src/modules/notes/__tests__/search.test.ts src/modules/files/__tests__/search.test.ts`
Expected: 5 passed.

- [ ] **Step 6: The Store's filter text**

`src/modules/store/query.ts`:

```ts
import type { SetStateAction } from "react";
import { create } from "zustand";

interface StoreQuery {
  /** What the Store's lists are filtered by. Set from the home screen's search too. */
  query: string;
  setQuery: (next: SetStateAction<string>) => void;
}

export const useStoreQuery = create<StoreQuery>((set) => ({
  query: "",
  setQuery: (next) => set((state) => ({ query: typeof next === "function" ? next(state.query) : next })),
}));
```

- [ ] **Step 7: Wire the three modules**

`src/modules/notes/index.tsx` — add imports and a `search` property. `notesStore` is only touched inside the function, never while the file loads, so the import cycle through `core/runtime` is harmless:

```ts
import { notesStore } from "../../core/runtime";
import { openModule } from "../../core/shell/shell";
import { searchNotes } from "./search";
```

```ts
  search: async (query) =>
    searchNotes(await notesStore.list(), query, (name) => {
      openModule("notes");
      // Loaded on demand: the board editor stays out of the shell's bundle.
      // Closing first ends an assistant task on whatever note was open.
      void import("./notesUi").then((ui) => ui.closeNote().then(() => ui.openNote(name)));
    }),
```

`src/modules/files/index.tsx`:

```ts
import { openModule } from "../../core/shell/shell";
import { useReminders } from "./reminders/store";
import { searchReminders } from "./search";
```

```ts
  search: (query) => {
    const { tasks, lists } = useReminders.getState();
    return searchReminders(tasks, lists, query, (task) => {
      const reminders = useReminders.getState();
      reminders.selectDate(task.date);
      reminders.selectList(task.listId);
      reminders.selectTask(task.id);
      openModule("files");
    });
  },
```

`src/modules/store/index.tsx`:

```ts
import { openModule } from "../../core/shell/shell";
import { useStoreQuery } from "./query";
```

```ts
  // Always one row: the way from the home screen's search into the Store's own.
  search: (query) => [
    {
      id: "search",
      title: `Search the Store for “${query}”`,
      open: () => {
        useStoreQuery.getState().setQuery(query);
        openModule("store");
      },
    },
  ],
```

- [ ] **Step 8: Typecheck and run everything**

Run: `npm run typecheck && npm test`
Expected: no type errors; all tests pass.

- [ ] **Step 9: Commit**

```bash
git add src/core/modules/types.ts src/modules/notes src/modules/files src/modules/store
git commit -m "Let Notes, Reminders and the Store answer a search"
```

---

### Task 4: Global search on Home

**Files:**
- Create: `src/modules/home/results.ts`
- Modify: `src/modules/home/HomeScreen.tsx`
- Test: `src/modules/home/__tests__/results.test.ts`

**Interfaces:**
- Consumes: `matches` (Task 1); `SearchResult`, `BrainModule.search` (Task 3).
- Produces, from `src/modules/home/results.ts`:
  - `interface ResultGroup { id: string; label: string; results: SearchResult[] }`
  - `appResults(modules: Searchable[], query: string, open: (id: string) => void): SearchResult[]`
  - `searchModules(modules: Searchable[], query: string): Promise<ResultGroup[]>`
  - `type Searchable = Pick<BrainModule, "id" | "name" | "description" | "enabled" | "search">`

- [ ] **Step 1: Write the failing test**

`src/modules/home/__tests__/results.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { appResults, searchModules, type Searchable } from "../results";

const result = (id: string) => ({ id, title: id, open: () => undefined });

const modules: Searchable[] = [
  { id: "notes", name: "Notes", description: "Boards for notes and diagrams", search: async () => ["a", "b", "c", "d"].map(result) },
  { id: "files", name: "Reminders", description: "Tasks, lists and dates", search: () => [] },
  { id: "broken", name: "Broken", search: () => { throw new Error("no"); } },
  { id: "late", name: "Late", search: () => Promise.reject(new Error("no")) },
  { id: "off", name: "Notes two", enabled: false, search: () => [result("x")] },
  { id: "plain", name: "Plain notes" },
];

describe("the home screen's search", () => {
  it("finds apps by name or description, disabled ones left out, three at most", () => {
    const opened: string[] = [];
    const found = appResults(modules, "notes", (id) => opened.push(id));
    expect(found.map((r) => r.id)).toEqual(["notes", "plain"]);
    expect(found[0]).toMatchObject({ title: "Notes", detail: "Boards for notes and diagrams" });
    found[1].open();
    expect(opened).toEqual(["plain"]);

    const many = ["a", "b", "c", "d"].map((id) => ({ id, name: `App ${id}` }));
    expect(appResults(many, "app", () => undefined)).toHaveLength(3);
  });

  it("asks every module that searches, keeps three each, and drops empty and failing ones", async () => {
    const groups = await searchModules(modules, "anything");
    expect(groups.map((g) => [g.id, g.label, g.results.map((r) => r.id)])).toEqual([["notes", "Notes", ["a", "b", "c"]]]);
  });
});
```

- [ ] **Step 2: Run and see it fail**

Run: `npx vitest run src/modules/home/__tests__/results.test.ts`
Expected: FAIL, cannot resolve `../results`.

- [ ] **Step 3: Implement the assembly**

`src/modules/home/results.ts`:

```ts
import type { BrainModule, SearchResult } from "../../core/modules/types";
import { matches } from "../../core/search/match";

/** The most rows of one kind: the list is read by eye, so it stays short. */
const LIMIT = 3;

export type Searchable = Pick<BrainModule, "id" | "name" | "description" | "enabled" | "search">;

/** What one module found, under its name. */
export interface ResultGroup {
  id: string;
  label: string;
  results: SearchResult[];
}

/** Apps whose name or description fits the words. Hidden apps count: this is how they are found. */
export function appResults(modules: Searchable[], query: string, open: (id: string) => void): SearchResult[] {
  return modules
    .filter((module) => module.enabled !== false && matches(query, module.name, module.description))
    .slice(0, LIMIT)
    .map((module) => ({ id: module.id, title: module.name, detail: module.description, open: () => open(module.id) }));
}

/** What each module has for the words, in the registry's order. A module that fails finds nothing. */
export async function searchModules(modules: Searchable[], query: string): Promise<ResultGroup[]> {
  const groups = await Promise.all(
    modules
      .filter((module) => module.enabled !== false && module.search)
      .map(async (module) => {
        try {
          return { id: module.id, label: module.name, results: (await module.search!(query)).slice(0, LIMIT) };
        } catch {
          return { id: module.id, label: module.name, results: [] };
        }
      }),
  );
  return groups.filter((group) => group.results.length > 0);
}
```

- [ ] **Step 4: Run and see it pass**

Run: `npx vitest run src/modules/home/__tests__/results.test.ts`
Expected: 2 passed.

- [ ] **Step 5: Add the field and the rows to Home**

In `src/modules/home/HomeScreen.tsx`:

Change the imports:

```ts
import { Ellipsis, Search } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { FocusButton, SectionTitle, TextTarget } from "../../components/ui/controls";
import { appResults, searchModules, type ResultGroup } from "./results";
```

Inside `HomeScreen`, after the `all` state:

```ts
  /** What is typed into the search; while there is any, results take the shelf's place. */
  const [query, setQuery] = useState("");
  const words = query.trim();
  const [found, setFound] = useState<ResultGroup[]>([]);
  const searching = words !== "" && !moving;

  // ponytail: asks every module on each keystroke, and Notes reads its files to answer.
  // Typing by eye is slow enough; debounce here if a physical keyboard makes it stutter.
  useEffect(() => {
    if (!words) {
      setFound([]);
      return;
    }
    let current = true;
    void searchModules(registered, words).then((groups) => {
      // An answer to words that have since changed is dropped.
      if (current) setFound(groups);
    });
    return () => {
      current = false;
    };
  }, [words, registered]);

  // Back empties the search before it does anything else.
  useEffect(() => {
    if (!words) return;
    return pushBackHandler(() => {
      setQuery("");
      return true;
    });
  }, [words]);
```

Replace the existing effect that reads `active`:

```ts
  useEffect(() => {
    if (!active) return;
    setAll(false);
    setQuery("");
  }, [active]);
```

Just before the `return`, build the groups to show:

```ts
  const apps = searching ? appResults(registered, words, (id) => void openModule(id)) : [];
  const groups: ResultGroup[] = searching
    ? [...(apps.length ? [{ id: "apps", label: "Apps", results: apps }] : []), ...found]
    : [];
```

In the JSX, replace the grid's wrapper `<div className={`flex min-h-0 flex-1 items-center justify-center ...`}>…</div>` so the field sits above it and results replace it. The existing wrapper and everything inside it stay exactly as they are, in the `else` branch:

```tsx
        {!moving && (
          <div className="mx-auto mt-[1.2rem] w-[52rem] flex-none">
            <TextTarget
              id="home.search"
              value={query}
              onChange={setQuery}
              placeholder="Search apps, notes and reminders"
              prefix={<Search className="size-5" />}
            />
          </div>
        )}

        {searching ? (
          <div className="scroll-y mx-auto flex min-h-0 w-[52rem] flex-1 flex-col gap-2 py-[1.4rem]">
            {groups.length === 0 && <p className="px-2 py-6 text-[1.2rem] text-muted">Nothing here matches “{words}”</p>}
            {groups.map((group) => (
              <Fragment key={group.id}>
                <SectionTitle>{group.label}</SectionTitle>
                {group.results.map((result) => (
                  <FocusButton
                    key={result.id}
                    id={`home.result.${group.id}.${result.id}`}
                    label={result.title}
                    trailing={result.detail}
                    onSelect={result.open}
                    block
                    className="!min-h-[4rem] !justify-start"
                  />
                ))}
              </Fragment>
            ))}
          </div>
        ) : (
          /* the existing grid wrapper, unchanged */
        )}
```

- [ ] **Step 6: Typecheck and test**

Run: `npm run typecheck && npm test`
Expected: clean; all pass.

- [ ] **Step 7: See it in the app**

Start the `dev` server (`npm run dev`) and open it. On Home:
1. The field is above the shelf; the shelf is not pushed off screen or shrunk. If it is, reduce the field's `mt-[1.2rem]` before anything else.
2. Type `rem` on a physical keyboard with the field focused: an "Apps" group lists Reminders; a "Store" group lists "Search the Store for “rem”".
3. Open the keyboard button on the field, type with the sheet, press Done: the same results show.
4. Select the Reminders row: Reminders opens. Go Home: the field is empty and the shelf is back.
5. Type text, press Escape/Back: the field empties; a second Back does what it did before.
6. Hide an app (its Hide action), then search its name: it is found and opens.
7. Pick up a tile (Move): the field disappears until the tile is put down.

- [ ] **Step 8: Commit**

```bash
git add src/modules/home
git commit -m "Search apps, notes and reminders from the home screen"
```

---

### Task 5: Filter the Store

**Files:**
- Modify: `src/modules/store/StoreApp.tsx`

**Interfaces:**
- Consumes: `matches` (Task 1), `useStoreQuery` (Task 3).

No unit test: the logic is `matches`, already tested; this task is wiring, checked in the app.

- [ ] **Step 1: Read the query and filter the three lists**

Add imports (`Search` joins the existing `lucide-react` import):

```ts
import { matches } from "../../core/search/match";
import { useStoreQuery } from "./query";
```

Inside `StoreApp`, after the `lookingAt` state:

```ts
  const query = useStoreQuery((s) => s.query);
  const setQuery = useStoreQuery((s) => s.setQuery);
```

Just above `const failedToLoad`, build the lists on show. Each row keeps its index in the full list, because row ids and their problems are keyed by it:

```ts
  const fits = <T,>(items: T[] | null | undefined, text: (item: T) => (string | undefined)[]) =>
    (items ?? []).map((item, index) => ({ item, index })).filter(({ item }) => matches(query, ...text(item)));
  const backedShown = fits(backed, (app) => [app.name, app.description, app.repo]);
  const communityShown = fits(community, (repo) => [repo.repo, repo.description]);
  const installedShown = fits(installed, (app) => [app.manifest.name, app.manifest.description, app.source.repo]);
  const noMatch = <Empty>Nothing matches “{query.trim()}”</Empty>;
```

- [ ] **Step 2: Put the field in the tab row**

Replace `<span className="flex-1" />` in the tab row with:

```tsx
        <TextTarget
          id="store.search"
          value={query}
          onChange={setQuery}
          placeholder="Search the Store"
          prefix={<Search className="size-5" />}
          className="min-w-0 flex-1"
        />
```

- [ ] **Step 3: Render the filtered lists**

Backed tab — change the head of the conditional and the map:

```tsx
        {tab === "backed" &&
          (backedShown.length ? (
            <div className="grid grid-cols-2 gap-3">
              {backedShown.map(({ item: app, index }, position) => {
                const have = onThisComputer(app.repo);
                const current = have && !have.error && have.source.sha === app.sha;
                const id = `store.backed.${index}`;
                return (
                  <Row
                    key={app.repo}
                    id={id}
                    priority={position === 0 ? 1 : 0}
```

(the rest of `Row`'s props are unchanged), and add one branch before `) : backed ? (`:

```tsx
          ) : backed?.length ? (
            noMatch
          ) : backed ? (
```

Community tab:

```tsx
            {communityShown.length ? (
              <div className="grid grid-cols-2 gap-3">
                {communityShown.map(({ item: repo, index }, position) => {
                  const id = `store.community.${index}`;
                  return (
                    <Row
                      key={repo.repo}
                      id={id}
                      priority={position === 0 ? 1 : 0}
```

and before its `) : (` fallback add:

```tsx
            ) : community?.length ? (
              <p className="px-1 py-6 text-[1.2rem] text-muted">Nothing matches “{query.trim()}”</p>
```

Installed tab:

```tsx
        {tab === "installed" &&
          (installedShown.length ? (
            <div className="grid grid-cols-2 gap-3">
              {installedShown.map(({ item: app }, position) => {
                const id = INSTALLED + app.manifest.id;
                const reviewed = pinned(app.source.repo) === app.source.sha;
                return (
                  <Row
                    key={app.manifest.id}
                    id={id}
                    priority={position === 0 ? 1 : 0}
```

and before its `) : (` fallback:

```tsx
          ) : installed.length ? (
            noMatch
```

- [ ] **Step 4: Typecheck**

Run: `npm run typecheck`
Expected: clean.

- [ ] **Step 5: See it in the app**

1. Open the Store. The field is in the tab row, between the tabs and Refresh, and nothing wraps.
2. Community tab: type part of a listed repo's name: the list narrows. Type nonsense: "Nothing matches “…”" shows, and the "Know where an app is?" field is still below.
3. Select a narrowed row: it looks up that repository, not a different one (the row kept its id).
4. Go Home, search `weather`, choose "Search the Store for “weather”": the Store opens with `weather` in its field.

- [ ] **Step 6: Commit**

```bash
git add src/modules/store/StoreApp.tsx
git commit -m "Filter the Store's lists by what is typed"
```

---

### Task 6: Filter the note list

**Files:**
- Modify: `src/modules/notes/NoteList.tsx`

**Interfaces:**
- Consumes: `matches` (Task 1).

- [ ] **Step 1: Add the field and filter the tiles**

Imports:

```ts
import { Plus, Search } from "lucide-react";
import { useState } from "react";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { matches } from "../../core/search/match";
```

In `NoteList`, after `const { entityId } = useContextState();`:

```ts
  const [query, setQuery] = useState("");
  const shown = notes.filter((note) => matches(query, note.title));
```

Replace the header `div` and the grid's source:

```tsx
      <div className="mb-5 flex items-center justify-between gap-6">
        <p className="max-w-[46rem] text-[1.1rem] leading-relaxed text-muted">
          {notes.length ? "Look at a note, then choose what to do with it." : "Nothing here yet. A note is a board for text, shapes and arrows."}
        </p>
        <span className="flex flex-none items-center gap-4">
          {notes.length > 0 && (
            <TextTarget
              id="notes.search"
              value={query}
              onChange={setQuery}
              placeholder="Search notes"
              prefix={<Search className="size-5" />}
              className="w-[26rem]"
            />
          )}
          <FocusButton id="notes.new" label="New note" icon={<Plus />} size="lg" priority={notes.length ? 0 : 2} onSelect={listOps.create} />
        </span>
      </div>

      {notes.length > 0 && shown.length === 0 && (
        <p className="px-1 py-6 text-[1.2rem] text-muted">Nothing matches “{query.trim()}”</p>
      )}

      <div className="grid grid-cols-4 gap-[1.2rem]">
        {shown.map((note) => {
```

(the tile body is unchanged).

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: clean.

- [ ] **Step 3: See it in the app**

1. Open Notes with at least two notes (make them with New note and rename one).
2. Type part of one title: only that tile remains. Clear: all return.
3. Select a note tile, then filter it away: the action row no longer offers that note's actions, and focus lands on a visible target.
4. With no notes at all, the field is not shown.
5. From Home, search a note's title and choose it: Notes opens on that board.

- [ ] **Step 4: Commit**

```bash
git add src/modules/notes/NoteList.tsx
git commit -m "Filter the note list by title"
```

---

### Task 7: Search reminders across every day

**Files:**
- Modify: `src/modules/files/FilesApp.tsx`

**Interfaces:**
- Consumes: `matches` (Task 1).

- [ ] **Step 1: State, the list on show, and Back**

Imports: add `Search` to the `lucide-react` import, and:

```ts
import { matches } from "../../core/search/match";
```

After the `aiKeySaved` state:

```ts
  /** Words typed into the task search; while there are any, tasks of every day are listed. */
  const [search, setSearch] = useState("");
  const searchWords = search.trim();
```

Replace `visibleTasks`:

```ts
  const visibleTasks = useMemo(
    () => (searchWords ? tasks.filter((task) => matches(searchWords, task.title)) : tasksForDate(tasks, selectedDate)),
    [tasks, selectedDate, searchWords],
  );
```

In the existing `pushBackHandler` effect, add as the first check inside the handler, and add `searchWords` to its dependency array:

```ts
        if (searchWords && screen === "tasks") {
          setSearch("");
          return true;
        }
```

- [ ] **Step 2: The field, the heading and the rows**

In the `screen === "tasks"` section, directly after the pending-delete block and before the `<div className="mb-5 flex flex-wrap items-center justify-between gap-3">` header, add:

```tsx
            <TextTarget
              id="reminders.search"
              value={search}
              onChange={setSearch}
              placeholder="Buscar tareas"
              prefix={<Search className="size-5" />}
              className="mb-5"
            />
```

Change that header's two lines of text:

```tsx
                <p className="text-[0.88rem] font-semibold uppercase tracking-[0.18em] text-muted">{searchWords ? "Búsqueda" : "Vista general"}</p>
                <h2 className="mt-1 font-display text-[1.9rem] font-semibold text-text">{searchWords ? "Tareas de todos los días" : "Tareas de todas las listas"}</h2>
```

Change the empty state's two lines of text:

```tsx
                  <p className="font-display text-[1.35rem] font-semibold text-text">{searchWords ? `Nada coincide con «${searchWords}»` : "No hay tareas para este día"}</p>
                  <p className="mt-2 text-[1rem] text-muted">{searchWords ? "Prueba con otras palabras." : "No hay tareas para este día en ninguna lista. Usa «Agregar» para crear un recordatorio."}</p>
```

In each task row, after the list-name pill, add the date while searching:

```tsx
                             {searchWords && <span className="rounded-full border border-line px-3 py-1 capitalize">{formatDay(task.date)}</span>}
```

Also make the page header say so: in the top `<h1>`, change `screen === "tasks" ? formatHeading(selectedDate)` to `screen === "tasks" ? (searchWords ? "Buscar" : formatHeading(selectedDate))`.

- [ ] **Step 3: Typecheck and test**

Run: `npm run typecheck && npm test`
Expected: clean; all pass.

- [ ] **Step 4: See it in the app**

1. Open Reminders. Add one task today and one on another day (Fecha, pick a day, Agregar).
2. Type a word from the other day's task: it is listed with its date, though that day is not selected.
3. Select it and press its complete button: it is ticked. Eliminar then Confirmar removes it.
4. Back with text in the field empties it and the day's tasks return; Back again behaves as before.
5. Type nonsense: "Nada coincide con «…»".
6. From Home, search a task's title and choose it: Reminders opens on that task's day with it selected.

- [ ] **Step 5: Commit**

```bash
git add src/modules/files/FilesApp.tsx
git commit -m "Search reminders across every day"
```

---

### Task 8: Edit a reminder, rename a list

**Files:**
- Modify: `src/modules/files/FilesApp.tsx`

**Interfaces:**
- Consumes: `renameTask`, `renameList` (Task 2); `KeyboardSheet` from `src/components/keyboard/KeyboardSheet.tsx` with props `{ label: string; value: string; onChange: (text: string) => void; onClose: () => void; onSubmit?: () => void; submitLabel?: string }`. Its submit calls `onSubmit` and then always `onClose`.

- [ ] **Step 1: State and saving**

Imports: add `Pencil` to the `lucide-react` import, and:

```ts
import { KeyboardSheet } from "../../components/keyboard/KeyboardSheet";
import { notify } from "../../stores/notificationStore";
```

After the `search` state:

```ts
  /** The task or list whose name is being rewritten in the keyboard sheet. */
  const [editing, setEditing] = useState<{ kind: "task" | "list"; id: string } | null>(null);
  const [editText, setEditText] = useState("");

  const startEdit = (kind: "task" | "list", id: string, current: string) => {
    setEditText(current);
    setEditing({ kind, id });
  };

  const saveEdit = () => {
    if (!editing) return;
    const reminders = useReminders.getState();
    const saved = editing.kind === "task" ? reminders.renameTask(editing.id, editText) : reminders.renameList(editing.id, editText);
    // The sheet closes either way, so a refusal is said out loud.
    if (!saved) {
      notify("No se guardó el cambio", editText.trim() ? "Ya existe una lista con ese nombre." : "El nombre no puede quedar vacío.", "warning");
    }
  };
```

- [ ] **Step 2: Keep the selection in step with the new button**

In the focus subscription, widen the pattern so looking at a task's edit button selects that task too:

```ts
        const match = /^(?:reminders\.task|reminders\.complete|reminders\.edit)\.(.+)$/.exec(state.focusedId);
```

- [ ] **Step 3: The buttons**

In each task row, between the task's `Focusable` and the complete `Focusable`:

```tsx
                      <Focusable
                        id={`reminders.edit.${task.id}`}
                        onSelect={() => startEdit("task", task.id, task.title)}
                        className="fx-ring grid size-[3.8rem] flex-none place-items-center rounded-2xl border border-line bg-panel-strong text-muted"
                      >
                        <Pencil className="size-6" />
                        <span className="sr-only">Editar «{task.title}»</span>
                      </Focusable>
```

In each list card, in the header row that holds the "Lista" label (`<div className="mb-3 flex items-center gap-3">`), after the label `span`:

```tsx
                      <FocusButton
                        id={`reminders.list.rename.${list.id}`}
                        label="Renombrar"
                        icon={<Pencil />}
                        onSelect={() => startEdit("list", list.id, list.name)}
                        className="ml-auto !min-h-[2.8rem]"
                      />
```

- [ ] **Step 4: The sheet**

Just before the component's closing `</div>` (after the `sr-only` paragraph):

```tsx
      {editing && (
        <KeyboardSheet
          label={editing.kind === "task" ? "Nombre de la tarea" : "Nombre de la lista"}
          value={editText}
          onChange={setEditText}
          onClose={() => setEditing(null)}
          onSubmit={saveEdit}
          submitLabel="Guardar"
        />
      )}
```

- [ ] **Step 5: Typecheck and test**

Run: `npm run typecheck && npm test`
Expected: clean; all pass.

- [ ] **Step 6: See it in the app**

1. Tasks screen: press a task's pencil. The sheet opens with the current title. Change it, press Guardar: the row shows the new title.
2. Open it again, press Done: nothing changes. Open, change, Back: nothing changes.
3. Clear the text and press Guardar: the title is unchanged and a "No se guardó el cambio" notification appears.
4. Listas: press Renombrar on a list, give it a new name, Guardar: the card, and the pill on that list's tasks, show it.
5. Rename a list to another list's name: refused with the notification.
6. Reload the app: both renames are still there.
7. After the sheet closes, focus is back on the Reminders screen and its action bar works.

- [ ] **Step 7: Commit**

```bash
git add src/modules/files/FilesApp.tsx
git commit -m "Edit a reminder's name and rename a list with the keyboard"
```

---

### Task 9: Search Settings

**Files:**
- Create: `src/modules/settings/sections.ts`
- Modify: `src/modules/settings/SettingsApp.tsx`
- Test: `src/modules/settings/__tests__/sections.test.ts`

**Interfaces:**
- Consumes: `matches` (Task 1).
- Produces, from `src/modules/settings/sections.ts`:
  - `type SectionId = "appearance" | "home" | "sound" | "input" | "bci" | "eye" | "agent" | "developer"`
  - `SECTION_LIST: { id: SectionId; label: string; keywords: string }[]`
  - `sectionsMatching(query: string): SectionId[]` — ids in `SECTION_LIST` order; every id for an empty query.

- [ ] **Step 1: Write the failing test**

`src/modules/settings/__tests__/sections.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { SECTION_LIST, sectionsMatching } from "../sections";

describe("searching settings", () => {
  it("keeps every section for an empty query", () => {
    expect(sectionsMatching("")).toEqual(SECTION_LIST.map((s) => s.id));
  });

  it("finds a section by its label", () => {
    expect(sectionsMatching("sound")).toEqual(["sound"]);
  });

  it("finds a section by what is inside it", () => {
    expect(sectionsMatching("volume")).toEqual(["sound"]);
    expect(sectionsMatching("openai")).toEqual(["agent"]);
    expect(sectionsMatching("hidden apps")).toEqual(["home"]);
  });

  it("can find more than one, in the tabs' order", () => {
    expect(sectionsMatching("calibrate")).toEqual(["bci", "eye"]);
  });

  it("finds nothing for words no section has", () => {
    expect(sectionsMatching("zzz")).toEqual([]);
  });
});
```

- [ ] **Step 2: Run and see it fail**

Run: `npx vitest run src/modules/settings/__tests__/sections.test.ts`
Expected: FAIL, cannot resolve `../sections`.

- [ ] **Step 3: Implement**

`src/modules/settings/sections.ts`:

```ts
import { matches } from "../../core/search/match";

export type SectionId = "appearance" | "home" | "sound" | "input" | "bci" | "eye" | "agent" | "developer";

/**
 * The sections, in the order of their tabs. `keywords` are the names of the
 * settings inside each, for the search: keep them in step with the panel.
 */
export const SECTION_LIST: { id: SectionId; label: string; keywords: string }[] = [
  { id: "appearance", label: "Appearance", keywords: "accent colour color animations motion fullscreen theme" },
  { id: "home", label: "Home screen", keywords: "apps in a row columns order hidden apps tiles" },
  { id: "sound", label: "Sound", keywords: "mute volume audio" },
  { id: "input", label: "Input methods", keywords: "keyboard mouse game controller gamepad external commands websocket" },
  {
    id: "bci",
    label: "BCI",
    keywords: "brain ssvep eeg decoder signal calibrate confidence gaze agreement flicker strength actions",
  },
  {
    id: "eye",
    label: "Eye tracking",
    keywords: "gaze source webcam camera tobii calibrate re-centre recentre pointer steadiness dwell stare selection zoom scroll speed step",
  },
  {
    id: "agent",
    label: "Coding agent",
    keywords: "opencode model commands projects folder suggestions openai key requests per day",
  },
  { id: "developer", label: "Developer", keywords: "overlay demo console reset debug" },
];

/** The sections a search keeps, in the tabs' order. */
export function sectionsMatching(query: string): SectionId[] {
  return SECTION_LIST.filter((section) => matches(query, section.label, section.keywords)).map((section) => section.id);
}
```

- [ ] **Step 4: Run and see it pass**

Run: `npx vitest run src/modules/settings/__tests__/sections.test.ts`
Expected: 5 passed.

- [ ] **Step 5: Use it in Settings**

In `src/modules/settings/SettingsApp.tsx`:

Add `Search` to the `lucide-react` import, and:

```ts
import { SECTION_LIST, sectionsMatching, type SectionId } from "./sections";
```

Delete the local `type SectionId = …` line. Replace the `SECTIONS` constant so labels come from one place and only the icons live here:

```ts
const ICONS: Record<SectionId, ReactNode> = {
  appearance: <Palette />,
  home: <LayoutGrid />,
  sound: <Volume2 />,
  input: <Gamepad2 />,
  bci: <Brain />,
  eye: <Eye />,
  agent: <Bot />,
  developer: <Wrench />,
};

const SECTIONS = SECTION_LIST.map((section) => ({ id: section.id, label: section.label, icon: ICONS[section.id] }));
```

Replace the body of `SettingsApp` down to its `return`:

```ts
  const [section, setSection] = useState<SectionId>("appearance");
  const [query, setQuery] = useState("");
  useTabFocus(section, setSection);
  const found = sectionsMatching(query);
  // No section fits: say so, and leave every tab where it was.
  const tabs = found.length ? SECTIONS.filter((item) => found.includes(item.id)) : SECTIONS;
  const first = found[0];
  // The first section that fits is opened, unless the one on show fits too.
  useEffect(() => {
    if (query.trim() && first && !found.includes(section)) setSection(first);
    // Only a change of the words moves the section; choosing a tab afterwards must stick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const Panel = PANELS[section];
  const current = SECTIONS.find((s) => s.id === section);
```

and the `nav`:

```tsx
      <nav className="panel flex flex-col gap-1.5 p-4">
        <TextTarget
          id="settings.search"
          value={query}
          onChange={setQuery}
          placeholder="Search settings"
          prefix={<Search className="size-5" />}
          className="mb-2"
        />
        {query.trim() && !found.length && <p className="px-3 pb-2 text-[0.95rem] text-muted">Nothing matches “{query.trim()}”</p>}
        {tabs.map((item, index) => (
          <SectionTab
            key={item.id}
            {...item}
            active={item.id === section}
            priority={index === 0 ? 1 : 0}
            onOpen={() => setSection(item.id)}
          />
        ))}
      </nav>
```

- [ ] **Step 6: Typecheck and test**

Run: `npm run typecheck && npm test`
Expected: clean; all pass.

- [ ] **Step 7: See it in the app**

1. Open Settings. The field is at the top of the tab column; the 19rem column is wide enough that the keyboard button does not crowd the text. If it does, widen the column to `grid-cols-[22rem_minmax(0,1fr)]`.
2. Type `volume`: only the Sound tab remains and its panel is open.
3. Type `calibrate`: BCI and Eye tracking remain; BCI is open. Move to Eye tracking: it opens and stays open.
4. Type `zzz`: "Nothing matches “zzz”" and all eight tabs.
5. Clear the field: all tabs, the open section unchanged.
6. Moving focus up and down the tabs still switches section as before, and moving from the field down to the first tab does not jump to another section.

- [ ] **Step 8: Commit**

```bash
git add src/modules/settings
git commit -m "Search the settings by section"
```

---

### Task 10: The whole thing, once more

**Files:** none new.

- [ ] **Step 1: Everything green**

Run: `npm run typecheck && npm test && npm run build`
Expected: no type errors, every test passes, the build completes.

- [ ] **Step 2: One pass with the eyes' keyboard only**

In the app, without touching the physical keyboard for text, using only each field's keyboard button and the sheet:
1. Home: search an app and open it.
2. Home: search a note title and open it.
3. Home: search a reminder and open it.
4. Home: "Search the Store for …" lands in the Store with the words in its field.
5. Notes, Reminders, Settings: filter each list.
6. Reminders: edit a task's name and rename a list.

In every one: the sheet's word predictions are offered, Done returns focus to the screen behind, and no console errors appear.

- [ ] **Step 3: Commit anything the pass changed**

```bash
git status --short
```

If it lists changes, commit them with a message saying what was put right; if not, there is nothing to commit.
