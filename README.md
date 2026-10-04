# BrainOS

A fullscreen desktop shell for Windows and macOS that is driven entirely by
commands. A keyboard, a mouse, a game controller, an eye tracker, an SSVEP
decoder and an external program all reduce to the same small vocabulary before
the interface sees them, so the UI never knows — or cares — where a command
came from.

On top of that sits a **contextual action layer**: whatever is selected,
BrainOS offers up to four relevant actions, and the Code module uses it to
steer a real coding agent (OpenCode) without typing code. The actions are
named in a row at the bottom; each also has a coloured marker at the top,
left, bottom or right edge of the screen. To act with the eyes, stare at
**Start selection** for three seconds, then rest your eyes on the thing you
mean. It is selected, you get a few seconds to read its actions, and then
the markers flicker, each at its own rate, so a brain-computer interface can
tell which one you are looking at (SSVEP).

Tauri 2, React, TypeScript, Vite, Tailwind, Framer Motion, Zustand, Rust.

More detail: [docs/architecture.md](docs/architecture.md) (the whole pipeline,
and how an SSVEP decoder connects), [docs/opencode-integration.md](docs/opencode-integration.md)
(the agent backend), [docs/blender-integration.md](docs/blender-integration.md) (Blender through the agent).

## Run it

Requirements: Node 20+, Rust (stable), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS.

```bash
npm install
npm run app          # desktop app (tauri dev); starts windowed in dev builds
```

Browser preview, without the desktop shell:

```bash
npm run dev          # http://localhost:1420
npm run relay        # stand-in for the native WebSocket server (optional)
npm run agent        # `opencode serve`; the desktop app starts this itself
```

For the Code module:

```bash
npm i -g opencode-ai # the coding agent, with at least one provider signed in
npm run sample       # creates ~/BrainOS/projects/hello-site to work on
```

Then open Code, pick a model that works for your account with **Model**, and
give it a task. Without OpenCode, Settings → Coding agent → Mock runs the same
flow against a scripted agent.

For the 3D module: install the "MCP for Blender" add-on in Blender and have
`uvx` on the PATH. Open 3D, choose **Open Blender**, look at an object and
pick Move / Scale / Material, or type what should change. The agent does the
work in Blender through the Blender MCP tools.

Tests: `npm test` (unit), `npm run test:live` (the adapter against a real
OpenCode server and model; edits and restores the sample project).

Release build: `npm run tauri build`. Release builds start in borderless
fullscreen; dev builds start windowed. `BRAINOS_FULLSCREEN=1` or
`BRAINOS_WINDOWED=1` override either way.

### Keys

| Key | Command |
|---|---|
| Arrows | `MOVE_UP` / `MOVE_DOWN` / `MOVE_LEFT` / `MOVE_RIGHT` |
| Enter | `SELECT` |
| Esc (or Backspace outside a text field) | `BACK` |
| Home | `HOME` |
| typing, while a text field is focused | `TEXT` |
| 1 – 4 | `ACTIVATE context-action-N`: run a contextual action in place |
| F1 | developer overlay + gaze indicator |
| F2 | demo console |
| F3 | mute |
| F11 | fullscreen |
| Ctrl+Shift+Q | quit (the escape hatch) |

Mouse: pointing focuses, click selects, right-click goes back. Controller:
d-pad or stick moves, A selects, B goes back, Start goes home.

## Architecture

```
 Keyboard  Mouse  Controller          Gaze      SSVEP       External process
     │       │        │                 │         │                │
     │   input adapters                 └── signals ──┐    WebSocket transport
     │       │        │                               ▼            │
     │       │        │                        Intent Engine       │
     │       │        │                    (where + which → whether)│
     ▼       ▼        ▼                               │            ▼
   ┌──────────────────────────  Input Engine  ──────────────────────────┐
   │                    BrainCommand event bus                          │
   └───────────────────────────────┬────────────────────────────────────┘
                                   ▼
                            command router
                    ┌──────────────┼───────────────┐
                    ▼              ▼               ▼
              Focus manager      Shell         Modules
            (spatial targets) (open/close)   (registry)
```

