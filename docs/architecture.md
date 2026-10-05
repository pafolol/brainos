# BrainOS interaction architecture

How something a person does (or thinks) becomes a tool call by an agent, and
where a real SSVEP decoder plugs in.

```
 Input            keyboard · mouse · controller · gaze samples · SSVEP detections · external process
   │
   ▼
 Intent           IntentEngine: one policy per interaction mode decides whether
   │              a signal amounts to intent, and emits BrainCommands
   ▼
 Command          InputEngine (bus) → commandRouter (the only place commands get meaning)
   │
   ▼
 Focus / entity   FocusManager: spatial targets, five independent states.
   │              ContextEngine: the entity = the target the user has settled on
   ▼
 Context          ContextRegistry: module + entity + state → ActionContext
   │
   ▼
 Context actions  up to four slots (`context-action-1…4`), named in a row; each has a
   │              coloured marker at one edge of the screen that flickers at its own rate
   │
   ▼
 Agent            AgentController → CodingAgent (OpenCode, mock, …)
   │
   ▼
 Tool execution   the agent reads, edits, runs; events flow back up as AgentEvents
                  → session status → a new context → new actions
```

Each layer only knows the one below it through an interface. A module never
sees a key, a gaze sample or an SSVEP; an input adapter never sees a module.

## 1. Input → command

Adapters (`src/core/input/adapters`, `src/core/websocket`) translate devices
into `BrainCommand`s and call `inputEngine.dispatch(command, source)`.

```
MOVE_UP MOVE_DOWN MOVE_LEFT MOVE_RIGHT  SELECT  BACK  HOME
FOCUS {target}   OPEN {target}   ACTIVATE {target}   CLOSE {target?}
TEXT {value}     SYSTEM {action}
```

`ACTIVATE` runs a target's action **without moving focus to it**. It exists
for contextual actions: choosing "Restyle" must not drag focus (or gaze
attention) away from the element being restyled. Number keys 1–4 send
`ACTIVATE context-action-N`, as a keyboard stand-in for an SSVEP at that
slot's frequency.

## 2. Signals → intent

Signals are evidence, not commands (`src/core/intent`):

```ts
intentEngine.signal({ kind: "gaze", x, y, confidence })      // where
intentEngine.signal({ kind: "ssvep", target, confidence })   // which
```

Gaze only updates `gazeTarget`.

**SSVEP** (steady-state visually evoked potential) is how the brain picks an
action. Each of the four actions has a marker that flickers at its own
frequency; looking at one makes the visual cortex oscillate at that
frequency, and the decoder reports which frequency it found. BrainOS matches
the frequency to the slot whose marker flickers at it (within 0.5 Hz). Unlike a P300, nothing has to be flashed
in a sequence and timed against the EEG: the stimulus runs continuously, and
the answer is "which of four frequencies", which is why there are four slots.

A detection is classified by what its target is, and that picks the policy:

| Mode | Target | Policy | Result |
|---|---|---|---|
| `navigation` | anything that is not an action slot | `NavigationPolicy` | `FOCUS` then `SELECT`; optional gaze agreement. BrainOS only flickers the slots, so this is reached by simulators and by decoders that name a target directly. A frequency that matches no slot is refused here |
| `context-menu` | an action slot | `ContextMenuPolicy` | `ACTIVATE slot`, focus untouched |
| `confirmation` | an action slot while confirming something destructive | `ConfirmationPolicy` | as above, but needs ≥ 80% confidence |
| `keyboard` | a key target (`key:<text>`) | `KeyboardPolicy` | `TEXT`, typed by the on-screen keyboard (below) |

`intentEngine.setPolicy(policy, mode)` replaces any of them. The **hybrid
gaze + SSVEP** model is not a separate policy: it is the combination of the
entity tracking in the next section with `ContextMenuPolicy`.

## 3. Focus and the entity

Anything controllable is a focus target (`<Focusable>`), with five separate
states: focused, hovered, gaze-targeted, stimulated, selected.

The **entity** is the target contextual actions apply to
(`ContextEngine`, `src/core/context`). How it gets chosen depends on what is
doing the choosing:

- **Keys, a controller or a command:** the entity follows focus, once focus
  has rested on a target for 280 ms.
- **`SELECT`** on a previewed page element sets it immediately.
- **The eyes** (or a pointer standing in for them) choose it only through
  the selection mode below. Looking around, however long, selects nothing.

Action slots, their markers and controls (scroll, zoom, the status island,
Start selection) are never entities, so attention on them leaves the entity
as it is.

### Selecting with the eyes

Looking is not choosing, so selecting is a mode the user switches on
(`src/core/focus/selection.ts`, `src/components/shell/SelectionButton.tsx`):

