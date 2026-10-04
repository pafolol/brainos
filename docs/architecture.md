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
| `keyboard` | a key target (`key:<text>`) | `KeyboardPolicy` | `TEXT`; for an on-screen keyboard, which does not exist yet |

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
   flicker. Without an eye tracker a pointer can stand in for the eyes.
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