| Path | What lives there |
|---|---|
| `src/core/input` | `BrainCommand`, the `InputEngine` bus, keyboard / mouse / gamepad adapters |
| `src/core/intent` | `BrainSignal`, `IntentEngine`, the swappable `IntentPolicy` |
| `src/core/focus` | `FocusManager`, spatial navigation, `<Focusable>` / `useFocusable`, focus state store |
| `src/core/context` | contextual actions: `ContextRegistry`, `ContextEngine` (entity, slots, confirmation, paging) |
| `src/core/agent` | `CodingAgent` interface, agent events, session reducer, `AgentController`, OpenCode and mock adapters |
| `src/core/scene` | `SceneBridge` for an external 3D tool, the Blender bridge, `SceneController` (snapshot, undo checkpoints) |
| `src/core/stimulus` | SSVEP stimulus: which slot flickers at which frequency, and the flicker itself |
| `src/core/websocket` | `CommandTransport` interface, native and relay transports, the external command adapter |
| `src/core/modules` | `BrainModule` type and the module registry |
| `src/core/system` | `SystemBridge`: the only place React touches the host OS |
| `src/core/shell` | command router, open/close, back-handler stack |
| `src/core/sound` | synthesised placeholder sounds, replaceable with samples |
| `src/core/runtime.ts` | composition root that wires the above together |
| `src/modules/*` | the apps; each folder is self-contained |
| `src/components/shell` | system bar, module host (launch transition), overlays |
| `src-tauri/src` | `system.rs` (commands), `platform.rs` (per-OS code), `socket.rs` (WebSocket server), `services.rs` (allowlisted helper programs) |

### Commands

```ts
type BrainCommand =
  | { type: "MOVE_UP" } | { type: "MOVE_DOWN" } | { type: "MOVE_LEFT" } | { type: "MOVE_RIGHT" }
  | { type: "SELECT" } | { type: "BACK" } | { type: "HOME" }
  | { type: "FOCUS"; target: string }
  | { type: "OPEN"; target: string }
  | { type: "ACTIVATE"; target: string }      // run a target's action without moving focus
  | { type: "CLOSE"; target?: string }
  | { type: "TEXT"; value: string }           // "\b" deletes a character
  | { type: "SYSTEM"; action: "toggle-dev-overlay" | "toggle-demo-console"
                             | "toggle-fullscreen" | "toggle-mute" | "quit" };

inputEngine.dispatch({ type: "OPEN", target: "code" }, "api");
```

`OPEN` opens a module when the target is a module id, and otherwise focuses
and activates the focus target with that id.

### Focus

Anything reachable without a pointer registers as a focus target:

```tsx
<Focusable id="code.run" onSelect={run} className="fx-ring btn">Run tests</Focusable>
```

Navigation measures the registered elements and picks the nearest target in
the requested direction, preferring ones straight ahead, so irregular layouts
work without grid indices. Targets belong to a scope (`home`, `module:<id>`);
only the active scope takes part, and each scope remembers its last focus.

Five states are tracked separately and styled separately:

| State | Meaning | Set by |
|---|---|---|
| focused | where commands land | `MOVE_*`, `FOCUS` |
| hovered | under the pointer | mouse adapter |
| gaze-targeted | under the user's gaze; never selects | gaze signals |
| stimulated | flickering as an SSVEP stimulus | `focusManager.setStimulus(id, on, level)` |
| selected | just activated | `SELECT` |

Only the four action markers flicker (top 8 Hz, left 10 Hz, bottom 12 Hz,
right 15 Hz by default), and only after something has been selected with
the eyes through Start selection; after a choice they go dark until the
next selection. Brightness is written straight to the DOM on every
animation frame as a sine of the time since onset, so the frequencies hold
on any display; the onset and the frequencies are reported to the decoder.
The flicker is off until switched on. Flicker in this range can trigger
seizures in people with photosensitive epilepsy.

### Signals and intent

Signals are evidence, not commands:

```ts
intentEngine.signal({ kind: "gaze", x: 0.52, y: 0.31, confidence: 0.94 }); // where
intentEngine.signal({ kind: "ssvep", target: "context-action-2", confidence: 0.91 }); // which
```

Gaze only ever updates `gazeTarget`. An SSVEP detection names a frequency,
which BrainOS matches to the action slot flickering at it, and then goes
through the `IntentPolicy` for the kind of thing it points at:
`ContextMenuPolicy` for action slots (`ACTIVATE`, so the entity stays
selected), `ConfirmationPolicy` when confirming something destructive (needs
a stronger signal), `NavigationPolicy` for a detection that names some other
target directly (`FOCUS` then `SELECT`), `KeyboardPolicy` for a future
on-screen keyboard. Replace any of them with `intentEngine.setPolicy(policy, mode)`;
nothing downstream changes.

### Contextual actions

```
module + selected entity + state  ->  ContextRegistry  ->  up to four actions  ->  execute
```

The entity is the target focus or gaze has settled on. Modules publish what
can be done with it:

```tsx
useContextProvider("notes.note", ({ entityId }) => ({
  id: "notes.note.selected",
  label: "Shopping list",
  actions: [
    { id: "open", label: "Open", execute: open },
    { id: "delete", label: "Delete", danger: true, execute: remove },  // asks first
  ],
}), [notes]);
```

The actions appear in four fixed slots at the bottom of the screen, which are
themselves focus targets (`context-action-1` … `-4`). More than four are paged
behind **More**. In Code the actions follow the agent: working offers
Status / Stop / Details / Background, changed code offers
Accept / Test / Modify / Undo, failed tests offer Fix / Show / Rollback / Ignore.

### Adding a module