1. **Stare at "Start selection"** (top left of every screen) for 3 seconds.
   The button fills as the stare goes on, and then reads "Look at
   something". The long stare is deliberate: eyes pass over that corner all
   the time.
2. **Rest the eyes on the thing to select** for the dwell time (0.9 s by
   default; the same setting the scroll and zoom controls use). A frame
   closes in on it during the wait. Moving to something else starts the wait
   again; only an unbroken rest selects.
3. **It is selected.** Selecting switches itself off and the row shows that
   thing's actions. After a pause for reading them, the markers start to
   flicker.

Resting on the action row itself in step 2 selects "the actions as they
are" without changing the entity. That is how actions that are not about
one thing (Accept, Undo, Allow) are reached.

Selecting switches off by itself after 15 seconds with nothing looked at,
when the screen changes, or when the button is selected again. Both waits
are in Settings → Eye tracking.

### Dwell controls: acting with the eyes alone

Some things are continuous (scrolling, zooming) and do not fit "select an
action". For those there are dwell controls
(`src/components/ui/DwellControl.tsx`, logic in `src/core/focus/dwell.ts`):
rest your eyes on one and it acts until you look away.

What keeps them from firing by accident (the "Midas touch"):

- **A wait before anything happens.** Attention must rest on the control for
  900 ms. A glance passing over it does nothing. A ring fills during the
  wait, so the user can see it coming and look away.
- **Once running, it tolerates a brief look away.** Eyes wander and
  trackers drop samples, so a running control carries on for up to 0.7 s
  with attention elsewhere, then stops. Starting again needs a fresh wait.
  The cost is overshoot: it keeps moving for that long after you look away
  on purpose. Set the tolerance to 0 to stop at once.
- **Only time spent looking counts towards the wait**, so glancing away and
  back neither restarts it nor shortens it, and nothing moves until the
  wait is complete.
- **All four timings are the user's** (Settings → Eye tracking): the wait,
  the tolerance, the scroll speed and the scroll step.
- **They sit at the edge**, away from the content being read.
- **They are controls, not content.** Targets marked with the `control`
  action (dwell controls, the status island) never become the entity, so
  looking at "scroll down" does not deselect what you had selected.

A dwell control reads attention from the focus system (gaze-targeted, or
hovered when a pointer stands in for the eyes), never from a device.
`SELECT` on one (Enter, a click) performs a single step instead.

The Code preview uses four of them: scroll up, scroll down, zoom in, zoom
out. BrainOS scrolls and zooms the page itself, and re-measures the element
targets as it moves.

### Typing with the eyes: the on-screen keyboard

The Keyboard module (`src/modules/keyboard`) is a page of text above a
keyboard made to be typed by looking (`src/components/keyboard/GazeKeyboard.tsx`).
Each key is a dwell, like the controls above, with three differences
(`src/core/keyboard/dwellKey.ts`):

- **It presses once.** When the wait is complete the key types and is then
  spent until attention leaves it. A long stare never types twice; a double
  letter takes looking away and back.
- **Its own timings.** 1 s on a key by default, adjustable from 0.4 to 2.5 s
  on the page itself ("Time on a key"); a look away of up to 0.3 s (a blink,
  a sample on the next key) keeps the wait.
- **Pause.** While paused only the Pause key answers to a stare, so the user
  can read what they wrote, or rest, without typing.

The layout is 11 columns and four rows, so keys stay large enough for a
webcam tracker's error, with Spanish letters (ñ, an accent key for the next
vowel) and a row of four predicted words above it. Prediction
(`src/core/keyboard/text.ts`) completes the word being typed without regard
to accents or case, puts the words the user has typed before the built-in
list, and remembers them across restarts (`src/stores/keyboardStore.ts`).
A mark after an accepted word goes against it ("hola, "), and a sentence
starts with a capital on its own.

Keys are controls: looking at them never changes the entity. Keys that type
text have the ids `key:<text>` (`key: ` for space, `key:` for delete), so
an SSVEP decoder that names one goes through `KeyboardPolicy` and becomes a
`TEXT` command; every key, and the page, accept `TEXT` while focused, so a
physical keyboard and a paste type into the same text with the same rules.
The page's contextual actions are Speak (read aloud, Spanish voice), Copy
and Clear.

