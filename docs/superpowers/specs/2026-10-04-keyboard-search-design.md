# Search and text entry with the on-screen keyboard

## Why

Every text field in BrainOS already opens the on-screen keyboard: `TextTarget`
(`src/components/ui/controls.tsx`) carries a keyboard button that opens
`KeyboardSheet`. What is missing is places to type. Nothing can be searched,
and a reminder or a list cannot be renamed once made. This adds those fields,
all of them built from the existing `TextTarget` and `KeyboardSheet`.

## What is built

1. A global search on Home: apps, notes, reminders, and a way into the Store.
2. A filter field in Store, Notes, Reminders and Settings.
3. Editing a reminder's title and renaming a reminders list.

## Matching

`src/core/search/match.ts` exports one function:

```ts
matches(query: string, ...fields: (string | undefined)[]): boolean
```

Both sides are lower-cased and stripped of accents (`normalize("NFD")`, then
the combining marks removed), so "musica" finds "Música". The query is split
on whitespace; every word must appear, as a substring, in at least one field.
An empty query matches everything. No fuzzy matching, no ranking: results keep
the order their source gives them.

## The field

No new component. A search field is `TextTarget` with `prefix={<Search />}`
and `plain` left off, so word predictions stay. The keyboard button, the
sheet, and typing from a physical keyboard or an external process all come
with it.

## Global search on Home

### Module search

`BrainModule` (`src/core/modules/types.ts`) gains:

```ts
export interface SearchResult {
  /** Unique within the module. */
  id: string;
  title: string;
  detail?: string;
  /** Opens the thing found. */
  open: () => void;
}

search?: (query: string) => SearchResult[] | Promise<SearchResult[]>;
```

Home asks every registered module that has one. Home itself still knows
nothing about any one app.

- **Notes** (`src/modules/notes/index.tsx`): `notesStore.list()` from the
  runtime, filtered by title. `open` opens the Notes module, then imports
  `./notesUi` and calls `openNote(name)`. The import is dynamic so the shell
  bundle does not grow. Titles only: the list does not load board contents.
- **Reminders** (`src/modules/files/index.tsx`): tasks from `useReminders`,
  filtered by title. Detail is the list name and the date. `open` selects the
  task's date and list, then the task, then opens the module.

The logic of each lives in a small file beside the module (`search.ts`) that
takes its data as arguments, so it is tested without the shell.

### Home

- A `TextTarget` (`home.search`, placeholder "Search apps, notes and
  reminders") above the shelf. It is not shown while a tile is being moved.
- With an empty query Home is exactly as today.
- With text, the shelf is replaced by a column of result rows:
  - apps first, matched by Home on name and description over **all enabled
    modules, hidden ones included**; a row opens the app;
  - then each module's results under the module's name;
  - last, always, "Search the Store for "…"", which opens the Store with its
    filter set to the query.
- At most 8 rows besides the Store row: 4 apps, then the rest shared in module
  order. More typing narrows it; there is no scrolling list of results.
- Module searches may be async. Results for a query that is no longer current
  are dropped. A module whose search throws contributes nothing.
- Back, with text in the field, clears it (a back handler, like "All apps").
  Opening anything clears it too.
- No results besides the Store row: "Nothing here matches "…"" above it.

### Handing the query to the Store

`src/modules/store/query.ts` holds a one-field zustand store,
`useStoreQuery`. Home sets it and opens the Store; the Store's filter field
reads and writes it. It is not persisted.

## Local filters

| Screen | Field | What it does |
|---|---|---|
| Store | `store.search`, above the tabs | Filters the tab on show: backed and installed apps by name and description, community repos by name and description. Backed by `useStoreQuery`. |
| Notes | `notes.search`, in the note list's header | Filters tiles by title. Hidden when there are no notes. |
| Reminders | `reminders.search`, "Buscar tareas", on the tasks screen | With text, the task list shows matches across every day and list, each with its list and date, instead of the selected day's tasks. Choosing one selects its day and list and clears the search. |
| Settings | `settings.search`, above the tabs | Shows only the tabs whose label or keywords match and opens the first; no match shows a line saying so and keeps every tab. |

Every filtered list with no match says "Nothing matches "…"" (in Spanish in
Reminders: "Nada coincide con "…"").

Settings keywords are a `keywords: string` on each entry of `SECTIONS`,
written by hand from what the section holds (for Appearance: "theme colour
accent scale motion", and so on). Rows are not filtered one by one.

When the focused item is filtered away, focus goes to the search field.

## Reminders: editing text

The store (`src/modules/files/reminders/store.ts`) gains:

```ts
renameTask: (id: string, title: string) => boolean;
renameList: (id: string, name: string) => boolean;
```

Both trim, and refuse an empty name. `renameList` also refuses a name another
list already has, compared as `addList` compares them; the check is shared.
`false` means nothing changed.

In `FilesApp`, the contextual actions gain "Editar" when a task is selected
and "Renombrar" on the lists screen for the selected list. Each opens
`KeyboardSheet` directly on a draft holding the current text; its submit key
("Guardar") saves and closes, Done or Back discards. A refused rename shows
the same error line the new-list field uses.

## Not built

- The SSVEP keyboard inside `KeyboardSheet`.
- Searching the text inside a note's shapes.
- Filtering individual Settings rows.
- Search history, ranking, fuzzy matching.
- A search entry in the system bar.

## Testing

Unit tests (vitest), one file each:

- `matches`: case, accents, several words, empty query, undefined fields.
- Reminders store: `renameTask`, `renameList` (empty, duplicate, own name).
- Notes search and Reminders search: what is found and what `detail` says.
- Home result assembly: order, the caps, hidden apps found.
- Settings: which sections a query keeps.

Then each screen is exercised in the app preview: type through the sheet,
see the list narrow, open a result.
