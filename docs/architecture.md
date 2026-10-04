# BrainOS interaction architecture

How something a person does (or thinks) becomes a tool call by an agent, and
where a real P300 decoder plugs in.

```
 Input            keyboard · mouse · controller · gaze samples · P300 detections · external process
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
 Context actions  up to four slots (`context-action-1…4`), themselves focus targets
   │
   ▼
 Agent            AgentController → CodingAgent (OpenCode, mock, …)
   │
   ▼
 Tool execution   the agent reads, edits, runs; events flow back up as AgentEvents
                  → session status → a new context → new actions
```

Each layer only knows the one below it through an interface. A module never
sees a key, a gaze sample or a P300; an input adapter never sees a module.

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
`ACTIVATE context-action-N`, as a keyboard stand-in for a P300 on that slot.

## 2. Signals → intent

Signals are evidence, not commands (`src/core/intent`):

```ts
intentEngine.signal({ kind: "gaze", x, y, confidence })      // where
intentEngine.signal({ kind: "p300", target, confidence })    // which
```

Gaze only updates `gazeTarget`. A P300 is classified by what its target is,
and that picks the policy:

| Mode | Target | Policy | Result |
|---|---|---|---|
| `navigation` | any ordinary focus target | `NavigationPolicy` | `FOCUS` then `SELECT`; optional gaze agreement |
| `context-menu` | an action slot | `ContextMenuPolicy` | `ACTIVATE slot`, focus untouched |
| `confirmation` | an action slot while confirming something destructive | `ConfirmationPolicy` | as above, but needs ≥ 80% confidence |
| `keyboard` | a key target (`key:<text>`) | `KeyboardPolicy` | `TEXT`; for the P300 speller, whose on-screen keys do not exist yet |

`intentEngine.setPolicy(policy, mode)` replaces any of them. The **hybrid
gaze + P300** model is not a separate policy: it is the combination of the
entity tracking in the next section with `ContextMenuPolicy`.

## 3. Focus and the entity

Anything controllable is a focus target (`<Focusable>`), with five separate
states: focused, hovered, gaze-targeted, stimulated, selected.

The **entity** is the target contextual actions apply to. The `ContextEngine`
(`src/core/context`) sets it when focus *or* gaze rests on a target for
280 ms. Two rules make it usable:

- **Dwell.** Passing over targets on the way somewhere does not re-target
  (the "Midas touch" problem of gaze interfaces).
- **Action slots are never entities.** Moving focus or gaze to the action
  bar keeps the entity, so "look at the heading, then look at Restyle" works.

`SELECT` on a previewed page element sets the entity immediately.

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
same way: arrows + Enter, click, number key, or P300.

Contexts shipped:

| Context id | Actions |
|---|---|
| `home.module.focused` | Open · Info · Pin · Back |
| `code.project` (idle) | New task · Continue · Preview · More (Plan first, Test, Model, New session) |
| `code.agent.working` | Status · Stop · Details · Background |
| `code.agent.permission` | Allow · Always allow · Reject · Stop |
| `code.agent.question` | the agent's options · Skip |
| `code.agent.plan` | Accept · Modify · Explain · Cancel |
| `code.agent.changed` | Accept · Test · Modify · Undo |
| `code.agent.tests_passed` | Accept · Modify · Preview · Undo |
| `code.agent.tests_failed` | Fix · Show · Rollback · Ignore |
| `code.agent.error` | Retry · Change model · Details · Dismiss |
| `code.agent.unavailable` | Try again · Use mock agent · Home |
| `code.preview.element.selected` | Edit · Restyle · Move up · More (Ask agent, Delete) |
| `code.file.selected` | Open · Ask agent · Undo all · Accept |

While the agent is working or waiting, its context takes precedence over any
selected entity, so Stop and Allow are never hidden. Back releases a selected
element before it leaves the app.

A future `three-d.object.selected → Move · Scale · Material · Ask agent` is
one `useContextProvider` call in the 3D module; nothing else changes.

## 5. Agent and tool execution