**In every other module.** Every text field (`TextTarget`: the address in
Browser, the prompts in Code and 3D, the command line in Terminal, the
fields in Settings) ends in a keyboard key, pressed like any other key by
resting the eyes on it. It opens the same keyboard over the module
(`src/components/keyboard/KeyboardSheet.tsx`), typing into that field's own
value, so the module sees ordinary edits and nothing in it changed but a
label. While open the sheet owns focus in a scope of its own
(`overlay:keyboard`, like calibration), so the eyes cannot press anything
behind it; Done, Back, or the module closing hands focus back. The last
key of the bottom row is the field's own submit, named for what it does
(Go, Send, Run, Save), and closes the sheet; Submit, Done and Clear are
also contextual actions, so a decoder reaches them through the markers.

A field can be **plain** (`TextTarget plain`, the default for monospaced
fields): typed exactly as pressed, with no capital at the start, no word
suggestions, nothing learned, and marks left where they fall, for
addresses, commands, paths and keys. Digits and the symbols those need
(`@ # % & * - _ + = / :` and more) are on a second page, behind `123`.

### When the eyes' aim is off

An eye that turns (strabismus), a calibration made with the head somewhere
else, or a tracker that has drifted all look the same to a keyboard: the
gaze lands a fixed distance from where the user looks, on the key beside
the one meant. Noise makes it worse at the edges. Three things deal with it:

