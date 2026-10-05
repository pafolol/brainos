# Notes: a hands-free board for notes and diagrams

Date: 2026-10-04. Status: approved design, not yet built.

## Goal

A Notes module that takes the Demo module's place on the home screen. Every
note is a board: a canvas holding text, boxes, stickies and arrows. A board
can be built and edited without hands (gaze plus the four contextual
actions), and the coding agent can build one from a description, correct a
selected shape, or tidy the whole board.

## Decisions

| Question | Decision |
|---|---|
| How diagrams are made | Freely placed shapes on a canvas, not text diagrams |
| What a note is | Every note is a board; typed notes are text blocks on it |
| Input | Fully hands-free, mouse and keyboard also work |
| Agent | Builds from a description and corrects or tidies what the user placed; the board is usable without it |
| Canvas | Our own SVG board, not an embedded whiteboard library |

Why our own board: each shape is an ordinary `Focusable`, so gaze, dwell,
SSVEP and the action bar work with no new machinery, and the agent can edit
the same file the UI reads. An embedded library (tldraw, Excalidraw) draws
more but its shapes are not focus targets.

## Out of scope

- **Ink.** Gaze is too jittery to draw a line with. "Freehand" means freely
  placed shapes, not pen strokes.
- **Hands-free typing.** BrainOS has no on-screen keyboard or dictation.
  Without hands, text comes from the agent and from suggestion chips; free
  text needs a keyboard, as in Code and 3D. A gaze keyboard is a separate
  project.
- Images, export, sharing, search, folders, pan and zoom. The grid is one
  screen.

## Demo module

`src/modules/demo/` is deleted and `demoModule` leaves
`src/modules/index.ts`. The floating console (F2, `DemoConsole`,
`useDemoControls`) and `core/demo/demoDirector` stay, so every demo trigger
is still reachable. `play.svg` is removed if nothing else uses it. README
and `docs/architecture.md` mentions of the Demo tile are updated.

## Data

One file per note: `~/BrainOS/notes/<slug>.board.json`.

```ts
interface Board {
  version: 1;
  title: string;
  nodes: BoardNode[];
  edges: BoardEdge[];
}
interface BoardNode {
  id: string;
  kind: "box" | "ellipse" | "text" | "sticky";
  col: number; row: number;   // top-left grid cell
  w: number; h: number;       // size in cells
  text: string;
  color?: string;             // one of a fixed palette of names
}
interface BoardEdge { id: string; from: string; to: string; label?: string }
```

The grid is fixed at 16 columns by 9 rows. Positions are cells, not pixels:
that is what makes gaze placement possible and agent edits predictable.

`parseBoard(text)` validates a file: version, known kinds, cells inside the
grid, unique ids, edges that point at existing nodes. It returns the board
or an error string. It is the trust boundary for everything the agent
writes.

## Module layout

```
src/modules/notes/
  index.tsx        module definition (id "notes", order 80, permissions fs:read, fs:write)
  NotesApp.tsx     switches between list and board
  NoteList.tsx     tiles for each board, plus "New note"
  BoardView.tsx    the SVG canvas, island, prompt and chips
  board.ts         Board types, parseBoard, pure edit functions, undo stack
  contexts.ts      context provider: which actions in which state
  situation.ts     describes the board for the suggestion model
  islandView.ts    plain-language agent status, as in three-d
  __tests__/
src/core/notes/NotesStore.ts   list, load, save; native or localStorage
```

`board.ts` is pure: `addNode`, `moveNode`, `resizeNode`, `setText`,
`setColor`, `duplicateNode`, `deleteNode` (also removes its edges),
`connect`, `disconnect`. Each takes a board and returns a new one. Undo is a
stack of previous boards held by the view, capped at 50, and covers manual
and agent edits alike.

## Screens

**Note list.** A grid of tiles, one per board, showing title and node count.
"New note" creates an empty board and opens it. With a tile selected:
Open, Rename, Duplicate, Delete (danger).

