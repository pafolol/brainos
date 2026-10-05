# BrainOS

A fullscreen desktop shell for Windows and macOS that is driven entirely by
commands. A keyboard, a mouse, an eye tracker, an SSVEP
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
(the agent backend), [docs/blender-integration.md](docs/blender-integration.md) (Blender through the agent), [docs/apps.md](docs/apps.md) (making an app for the Store).

## Run it

Requirements: Node 20+, Rust (stable), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS.

```bash
npm install
npm run models       # eye-tracking models (18 MB), needed for the webcam source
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

For the Notes module: nothing to install. Open Notes, choose **New note**,
then **Add box** and look at an empty spot on the board. Look at a shape to
move it, connect it, or change its text. With the coding agent available,
say what to draw ("flowchart of the gaze pipeline"), point at a shape and
say what to change, or choose **Tidy** to have the board lined up and its
spelling fixed. Every change by the assistant is one **Undo**. Notes are
kept in `~/BrainOS/notes`.

Tests: `npm test` (unit), `npm run test:live` (the adapter against a real
OpenCode server and model; edits and restores the sample project).

Release build: `npm run tauri build`. BrainOS opens in borderless fullscreen,
in dev builds too; `BRAINOS_WINDOWED=1` starts it in a window instead.

Every start of the desktop app switches on the webcam eye tracker and the
SSVEP decoder and calibrates both before anything else: the decoder first, then
the eyes (`src/core/boot.ts`). Neither can be skipped, short of debug mode
(F8); a camera or a decoder that does not come up is passed over with a
notice. While a calibration is on screen the keyboard works, since each dot is
confirmed with a key.

The SSVEP calibration is good for the day: at start-up BrainOS asks the
decoder what it has kept, and when every set of frequencies was calibrated
today, with the window the decoder is running with, that is used and the
calibration is not shown. Calibrating from Settings always makes a new one,
which replaces it.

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
| F8 | debug mode: the keyboard and the mouse work only while it is on |
| F2 | demo console |
| F3 | mute |
| F11 | fullscreen |
| Ctrl+Shift+Q | quit (the escape hatch) |

Mouse: pointing focuses, click selects, right-click goes back. The keyboard
and the mouse work in debug mode (F8) only; without it BrainOS answers to the
eyes and the decoder.

## Architecture

```
 Keyboard  Mouse                      Gaze      SSVEP       External process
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
| `src/core/input` | `BrainCommand`, the `InputEngine` bus, keyboard / mouse adapters |
| `src/core/intent` | `BrainSignal`, `IntentEngine`, the swappable `IntentPolicy` |
| `src/core/focus` | `FocusManager`, spatial navigation, `<Focusable>` / `useFocusable`, focus state store |
| `src/core/context` | contextual actions: `ContextRegistry`, `ContextEngine` (entity, slots, confirmation, paging) |
| `src/core/agent` | `CodingAgent` interface, agent events, session reducer, `AgentController`, OpenCode and mock adapters |
| `src/core/scene` | `SceneBridge` for an external 3D tool, the Blender bridge, `SceneController` (snapshot, undo checkpoints) |
| `src/core/stimulus` | SSVEP stimulus: which slot flickers at which frequency, and the flicker itself |
| `src/core/gaze` | adapter for the native eye tracker, the source setting, the calibration sequence |
| `src/core/websocket` | `CommandTransport` interface, native and relay transports, the external command adapter |
| `src/core/apps` | apps installed from the Store: fetching from GitHub, validation, loading into the registry |
| `src/core/modules` | `BrainModule` type, the module registry, and the SDK handed to installed apps |
| `src/core/system` | `SystemBridge`: the only place React touches the host OS |
| `src/core/shell` | command router, open/close, back-handler stack |
| `src/core/sound` | synthesised placeholder sounds, replaceable with samples |
| `src/core/runtime.ts` | composition root that wires the above together |
| `src/modules/*` | the apps; each folder is self-contained |
| `src/components/shell` | system bar, module host (launch transition), overlays |
| `src-tauri/src` | `system.rs` (commands), `platform.rs` (per-OS code), `socket.rs` (WebSocket server), `services.rs` (allowlisted helper programs), `gaze/` (native eye tracking), `apps.rs` (installed apps on disk) |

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
target directly (`FOCUS` then `SELECT`), `KeyboardPolicy` for the keys of
the on-screen keyboard (`TEXT`). Replace any of them with `intentEngine.setPolicy(policy, mode)`;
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
// src/modules/timer/index.tsx
export const timerModule = defineModule({
  id: "timer",
  name: "Timer",
  description: "Count down hands-free",
  icon: <Timer />,
  accent: "#7bdc96",
  order: 90,
  component: lazyModule(() => import("./TimerApp")),
});
```

Register it (`moduleRegistry.register(timerModule)`, or add it to the list in
`src/modules/index.ts`). The home tile, the `OPEN timer` command, the launch
transition and the focus scope follow from the registry entry. Inside the app,
use `<Focusable>` / `FocusButton` / `TextTarget` and it is controllable from
every input source. `moduleRegistry.setStatus(id, { status, notifications })`
updates the tile.

## External control

The desktop app listens on `ws://127.0.0.1:8765` (localhost only; change the
port with `BRAINOS_WS_PORT`). Connections from web pages (those that send an
`Origin` header) are refused, because this endpoint can drive the whole shell,
including installing apps. Send JSON text frames, one message or an array:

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
| `state` | on connect and on request: active module, focus, every on-screen target with its normalised rectangle, the current context, and what is flickering (`stimulus`, as in the event below) |
| `context` | the entity or the four action slots changed: `{ id, label, entity, confirming, slots }` |
| `focus` | focus moved |
| `module` | a module opened or closed |
| `stimulus` | the flicker started, stopped or changed: `active`, `onset` (Unix ms), `refreshHz`, and `targets` (`id`, `position`, `frequency` of each action slot, or of each cell of the SSVEP keyboard while it is open) |
| `intent` | an SSVEP detection was accepted or rejected, with the reason |
| `calibration` | a step of a calibration run of the SSVEP keyboard: `state` (`start`, `trial`, `rest`, `end`, `cancel`), `frequencies` on start, `cue` on a trial. A decoder answers with `{ "calibration": "ready", "trialSeconds": 5.5 }` and, at the end, `{ "calibration": "result", "ok", "threshold", "correct", "total", "message" }` |
| `gaze` | about 10 times a second while BrainOS itself tracks the eyes (webcam or pointer source): `{ x, y, confidence, target }`, smoothed, `x`/`y` 0–1 across the window. Not sent for the external source, which already knows |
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