`AgentController` is the Code module's only way to the agent. It folds
`AgentEvent`s into a session status with a pure reducer, and the contexts in
the table above are a pure function of that status
(`src/modules/code/contexts.ts`). See `docs/opencode-integration.md` for the
OpenCode adapter.

Text for a task comes in as `TEXT` commands to a `TextTarget`, so it can come
from a physical keyboard, a P300 speller, word prediction, speech or an
external process without the Code module changing. Suggested tasks and
element actions let a task be given with a single selection and no typing.

### Gaze-targeted UI editing

The project's page is rendered in a sandboxed, script-less frame that never
takes input. BrainOS reads its DOM and lays a focus target over each leaf
element a person would point at (`src/modules/code/PreviewPane.tsx`), with a
CSS path for the agent. From then on an element is an ordinary target: arrows
reach it, gaze lands on it, a stimulus can flash it, and it becomes the
entity. This works because the preview is BrainOS-controlled and same-origin;
cross-origin pages are out of scope.

## Connecting a real P300 decoder

The decoder is an external process. It connects to `ws://127.0.0.1:8765` and
needs nothing but the socket protocol. **Code, 3D and every other module are
untouched**, because they only ever see commands and contexts.

1. **Know what can flash.** On connect (and on request) BrainOS sends
   `state`: the on-screen targets with normalised rectangles, and `context`:
   the entity and the four slots with their labels. A `context` event follows
   every change.
2. **Know when it flashed.** Turn on stimulus flashing (Settings → BCI, or
   the demo console). Each flash is reported as
   `{ "event": "stimulus", "targets": [...], "onset": <unix ms>, "durationMs": … }`.
   The onset is taken in the same animation frame that lights the target.
   "Flash actions only" restricts flashing to the action slots.
3. **Report the eyes.** `{ "signal": "gaze", "x": 0.52, "y": 0.31, "confidence": 0.94 }`
   at tracker rate. BrainOS smooths, hit-tests, and after the dwell makes
   that target the entity. With the built-in webcam tracker there is nothing
   to send: BrainOS tracks the eyes itself and reports them to the decoder
   as `gaze` events (about 10 Hz), for gaze agreement on the decoder's side.
4. **Report the detection.** `{ "signal": "p300", "target": "context-action-2", "confidence": 0.92 }`.
   The Intent Engine applies the policy for that target and, if it accepts,
   dispatches `ACTIVATE context-action-2`. An `intent` event reports the
   decision and the reason either way.

That is the whole integration. To change how evidence is weighed (evidence
accumulation, dwell + P300, a different confirmation rule), write an
`IntentPolicy` and register it for the mode; nothing downstream changes.

### Rehearsing it without hardware

Everything below goes through the same Intent Engine entry points.

| Tool | Gaze | P300 |
|---|---|---|
| Demo console (F2) / Demo module, "Context actions" | "Gaze → next entity" | "P300 → action 1…4", "Weak P300 → action 1" |
| `npm run send --` | `look code.preview.el.2` or `gaze 0.5 0.3 0.9` | `p300 context-action-2 0.92` |
| `python tools/brainos_client.py` | same words | same words |
| Keyboard | arrows + dwell | keys 1–4 (`ACTIVATE`, skipping the policy) |

`look <target>` is a development aid: BrainOS resolves the target to
coordinates and then feeds ordinary gaze samples through the Intent Engine,
exactly as a tracker would.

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

**Steadiness.** The fixation filter is sized from the shake measured at
calibration: a One Euro filter whose resting cutoff goes down to 0.15 Hz for
a shaky point, and a jump to a new fixation only when the median of the last
seven predictions is three shakes away. The Intent Engine then applies the
user's Smoothing setting (default 70%) and drops samples under their Minimum
confidence (default 70%, which leaves out frames with the lids part closed).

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
P300), the user was almost certainly looking at it. The runtime sends the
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
last five predictions is more than 2.5 shakes from the smoothed point, the
eyes have moved, and the filter restarts there instead of gliding over. The Intent Engine then applies its exponential
smoothing, which is the user's "Smoothing" setting and applies to every
source alike. At the default setting of 50% the second layer adds about one frame of lag
at 30 fps. Raising the setting trades
responsiveness for steadiness; it never needs to fight jitter on its own.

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
