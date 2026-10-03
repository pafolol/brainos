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
   that target the entity.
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