### SSVEP decoder and keyboard

`tools/eeg/ssvep_decoder.py` is a working decoder for a Unicorn Hybrid Black
streamed through the relay server (`pip install websockets numpy scipy`):

```bash
python tools/eeg/ssvep_decoder.py --window 4
```

The desktop app can run it itself: **Settings → BCI → SSVEP decoder**. The
script is built into the app, written out to its data folder and started with
the Python on the PATH (which needs the three packages above); it starts with
BrainOS from then on and stops with it. If it cannot start, the reason is
shown, and its output is in `decoder/decoder.log` in the app's data folder.

It listens for `stimulus` events to learn which frequencies are on screen,
scores the last `--window` seconds of the parieto-occipital channels against
each with CCA (`tools/eeg/ssvep.py`), and sends `{ "signal": "ssvep", "frequency" }`
once one stands out. It starts over at every onset, so a detection is never
made on signal from before the flicker started. `--dry-run` prints detections
without sending them.

In the Keyboard module, **SSVEP keys** swaps the eye-typed keys for a few
large flickering cells, each a group of keys. Looking at a group opens it and
its keys flicker in turn; after a key the groups come back. **4 cells** uses
the action markers' frequencies and takes three looks a letter; **6 cells**
(8, 9.5, 11, 12.5, 14, 15.5 Hz) takes two. With a 4 s window a look takes
about 6 s. The cells are small, each in its own colour, and pushed out to the
edges of the screen with nothing else flickering or competing for the eyes:
in this mode the action row is hidden. The tree (letters, space, delete, a few
marks, accent, shift) is data in `src/core/keyboard/ssvepKeys.ts`.