- **Aim** (a key in the keyboard's header). One stare at a dot for 2.5 s
  measures the whole offset, however large, and every gaze sample is
  corrected for it from then on (`src/core/gaze/aim.ts`, applied in the
  Intent Engine through the runtime's `adjust`).
- **Learning while typing.** A key pressed by the eyes and not followed by
  Delete was meant, and the user was looking at its centre: where the gaze
  rested while it filled, minus that centre, is the remaining error, and a
  third of it is corrected. This keeps the aim tuned as the head settles,
  but it only sees errors smaller than a key, so a large offset needs Aim
  first. It is off for the pointer simulator, and forgotten when the gaze
  source changes or a new calibration is made.
- **Large keys** (`keyboard.size`, "Bigger keys" in the header): six big
  groups of five, alphabetical; a letter is two looks, its group and then
  the letter. On "auto" they are used for the webcam unless its calibration
  is within 60 px.

`src/core/keyboard/__tests__/deviation.test.ts` simulates typing a phrase
with a constant offset and a slow wander through the same smoothing,
hit-test and dwell as the app, on the keys where the page puts them
(`placeKeys`, checked against the page to the pixel). Characters right, at
1920x1080 with a 40 px wander:

| Offset | Compact | Compact, learning | Large, learning | After Aim, compact | After Aim, large |
|---|---|---|---|---|---|
| 0 px | 100% | 100% | 100% | 99% | 100% |
| 100 px | 67% | 96% | 100% | 99% | 100% |
| 150 px | 23% | 90% | 100% | 99% | 100% |
| 250 px | 4% | 39% | 91% | 99% | 100% |

A letter takes about 1.4 s with compact keys and 2.1 s with large ones, at
the default 1 s on a key. With a heavier wander (70 px) compact keys stay
near 90% even after Aim, and large keys near 98%: the wander, unlike the
offset, cannot be corrected, only outsized.

## 4. Context and contextual actions

Modules publish providers; the shell contains no module-specific actions:

```tsx
useContextProvider("code.agent", () => agentContext(view, ops), [view]);            // module-wide
useContextProvider("code.entity", ({ entityId }) => …elementContext(…), [deps], 10); // specific, wins
```

A provider returns `{ id, label, detail, actions: [{ id, label, icon, danger, disabled, execute }] }`.
The engine asks the active scope's providers in priority order, lays the
first answer out in four slots, pages longer lists behind **More**, and asks
for confirmation before any `danger` action.

The slots are focus targets with stable ids, so every input reaches them the
same way: arrows + Enter, click, number key, or SSVEP.

### The row to read, the markers to look at

The action surface has two parts (`src/components/shell/ContextActionBar.tsx`,
`src/core/stimulus/ssvep.ts`):

- **The row** at the bottom of the screen names the four actions. It is for
  reading, and for keyboard, mouse and number keys.
- **The markers** are four plain bars of colour, one at each edge of the
  screen. They carry no text. A marker is what you look at to choose its
  action, and it is the only thing that flickers.

Colour ties the two together: each entry in the row has a badge in its
marker's colour, with an arrow pointing the way. So an action is read once,
in a steady place, and then chosen by looking at a colour, never by reading
a flickering label.

| Slot | Marker | Colour | Key | Default frequency |
|---|---|---|---|---|
| `context-action-1` | top | blue | 1 | 8 Hz |
| `context-action-2` | left | amber | 2 | 10 Hz |
| `context-action-3` | bottom | green | 3 | 12 Hz |
| `context-action-4` | right | pink | 4 | 15 Hz |

The markers are as far apart as the screen allows, so one marker's flicker
stays out of the corner of the eye while looking at another. Modules leave
room for them on every edge. The marker of an empty or disabled slot is
hidden. Markers are controls (`context-stimulus-1…4`): looking at one never
changes the entity. The last slot is **More** whenever there are more than
four actions.

### When the markers flicker

Only after a selection made with the eyes, and not straight away (`Arming`
in `src/core/stimulus/ssvep.ts`):

1. **Something is selected** (a thing, or the action row).
2. **A pause for reading**, 4 seconds by default. The row shows the actions
   and a line under it runs out; nothing flickers. Without the pause the
   markers would pull the eyes away before the user knew which colour they
   wanted. Settings → BCI, "Time to read the actions", 0 to 10 seconds.
3. **The markers flicker until an action is chosen.** There is no time
   limit.

The flicker ends when an action is chosen, when the selection changes by
other means, or when the screen changes. The next choice starts with a new
selection, so resting on a marker can never choose twice, and a
confirmation ("Yes, delete") is always a second deliberate act.

Selecting something with the keyboard does not start the flicker. The
switch in Settings → BCI is still the master: with it off nothing flickers
at all.

How the flicker is produced (`StimulusController`, `src/core/stimulus`):

- **Brightness is a sine of the time since onset**, recomputed on every
  animation frame, not an on/off count of frames. That is what lets any
  frequency be shown on any display (60, 144, 240 Hz), instead of only
  frequencies that divide the refresh rate. The light is the marker's own
  colour.
- **The default set is 8, 10, 12 and 15 Hz**: inside the band where the
  response is strongest, 2 Hz or more apart, and none is double another, so
  one marker's second harmonic is not a different marker. Settings → BCI
  changes each frequency (6–20 Hz) and the flicker strength, and warns about
  sets a decoder would confuse.
- **It never resumes by itself after a restart.** Flicker in this range can
  trigger seizures in people with photosensitive epilepsy; do not run it for
  someone who has not been asked.

One known weak spot: the bottom marker sits just under the row, so reading
the row while the markers are running puts that marker close to where the
eyes are. A decoder should need a second or more of steady response before
reporting, and requiring the eye tracker to agree that gaze is on the marker
is the natural next guard.

Contexts shipped:

| Context id | Actions |
|---|---|
| `home.module.focused` | Open · Info · Pin · Back |
| `code.project` (idle) | New task · Continue · Plan first · More (Projects, Test, Model, New session) |
| `code.agent.working` | Status · Stop · Details · Background |
| `code.agent.permission` | Allow · Always allow · Reject · Stop |
| `code.agent.question` | the agent's options · Skip |
| `code.agent.plan` | Accept · Modify · Explain · Cancel |
| `code.agent.changed` | Accept · Test · Modify · Undo |
| `code.agent.tests_passed` | Accept · Modify · What changed · Undo |
| `code.agent.tests_failed` | Fix · Show · Rollback · Ignore |
| `code.agent.error` | Retry · Change model · Details · Dismiss |
| `code.agent.unavailable` | Try again · Use mock agent · Home |
| `code.preview.element.selected` | Edit · Restyle · Move up · More (Ask agent, Delete) |
| `code.file.selected` | Open · Ask agent · Undo all · Accept |

While the agent is working or waiting, its context takes precedence over any
selected entity, so Stop and Allow are never hidden. Back releases a selected
element before it leaves the app.

The 3D module uses the same system for Blender: `three-d.object.selected →
Move · Scale · Material · Ask agent`, with one-selection sub-menus, and the
same agent-state contexts as Code. It needed no change to the shell or the
context engine. See `docs/blender-integration.md`.

### Suggestions from the assistant

Most contextual actions are fixed rules: this situation, these actions. The
exception is what to do next, which the assistant proposes itself
(`src/core/agent/suggestions.ts`). Every task carries an instruction to end
the reply with one line, `NEXT: first | second | third`. BrainOS removes
that line from the visible reply and offers its entries:

- as the suggestion chips above the prompt, and
- as contextual actions: leading the bar when nothing is waiting for a
  decision, and after Accept / Test / Modify / Undo when something is.

Selecting one sends it as the next task. Because the line rides along with
the reply, it costs no extra request. Suggestions are dropped when a new
task starts or the work they built on is undone, and anything too long for a
button is discarded.

The same reply can also carry suggestions for each kind of thing the user
can point at: `FOR image: first | second | third`, one line per kind. In
Code the kinds are heading, text, image, button, link and section
(`src/modules/code/codeUi.ts`). They are stored per kind in the session, so
looking at an image shows image actions and looking at a heading shows
heading actions immediately: nothing is generated at the moment of looking.
Kinds the assistant has not covered yet use built-in suggestions.

### Suggestions for what is on screen

The assistant's follow-ups only arrive with a reply, and only in the modules
that have an assistant. `core/suggest` covers the rest: every module, and
every moment in between.

```
module -> Situation (text + moves) -> SuggestionEngine -> model -> Suggestion[] -> action slots
```

- A module reports its **situation**: a few lines on what is on screen and
  what is pointed at (`modules/*/situation.ts`), and the **moves** a
  suggestion may make there. A move has one string argument and a check on
  it: Browser opens only `https` pages, Files only what the folder lists,
  Terminal only commands its shell knows. In Code and 3D the one move is a
  request to the assistant.
- `SuggestionEngine` waits for the situation to settle, asks the model once
  per situation (answers are remembered), and drops anything naming an
  unknown move or an argument the module refuses.
- An answer that arrives while the user is on the action bar waits until
  they look away, so slots never change under a selection.
- The model is asked from the native side (`src-tauri/src/suggest.rs`) with
  the user's own OpenAI key, kept in the OS keychain. The endpoint, model
  and answer shape are fixed there; the webview supplies only the two texts.
- Off, without a key, offline, past the day's allowance (Settings → Agent)
  or in the browser preview, nothing is asked and the built-in starters and
  the assistant's own follow-ups are what the user sees.

### How the agent modules look

Code and 3D share one layout, built for people who are not technical:

- The **thing being made** fills the screen: the page in Code, the Blender
  viewport in 3D.
- A **status island** at the top says what is happening in plain words
  ("Reading the page", "Making the change", "Almost done"), with a progress
  bar while the assistant works and the result in a sentence when it
  finishes. Selecting it lists the steps of the current task. It is also
  where focus rests, so number keys always choose actions.
- A **prompt** floats at the bottom with one-selection suggestions.
- **Sheets** hold what is only needed sometimes: projects and earlier
  sessions, what changed (the diff), check results, the model list. They
  open from the action bar and close with Back.

Tool names, code, file paths and raw provider errors never appear on the
main screen. Each module translates them in its `islandView.ts`; the shared
pieces are in `src/components/agent/` (`Island`, `Sheet`, `ModelPicker`,
`islandModel`). The progress bar is an estimate from real events (the task
started, each step finished, the summary began), not a timer.

## 5. Agent and tool execution

`AgentController` is the Code module's only way to the agent. It folds
`AgentEvent`s into a session status with a pure reducer, and the contexts in
the table above are a pure function of that status
(`src/modules/code/contexts.ts`). See `docs/opencode-integration.md` for the
OpenCode adapter.

Text for a task comes in as `TEXT` commands to a `TextTarget`, so it can come
from a physical keyboard, an on-screen keyboard, word prediction, speech or an
external process without the Code module changing. Suggested tasks and
element actions let a task be given with a single selection and no typing.

### Gaze-targeted UI editing

The project's page is rendered in a sandboxed, script-less frame that never
takes input. BrainOS reads its DOM and lays a focus target over each leaf
element a person would point at (`src/modules/code/PreviewPane.tsx`), with a
CSS path for the agent. From then on an element is an ordinary target: arrows
reach it, gaze lands on it, and it becomes the
entity. This works because the preview is BrainOS-controlled and same-origin;
cross-origin pages are out of scope.

## Connecting a real SSVEP decoder

The decoder is an external process. It connects to `ws://127.0.0.1:8765` and
needs nothing but the socket protocol. **Code, 3D and every other module are
untouched**, because they only ever see commands and contexts.

1. **Know what flickers, and at what rate.** Turn the flicker on (Settings
   → BCI, or the demo console). It then runs whenever the user has selected
   something with the eyes, and BrainOS reports every start, stop and change:
   `{ "event": "stimulus", "active": true, "onset": <unix ms>, "refreshHz": 144,
   "targets": [{ "id": "context-action-1", "position": "N", "frequency": 8 }, …] }`.
   Every slot's phase is zero at `onset`, taken in the animation frame the
   flicker started on. `refreshHz` is the measured refresh rate of the
   display (0 in the first event, before it has been measured). These
   frequencies are the classes the decoder has to tell apart. While
   `active` is false nothing is flickering, so nothing should be reported.
2. **Know what the actions are (optional).** On connect, and on request,
   BrainOS sends `state`; a `context` event follows every change, with the
   entity and the four slots and their labels. A decoder does not need this
   to work, but it tells it which slots are empty and so cannot be meant.
3. **Report the eyes.** `{ "signal": "gaze", "x": 0.52, "y": 0.31, "confidence": 0.94 }`
   at tracker rate. BrainOS smooths and hit-tests it; staring at Start
   selection and then at a target is what selects, and what starts the
   flicker. With the built-in webcam tracker there is nothing to send:
   BrainOS tracks the eyes itself and reports them to the decoder as `gaze`
   events (about 10 Hz), for gaze agreement on the decoder's side. Without
   any tracker a pointer can stand in for the eyes.
4. **Report the detection**, in whichever form suits the decoder:
   `{ "signal": "ssvep", "frequency": 10, "confidence": 0.92 }`, or
   `"position": "W"` (or 1–4), or `"target": "context-action-2"`.
   BrainOS matches a frequency to the slot within 0.5 Hz of it. The Intent
   Engine applies the policy for that slot and, if it accepts, dispatches
   `ACTIVATE context-action-2`. An `intent` event reports the decision and
   the reason either way. Report only when the decoder is confident: there
   is no "nothing selected" class on BrainOS's side beyond the confidence
   threshold (Settings → BCI, 60% by default; 80% to confirm something
   destructive).

That is the whole integration. To change how evidence is weighed (evidence
accumulation, requiring gaze on the slot, a different confirmation rule), write an
`IntentPolicy` and register it for the mode; nothing downstream changes.

### Rehearsing it without hardware

Everything below goes through the same Intent Engine entry points.

| Tool | Gaze | SSVEP |
|---|---|---|
| Demo console (F2) / Demo module, "Context actions" | "Start selection", "Select → next entity" | "SSVEP 8 Hz → N" … "SSVEP 15 Hz → E", "Weak SSVEP → N" |
| `npm run send --` | `look code.preview.el.2` or `gaze 0.5 0.3 0.9` | `ssvep 10hz 0.92`, `ssvep W 0.92` or `ssvep context-action-2 0.92` |
| `python tools/brainos_client.py` | same words | same words |
| Keyboard | arrows + dwell | keys 1–4 (`ACTIVATE`, skipping the policy) |

`look <target>` is a development aid: BrainOS switches selecting on (as if
Start selection had been stared at), resolves the target to coordinates and
then feeds ordinary gaze samples through the Intent Engine, exactly as a
tracker would. `look shell.select` rehearses the stare on the button itself.

## Native eye tracking

A webcam is enough to produce the gaze samples above. The tracker lives in
the Rust layer (`src-tauri/src/gaze`) and is one more signal source: it ends
in the same `intentEngine.signal({ kind: "gaze", … })` call as an external
tracker, so nothing downstream of the Intent Engine knows it exists, and the
rule that gaze never selects is untouched.

```
 camera frame                                  gaze worker thread (Rust)
   │
   ▼
 GazeSource            webcam: BlazeFace (only to find a face) → FaceMesh V2 with irises
   │                           → pupil from pixels, gaze networks on the eye images and the face
   │                   replay: a recorded session            tobii: stub, cargo feature
   ▼  Reading          Features | Screen point | NoFace
 Pipeline
   confidence          face score × eyes-open; 0 during a blink and for 100 ms after
   calibration         features → screen px (ridge regression) + drift correction
   outlier gate        a one-frame jump is held; a saccade passes on its second frame
   One Euro filter     hard on jitter at rest, light during movement
   viewport mapping    screen px → 0–1 across the webview
   │
   ▼  Tauri events     brainos://gaze { x, y, confidence, timestamp }
   │                   brainos://gaze-status { state, camera, fps, error }
   ▼
 NativeGazeAdapter     src/core/gaze; forwards samples while the source is "webcam"
   │
   ▼
 IntentEngine.signal   exponential smoothing, minConfidence, hit-test → gazeTarget
```

Why native, and why an event: React never touches the OS; camera support
differs across WebView2, WKWebView and WebKitGTK; and inference in the
webview would compete with its animations. An in-process Tauri event is
simpler and faster than looping native samples through the localhost socket,
which stays reserved for other processes.

**Sources.** `GazeSource::next()` blocks for one frame and returns a
`Reading`. The webcam returns `Features`, which need the calibration. A
tracker that already knows the screen point returns `Screen { x, y,
confidence }` and skips it; that variant is the room left for Tobii
(`gaze/tobii.rs`). The worker thread owns the source; commands only touch a
mutex-guarded struct, and nothing runs on tokio.

**Features** (`features.rs`), per frame: the iris centre relative to the
eye's centre, measured along the corner-to-corner axis and across it, both
in eye widths, for both eyes; head yaw and pitch as landmark ratios; eye
openness (lid gap / eye width); the model's face score. Offsets are measured
along the eye's own axis, so head roll does not leak in. The vertical offset
is deliberately not divided by the lid gap: the gap changes with every
glance up or down, the distance between the corners does not.

**Three readings of the eyes.** A recorded calibration showed the mesh's
iris landmarks moving far less than the eye does (the full width of a screen
came to about 0.03 eye widths, against 0.005 of noise), so they are no longer
the only source. `pupil.rs` locates the dark disc of iris and pupil in the
frame's own pixels, inside the eyelid outline: Otsu's threshold splits dark
from light, and a darkness-weighted centroid gives sub-pixel precision with
no learned prior. And `webcam.rs` runs Intel's gaze-estimation-adas-0002 on
a 60×60 crop of each eye, which returns a gaze vector; its head-pose input is
left at zero, so it reports gaze relative to the head and the calibration's
head terms carry the rest. All three go into the features, and the
calibration decides which to use.

**A reading of the whole face.** A second recorded calibration showed none
of the three predicting the horizontal position to better than about 450 px
on a 3840 px screen, and the head sitting differently at the validation dots
than at the fitted ones, which readings taken relative to the head cannot
allow for. So `webcam.rs` also runs a gaze network on a 448×448 crop of the
face (MobileOne-S0 trained on Gaze360, from yakhyo/gaze-estimation). It
scores 90 directions 4° apart for yaw and for pitch; the answer is the
score-weighted average, which is finer than the steps. Because it sees the
head and the eyes together, its direction is relative to the camera. Its
training data is licensed for research only; see
`src-tauri/resources/models/README.md`.

**A crop tied to the eyes** (`webcam.rs`). The mesh runs on a crop around
the face, and its landmarks carry an error that depends on where the face
sits in that crop: on one unchanged photo, moving the crop by 3.5% or
resizing it by 7% moved the iris reading by a tenth of the screen's width
and half its height. The crop used to stay put until the head moved and
then re-centre, which made that error a different constant after every head
movement; recorded calibrations showed it as a mapping that was right at
first and then slid, and as check dots that were all off the same way after
the head step. The crop is now placed from the eyes every frame (3.9 eye
distances wide, centred half an eye distance below the point between them),
so the error is one constant wherever the head is, and the calibration
absorbs it. The eye corners are the mesh's steadiest landmarks, so the crop
does not jitter: on the same photo, readings started from eight different
crops agree to 0.0002 eye widths.

**Speed.** Per frame the mesh runs on three crops nudged a little apart
(their average is steadier than any one), then the eye network and the face
network. The three mesh crops go through as one batch, which gives exactly
what three runs give at well under half the cost. Each network is timed at
load on the accelerator and on the CPU and kept on the faster: small
networks often run slower on a laptop GPU, which spends most of a run moving
data there and back. On a laptop measured while writing this, the models
went from about 60 ms a frame (all on DirectML, mesh run three times) to
about 15 ms with a face in view (all on the CPU, mesh batched), so the loop
now keeps up with its 30 fps camera. `BRAINOS_GAZE_TIMING=1` prints where a frame's time goes;
`cargo test --release -- --ignored model_timings` times each network.

**Steadiness.** The fixation filter is sized from the shake measured at
calibration: a One Euro filter whose resting cutoff goes down to 0.15 Hz for
a shaky point, and a jump to a new fixation only when the median of the last
seven predictions is three shakes away. Frames with the lids part closed are not used. The Intent Engine
then applies an exponential smoothing (0.8) and drops samples under a fixed
confidence (0.5). The confidence is not a setting. The smoothing is, as
"Pointer steadiness" (Settings → Eye tracking: 0.8, 0.88 or 0.93), because
a rough calibration leaves more shake than the filter is sized for, and a
user who finds the point jumpy can trade lag (about 150, 250 or 450 ms) for
calm.

**Confidence.** The face score, multiplied by how open the eyes are compared
with this user's own open eye (a fixed threshold fails across lid shapes). A
blink, and the 100 ms after it, give zero (half-closed lids at most 0.1); so does a lost face. In both
cases the last good point is repeated at that confidence instead of new
coordinates, so the Intent Engine's `minConfidence` filter clears the gaze
and nothing wrong is ever reported with confidence.

**Calibration** (`calibration.rs`). Each dot collects frames for its dwell
and drops the first 300 ms (the saccade and settling). The model is a ridge
regression per screen axis over
`[1, x, y, x², xy, y², yaw, pitch, openness, px, py, gx, gy, fx, fy, hx, hy, hs]`, where
`x`, `y` are the iris offset, `px`, `py` the measured pupil
offset (each from both eyes averaged, or from one eye alone), `gx`, `gy` the eye gaze network's direction and `fx`, `fy` the face
gaze network's yaw and pitch; `hx`, `hy`, `hs` are where the head is in the
frame and how large it is (the point between the eyes and the distance
between them). A recorded calibration fitted on its first pass put every dot
of the second pass, a minute later, about 250 px too low while staying
within 75 px sideways, in every eye reading alike: the head had moved, not
turned, and nothing measured that. Inputs are scaled by how
much they vary from dot to dot, but never by less than twice their noise
within a dot. A calibration cannot determine a full second-order
polynomial in all the inputs, so everything but the iris offset enters
linearly; openness is there because the lids follow the eye, which makes it
a stronger vertical cue than the iris offset. Not every term is used:
candidates built from each reading alone or in pairs, from both eyes or
either one (a camera often reads one eye worse, and averaging it in spoils
the other), with or without
head pose and lids, each at three ridge strengths, are compared by leave-one-dot-out cross-validation (the head step
is left out a stretch at a time and scored frame by frame), and a richer
model is taken only if it predicts left-out data at least 3% better. Noisy
inputs make any such fit predict towards the middle of the screen, so the
chosen model's travel on left-out dots is measured per axis and its weights
are stretched to make up the shortfall (at most 1.6 times). With
noisy landmarks that usually means a simpler model than the data could
nominally support, which is the point. Every usable frame is a row
(a dot's average is used only to score it), which is what makes the **head
step** work: one dot stays in the middle while the user turns their head, so
the target is constant and all the variation is in the features (frames
where the head is turned more than about 20° or nodded more than about 10° from the pose used at the dots are dropped; the overlay shows the head against those limits while it moves:
landmarks are poor there, and nobody uses a screen that way). Sixteen
dots, each visited twice, and the head step are fitted (both visits are left out together in the cross-validation); five more are only scored, and their mean
error is the number shown to the user. The result is saved in the app data
folder with the camera id, the screen size and a format number, and ignored
when any of them differs.

**Drift correction** (`Pipeline::confirm_look`). When a target is chosen by
another input (`SELECT` on the focused target, or an `ACTIVATE` caused by a
SSVEP), the user was almost certainly looking at it. The runtime sends the
target's centre to `gaze_confirm_look`; if the gaze of the last 400 ms was
within a quarter of the window's diagonal of it, a fifth of the difference is
added to a running offset on the model's output. It is an offset only, not a
refit: what drifts in practice is the head settling into a new position,
which shifts the whole mapping. This is evidence flowing *into* the tracker
after a selection made by other means; gaze still never selects.

**Two layers of smoothing.** Rust removes what is specific to this sensor:
single-frame outliers and fixation jitter. The fit measures how far the
prediction shakes while the eye rests on a dot, and the pipeline sizes a
fixation filter from it: a One Euro filter with a cutoff low enough to bring
that shake down to a few pixels, plus a jump rule: when the median of the
last seven predictions is more than three shakes from the smoothed point, the
eyes have moved, and the filter restarts there instead of gliding over. The
Intent Engine then applies an exponential smoothing to every source alike,
about 150 ms of lag at 30 fps at the normal "Pointer steadiness"; it never
needs to fight jitter on its own.

**Screen → viewport** (`mapping.rs`). Calibration targets and predictions
are physical screen pixels in desktop coordinates; the viewport is the
webview's inner position and size in the same units, so the scale factor
cancels out. Fullscreen is the identity on fractions; a windowed build
subtracts the window's origin; a second monitor is just a non-zero origin.
The rectangle is re-read when the window moves or resizes, not per frame.
`gaze_calibration_begin` hands it to the overlay, which is how dots placed
in viewport fractions become the screen pixels the fit is made in.

**Calibration overlay** (`src/components/shell/GazeCalibration.tsx`, sequence
in `src/core/gaze/calibrationPlan.ts`). Each dot waits for the user to confirm, with any input source, that they
are looking at it, and only then collects frames: on a timer the eyes were
sometimes still elsewhere, and those frames taught the fit the wrong thing.
The whole overlay is one focus target, so SELECT from a key, a click, a
switch or an external process confirms; gaze never does. It takes its own focus scope while open, so
nothing underneath can be focused or gazed at, and its Accept and Redo
buttons are ordinary focus targets.

**Replay.** `BRAINOS_GAZE_RECORD` tees each frame's `Features` to a JSON-lines
file; `BRAINOS_GAZE_REPLAY` plays one back as the source. Everything after
inference is therefore testable on a machine with no camera, and the
pipeline's unit tests run that way.

Left open on purpose:

- **Refitting from use.** Drift correction moves an offset. Feeding the
  same (features, target) pairs into the regression itself would also repair
  scale and curvature, at the cost of deciding how much to trust each pair.
- **Tobii** behind the `tobii` cargo feature.
- **Per-user profiles**: the saved calibration is one file keyed by camera
  and screen; a profile id would be a third key.