**Board.** The canvas fills the screen. Status island at the top, prompt
and up to three suggestion chips at the bottom, action bar as everywhere
else. Same arrangement as the 3D module.

## Hands-free editing

All through the action bar, four at a time, paged.

| State | Actions |
|---|---|
| Nothing selected | Add box, Add text, Add sticky, Ask agent; then Tidy, Undo, Redo, Back to notes |
| Placing or moving | Empty grid cells become focus targets; looking at one places the shape. Cancel. |
| Shape selected | Move, Connect, Edit text, More |
| More | Resize (Wider, Narrower, Taller, Shorter), Colour (palette), Duplicate, Delete (danger) |
| Connecting | Other shapes are the targets; looking at one creates the edge. Cancel. |
| Edge selected | Reverse, Label, Delete |
| Edit text | Focus moves to an inline field; suggestion chips offer labels from the agent |

Mouse and keyboard: click selects, drag moves (snapping to cells),
double-click edits text, Delete removes.

Placement targets are only mounted while placing, moving or connecting, so
ordinary gaze selection is not crowded by 144 cells.

## Agent

A second `AgentController`, created in `core/runtime.ts` like the 3D one,
with `workspace: (root) => ({ name: "Notes", path: <root>/../notes })` and
no extra tool servers. The agent edits board files with its ordinary file
tools.

Each task carries context, never shown as the user's message: the file
name, the board schema and grid size, the current board JSON, and the
selected node if any. Three entry points:

- **Build**: the prompt with nothing selected. "Flowchart of the gaze
  pipeline."
- **Correct**: the prompt or a chip with a shape selected; "it" is that
  shape.
- **Tidy**: one action with a fixed instruction to align, space evenly, fix
  typos and re-route arrows without adding, removing or renaming anything.

Before a task the current board is pushed on the undo stack and saved.
When the task finishes the file is re-read and run through `parseBoard`. A
valid board replaces the view. An invalid one is rejected: the previous
board is written back and the island says the change could not be applied.
Undo therefore takes back a whole agent task in one step.

If the agent is unavailable the board still works; the agent actions offer
Try again and Use mock agent, as in 3D. `MockCodingAgent` gets a scripted
notes task so the browser preview and tests can exercise the flow.

## Persistence

Three Tauri commands in `src-tauri/src/system.rs`, registered in `lib.rs` and
allowed in `capabilities/default.json`:

- `notes_read(name) -> String`
- `notes_write(name, content)`
- `notes_delete(name)`

All resolve `name` inside `~/BrainOS/notes` only, creating the folder on
first use, and refuse anything containing a path separator or not ending in
`.board.json`. Listing reuses `list_dir`.

`SystemBridge` gains `readNote`, `writeNote`, `deleteNote`. The web bridge
backs them with `localStorage` so `npm run dev` works. `NotesStore` saves
after every edit, debounced 400 ms, and flushes on leaving the board.

## Errors

- A file that fails `parseBoard` on open shows in the list as unreadable,
  with Delete as its only action; it is never overwritten silently.
- A failed save reports through the existing notifications and keeps the
  board in memory, retrying on the next edit.
- Agent failures are translated to plain words by `islandView.ts`; tool
  names and raw provider errors are not shown.

## Tests

Vitest, alongside the code, following `three-d/__tests__`:

- `board.test.ts`: each edit function, delete removing edges, undo and
  redo, and `parseBoard` rejecting each kind of bad file.
- `contexts.test.ts`: the actions offered in each state in the table above.
- `situation.test.ts`: the description sent to the suggestion model.
- A Rust unit test that `notes_*` refuse names that escape the folder.

## Build order

1. **Board without the agent.** Data model, store, Tauri commands, list,
   board view, hands-free and mouse editing, undo, Demo module removed.
   Usable alone.
2. **Agent.** Controller, context for tasks, build, correct, tidy,
   validation and rollback, island, suggestion chips, mock task.