```tsx
// src/modules/notes/index.tsx
export const notesModule = defineModule({
  id: "notes",
  name: "Notes",
  description: "Dictate and keep notes",
  icon: <NotebookPen />,
  accent: "#7bdc96",
  order: 45,
  component: lazyModule(() => import("./NotesApp")),
});
```

Register it (`moduleRegistry.register(notesModule)`, or add it to the list in
`src/modules/index.ts`). The home tile, the `OPEN notes` command, the launch
transition and the focus scope follow from the registry entry. Inside the app,
use `<Focusable>` / `FocusButton` / `TextTarget` and it is controllable from
every input source. `moduleRegistry.setStatus(id, { status, notifications })`
updates the tile.

## External control

The desktop app listens on `ws://127.0.0.1:8765` (localhost only; change the
port with `BRAINOS_WS_PORT`). Send JSON text frames, one message or an array:

```json
{ "type": "MOVE_RIGHT" }
{ "type": "OPEN", "target": "code" }
{ "signal": "gaze", "x": 0.52, "y": 0.31, "confidence": 0.94 }
{ "signal": "ssvep", "frequency": 10, "confidence": 0.91 }      // or "position": "W", or "target": "context-action-2"
{ "type": "ACTIVATE", "target": "context-action-2" }
{ "request": "state" }
{ "simulate": "gaze", "target": "code.preview.el.2" }   // development aid
```

BrainOS sends back:

| Event | When |
|---|---|
| `state` | on connect and on request: active module, focus, every on-screen target with its normalised rectangle, and the current context |
| `context` | the entity or the four action slots changed: `{ id, label, entity, confirming, slots }` |
| `focus` | focus moved |
| `module` | a module opened or closed |
| `stimulus` | the flicker started, stopped or changed: `active`, `onset` (Unix ms), `refreshHz`, and `targets` (`id`, `position`, `frequency` of each slot) |
| `intent` | an SSVEP detection was accepted or rejected, with the reason |
| `error` | a message could not be understood |

Test it without hardware:

```bash
npm run send -- OPEN code
npm run send -- FOCUS brain SELECT
npm run send -- gaze 0.52 0.31 0.94
npm run send -- look code.preview.el.2          # gaze selects an entity
npm run send -- ssvep 10hz 0.92                 # the decoder found 10 Hz: the left action
npm run send -- ssvep W 0.92                    # the same action, by compass point
npm run send -- state
npm run send -- listen

python tools/brainos_client.py repl      # pip install websockets
```

`tools/brainos_client.py` is also importable (`BrainOS().command / gaze / ssvep
/ state / events`) and is the intended starting point for the BCI process.

The transport is behind `CommandTransport` (`start`, `stop`, `send`); swapping
WebSockets for another channel means writing one class.

## Simulators

- **Demo console (F2)** floats over any screen: send every command, open and
  close apps, start and tune the SSVEP flicker, fire detections (strong,
  weak, on the gazed target), drive gaze, run the guided demo.
- **Context actions** group (console and Demo module): "Gaze → next entity"
  and "SSVEP 8 Hz → N" … "SSVEP 15 Hz → E" rehearse the hybrid flow through
  the Intent Engine.
- **Demo module** has the same controls as focus targets.
- **Brain module** draws each command travelling from its source through the
  engines, with the intent decision, the targets as the focus system sees
  them, and an illustrative EEG trace.
- **Gaze follows pointer** turns the mouse into an eye tracker.
- **Dwell controls** (scroll and zoom on the right edge of the Code page):
  rest the pointer or simulated gaze on one for about a second and it
  acts until you move away. `npm run send -- look code.view.down` does the
  same over the socket.

## Known limits

- The EEG trace in the Brain module is synthetic. BrainOS receives decisions
  from a decoder; it does not process EEG.
- Terminal runs on mock content.
- 3D needs Blender with the "MCP for Blender" add-on, `uvx`, and OpenCode with
  a working model. The viewport is a picture refreshed every few seconds, the
  agent makes every change (several seconds each), and the browser preview
  shows a sample scene. See `docs/blender-integration.md`.
- Code needs OpenCode installed with a working model. Its diff and undo need
  the project to be a git repository, undo is per task, and the preview shows
  `index.html` only, without running scripts.
- No real EEG has been connected yet: the flicker, the frequency matching
  and the socket protocol are in place and tested with simulated detections,
  but how well a real decoder separates the four frequencies on a given
  display and headset is untested.
- There is no on-screen keyboard yet; tasks are given
  by suggestion, by pointing at an element, or by typing. Files lists the real home folder
  in the desktop app (read-only) and sample data in the browser.
- The Browser module shows pages in a read-only frame; sites that forbid
  framing need "Open in system browser".
- Network status comes from the webview (`navigator.onLine`), not the OS.
- macOS has not been built or run from this repository yet; the
  platform-specific code is confined to `src-tauri/src/platform.rs`.