Four predicted words sit still in the middle of the screen, and resting the
eyes on one types it (the keyboard's "time on a key"). Whenever an OpenAI key
is saved in Settings and there is a connection, the words come from the model,
which reads the sentence and so can offer the next word before any of it is
typed (`src/core/keyboard/aiWords.ts`, one request per change of the text,
whatever the Suggestions switch says and outside the daily allowance); the
built-in word list shows at once and stands in whenever the model has not
answered or cannot be asked.

The groups are always the same letters in the same cells, in alphabetical
order, so where a letter is can be learnt once.

**Settings → BCI → SSVEP calibration** finds the decoder's threshold, the way
the eye tracker is calibrated: a screen of its own, with the keyboard's cells
exactly as they are typed on. It runs every set of frequencies BrainOS
flickers, one after the other: the four of the action markers (which the
four-key keyboard shares), then the six of the six-key keyboard. One cell at
a time is marked as the one to look at while all of them flicker, and now and
then the middle of the screen instead. BrainOS sends the decoder each step
(`calibration` events: `start` with the frequencies, `trial` with the cued
one, `rest`, `end`); the decoder scores every look, takes the threshold
half-way between what a looked-at cell scores and what the others reach,
keeps it per set in `tools/eeg/ssvep_calibration.json` for the next start, and
answers with how many looks it told apart. A run takes about four minutes.
The decoder also says, about once a second, whether EEG is reaching it
(`{ "decoder": { "streaming", "samplesPerSecond" } }`), and during a run how
each look went (`{ "calibration": "look", "recorded", "right" }`). The
calibration screen shows both: whether the headset's signal is arriving, how
many looks were recorded, and in how many the key looked at scored highest. A
set does not start without a signal (it waits twenty seconds, then says so),
and a run stops when three looks in a row are lost. Settings and the keyboard
say when the decoder is running but the headset is not.
BrainOS can also ask what is kept for a set (`state: "query"` with the
frequencies; the answer is `{ "calibration": "saved", "found", "today",
"threshold", … }`), which is how a calibration made earlier in the day is
reused at start-up.

The transport is behind `CommandTransport` (`start`, `stop`, `send`); swapping
WebSockets for another channel means writing one class.

## Eye tracking

Settings → Eye tracking → **Source** chooses where gaze comes from:

| Source | What it is |
|---|---|
| Webcam | the built-in tracker: an ordinary webcam, read natively. Needs a calibration |
| External | a tracker in another process sending `{ "signal": "gaze", … }` over the socket. These samples are accepted whatever the source says |
| Pointer | simulator: the mouse stands in for the eyes. Never resumes after a restart |

Whatever the source, gaze only sets the gaze target. It never selects.

### Webcam

1. `npm run models` once (see below), then start the desktop app.
2. Settings → Eye tracking → Source → **Webcam**, and pick the camera if
   there is more than one. The status line and the system bar say what the
   tracker sees: `starting`, `no face`, `uncalibrated`, `tracking`, or the
   error.
3. **Calibrate**. Look at the dot, then select (Enter, a click, a switch:
   any input) while you are looking at it, and keep looking until the ring
   has closed. Sixteen dots are fitted, each visited twice: a second look
   from another direction tells the fit more than a longer first one. A dot you blinked through or looked
   away from is asked for once more. Then one dot in the middle: select,
   keep looking at it for a few seconds and slowly turn your head a little
   (a marker shows how far: keep it inside the box), which teaches the tracker to allow for
   head movement. Five more dots only measure the result: the average error
   shown is on those. **Accept** or **Redo** with any input. Back cancels.
4. **Show gaze point** (or F1) draws a marker where BrainOS thinks you are
   looking.

Below the Calibrate button, **Live view** shows what the tracker sees in
real time, before any calibration: both irises moving inside the eyes (the
disc is the mesh's iris, the white ring the pupil measured from the pixels),
the lids closing on a blink, both gaze networks' directions, the head pose and
the face score. If the irises
there do not follow your eyes, no calibration will help: fix the light or
the camera position first.

The calibration is saved and reused at the next start. It belongs to one
camera and one screen size, and is dropped when either changes. Recalibrate
after moving the camera, the screen or your seat, and after switching between
windowed and fullscreen: dots are shown inside the window, so a windowed
calibration only covers that part of the screen.

How it works: the Rust side captures 1280×720 at 30 fps on its own thread,
finds the face (MediaPipe BlazeFace) and reads 478 landmarks including the
irises (MediaPipe FaceMesh V2) with ONNX Runtime. From those it takes three
readings of the eyes themselves: the mesh's iris position
within each eye; the pupil measured directly in the frame's pixels inside
the eyelid outline; and the output of a pretrained gaze network (Intel
gaze-estimation-adas-0002) run on the two eye images. A fourth reading
comes from a network that looks at the whole face (MobileOne-S0 trained on
Gaze360) and returns the gaze direction relative to the camera, head
included. Head yaw and pitch and eye openness complete the frame's features. A
ridge regression fitted during calibration turns those into a screen point,
which is filtered, mapped into the window and sent to the webview as a
`brainos://gaze` event. While you use BrainOS, every target you select with
another input counts as a place you were looking, and nudges the mapping
back if it has drifted. The tracker also measures where your head is in the
picture, not only how it is turned, because sinking in the chair or leaning
in shifts the reading (mostly up and down); and a gaze point that stays
outside the window is slowly pulled back to its edge.

Landmarks are noisy: the whole screen corresponds to about a fifth of an eye
width of iris travel, so a hundredth of an eye width of error is a few
percent of the screen. Several things work against that. The face is read
through a crop placed from the eyes the same way every frame, so the
readings do not shift when the head moves and comes back. Each frame's
landmarks are averaged over three slightly shifted crops. The calibration
chooses its own model by cross-validation (both eyes or only the one the
camera reads well, which of the four readings
to trust, linear or quadratic, with or without head pose and lids), so noise
is not fitted as if it were signal and a reading that does not work for this
face, camera or light is simply not used. A fit made from noisy readings
plays safe and lands short of the top and bottom rows, so each axis is
stretched by what left-out dots show to be missing. And
the smoothing is a fixation filter sized from the shake measured during
calibration: heavy while the eyes rest, jumping at once when they move.
Gaze also reaches for the nearest target within the calibration's measured
error (up to 160 px) instead of a fixed 24 px.

The calibration result names the model chosen and the shake at rest. The
raw session (features per frame, no images) is saved next to the
calibration as `gaze-calibration-session.json`, for tuning. Blinks and a lost face drop the confidence to zero
rather than moving the point. Details: [docs/architecture.md](docs/architecture.md#native-eye-tracking).

**Models.** `npm run models` downloads five files into
`src-tauri/resources/models/` (git-ignored, bundled with the app), each
checked against its SHA-256. They are ONNX exports of Google's MediaPipe
face detector and face mesh and of Intel's gaze-estimation-adas-0002, all
Apache-2.0, and a full-face gaze network from yakhyo/gaze-estimation. That
last one was trained on Gaze360, whose data is licensed for non-commercial
research only, so builds that include it are for research and demos, not
for commercial use; see the README in that folder. ONNX Runtime is linked statically into the app, so there is no
runtime library to ship; the first build downloads it.

**Camera permission.**

- macOS asks the first time the webcam source is started
  (`NSCameraUsageDescription` comes from `src-tauri/Info.plist`). This needs
  the bundled app: `npm run app` runs a bare binary that macOS cannot
  attribute a camera request to, so no prompt appears. Build and open a
  debug bundle instead:
  `npm run tauri build -- --debug --bundles app`, then
  `codesign --force --deep -s - src-tauri/target/debug/bundle/macos/BrainOS.app`
  and `open` it. If access was denied: System Settings → Privacy &
  Security → Camera. A rebuilt bundle may be asked again.
- Windows: Settings → Privacy & security → Camera → "Let desktop apps access
  your camera" must be on; BrainOS says so when it is not.
- Linux: the user needs access to `/dev/video*` (usually the `video` group).

Images never leave the process and are never stored.

**Native commands** (through `SystemBridge`, never `invoke` from the UI):

| Command | |
|---|---|
| `gaze_list_cameras` | `[{ id, name }]` |
| `gaze_start { camera }` | starts the tracker thread; an empty id is the first camera |
| `gaze_stop` | stops it and releases the camera (also done on exit) |
| `gaze_status` | the last status, same shape as the event |
| `gaze_calibration_begin` | starts a run; returns the window's rectangle in screen pixels |
| `gaze_calibration_point { x, y, validation, durationMs, head }` | collects while the user looks at that screen pixel; the first 300 ms are discarded; returns `{ samples, ok, spread }` |
| `gaze_calibration_finish` | fits, applies and saves; returns the error per dot, `fitError`, `validationError`, `jitter` (px) and the `model` chosen |
| `gaze_calibration_clear` | forgets the calibration |
| `gaze_confirm_look { x, y }` | the user just chose the target centred there (window fractions) with another input; corrects drift, returns whether it was believed |

| Event | Payload |
|---|---|
| `brainos://gaze` | `{ x, y, confidence, timestamp }` at camera rate; `x`/`y` 0–1 across the window |
| `brainos://gaze-features` | the raw per-frame features (`irisL`, `irisR`, `pupilL`, `pupilR`, `gaze`, `yaw`, `pitch`, `openness`, `score`), or `null` with no face; drives the live view in Settings and flows before calibration too |
| `brainos://gaze-status` | `{ state: "off" \| "starting" \| "tracking" \| "no-face" \| "uncalibrated" \| "error", camera, fps, error, accuracy }`; `accuracy` is the calibration's measured error in px |

**Without a camera.** `BRAINOS_GAZE_RECORD=session.jsonl npm run app` writes
each frame's features to a file; `BRAINOS_GAZE_REPLAY=session.jsonl npm run app`
plays one back in place of the camera, through the same calibration,
filtering and events. `cargo test` needs neither a camera nor the models;
`cargo test --no-default-features` builds without the camera and ONNX crates
at all. With the models fetched, this runs them on a photo:

```bash
cd src-tauri
BRAINOS_GAZE_MODELS=resources/models BRAINOS_GAZE_TEST_IMAGE=face.ppm \
  cargo test -- --ignored models_find_a_face
```

## Simulators

- **Demo console (F2)** floats over any screen: send every command, open and
  close apps, start and tune the SSVEP flicker, fire detections (strong,
  weak, on the gazed target), drive gaze.
- **Context actions** group (in the console): "Gaze → next entity"
  and "SSVEP 8 Hz → N" … "SSVEP 15 Hz → E" rehearse the hybrid flow through
  the Intent Engine.
- **Brain module** draws each command travelling from its source through the
  engines, with the intent decision, the targets as the focus system sees
  them, and an illustrative EEG trace.
- **Gaze follows pointer** (the Pointer source) turns the mouse into an eye tracker.
- **Gaze replay** (`BRAINOS_GAZE_REPLAY`) plays a recorded webcam session.
- **Dwell controls** (scroll and zoom on the right edge of the Code page):
  rest the pointer or simulated gaze on one for about a second and it
  acts until you move away. `npm run send -- look code.view.down` does the
  same over the socket.

## Known limits

- The EEG trace in the Brain module is synthetic. BrainOS receives decisions
  from a decoder; it does not process EEG.
- Apps from the Store run with the same access as BrainOS. The permissions
  an app lists are shown, not enforced; only apps marked "Backed by BrainOS"
  have been reviewed. In the browser preview an installed app lasts until
  the page is reloaded.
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
- The on-screen keyboard is a prototype: the Keyboard module, and the key at
  the end of every text field, which opens it over the module. Its word
  prediction is Spanish only, and it has not been tried with a real eye
  tracker: how it copes with an aim that is off (Aim, learning while
  typing, large keys) is measured in a simulation, not with people. Files lists the real home folder
  in the desktop app (read-only) and sample data in the browser.
- The Browser module shows pages in a read-only frame; sites that forbid
  framing need "Open in system browser".
- Network status comes from the webview (`navigator.onLine`), not the OS.
- Webcam eye tracking is accurate to roughly 2–5° of visual angle. That is
  fine for tiles, panels and action slots, and marginal for small elements in
  the Code preview; there the hybrid flow helps: gaze picks the element, an SSVEP
  picks the action. Small head movements are allowed for (the head step of
  the calibration, and drift correction from what you select), but changing
  seat or moving the camera means calibrating again. Glasses glare, low
  light and a camera far below eye level all cost accuracy. More camera
  resolution does not help much: the landmark model looks at a 256-pixel
  crop of the face.
- The webcam source has been run end to end on recorded feature sessions and
  its models on a still photo, on macOS. It has not yet been tuned in front
  of a live camera, and the Windows and Linux camera paths are untested. On
  Windows, check whether the build places a `DirectML.dll` beside the
  executable; if it does, it has to ship with the app.
- The Tobii backend is a documented stub behind the `tobii` cargo feature.
- macOS release bundles have not been built from this repository yet; the
  platform-specific code is confined to `src-tauri/src/platform.rs` and
  `src-tauri/src/gaze/webcam.rs`.
