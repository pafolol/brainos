# Blender in BrainOS

The 3D module works in Blender through the same coding agent the Code module
uses, given the Blender MCP tools. BrainOS does not edit the scene itself: it
shows what is in it, turns "what the user is pointing at" into context for the
agent, and keeps undo honest.

Verified on 2026-10-03 with Blender 3.6, the "MCP for Blender" add-on 1.6,
`uvx blender-mcp`, and OpenCode 1.14.46 on Windows. Not run on macOS.

```
              ┌─ OpenCode session ── MCP tools (blender_*) ──> blender-mcp ─┐
 3D module ───┤                                                            ├─> add-on socket :9876 ─> Blender
              └─ SceneBridge (observe, select, undo checkpoints) ──────────┘
```

One add-on, two clients: the agent through its MCP server, and BrainOS
directly. They always see the same Blender.

## Setup

1. Install the add-on in Blender ("MCP for Blender", `blender_mcp.py`) and
   enable it.
2. Have `uvx` on the PATH (it runs `blender-mcp`, the MCP server).
3. Open **3D** in BrainOS. If Blender is not connected, **Open Blender**
   starts it with the add-on's server already running. If Blender is already
   open, start the server from its sidebar ("MCP for Blender" → connect).

Nothing is written to your OpenCode config: BrainOS registers the Blender MCP
server with OpenCode at runtime (`POST /mcp`) for its own workspace.

## What happens when you use it

| You | BrainOS | Agent |
|---|---|---|
| Look at (or focus) an object in the viewport | Makes it the entity, selects it in Blender, shows Move · Scale · Material · Ask agent | |
| Pick Material → Red | Sends one task with the selection as context | Calls `blender_execute_blender_code` and friends |
| Type "make it twice as tall" | Same: "it" is the selection | |
| | Says what is happening in plain words in the status island, with a progress bar; re-reads the viewport while the agent works | |
| Pick Undo | One Blender undo step takes back the whole task | |

The selection the agent is told about is the object being pointed at or,
failing that, the single object selected in Blender. So selecting something
in Blender itself works just as well, and the selection survives moving focus
to the prompt to type.

### The screen

The viewport fills the screen. There is no chat panel and nothing technical
on show:

- **Status island** (top): one line at rest ("Ready", "Cube selected"). While
  the assistant works it grows to show a plain-language step ("Looking at
  the scene", "Making the change", "Almost done") and a progress bar, then
  announces the result in a sentence and shrinks back. Selecting it lists
  the steps of the current task. Tool names, code and raw provider errors
  are never shown; `src/modules/three-d/islandView.ts` translates them.
- **Prompt** (bottom): one field and three one-selection suggestions.
- **Action bar**: the contextual actions, as everywhere else.

The progress bar is an estimate from real events (the task started, each
step finished, the assistant began its summary), not a timer.

### Contexts

| Context id | Actions |
|---|---|
| `three-d.blender.unavailable` | Open Blender · Try again · Home |
| `three-d.agent.unavailable` | Try again · Use mock agent · Home |
| `three-d.scene` | New task · Undo · Refresh · More (Redo, Model, New session) |
| `three-d.object.selected` | Move · Scale · Material · Ask agent |
| `three-d.object.move` | Left · Right · Up · More (Down, Forward, Back) |
| `three-d.object.scale` | Bigger · Smaller · Taller · Wider |
| `three-d.object.material` | Red · Blue · Metal · More (Glass, Wood, White) |
| `three-d.agent.working` | Status · Stop · Details · Background |
| `three-d.agent.permission` / `.question` / `.error` | as in Code |

The sub-menus exist so that a common change is one selection with nothing to
type. Each choice is a single sentence to the agent that names the object
(`Move the object "Cube" by +1 on the world Z axis.`). Back steps out of a
sub-menu, then lets go of the object.

## How BrainOS sees the scene

`src/core/scene/BlenderBridge.ts` talks to the add-on's socket (JSON over TCP
on `127.0.0.1:9876`). A webview cannot open a raw socket, so the desktop
shell provides one generic capability, `local_request(port, payload)`, which
reaches localhost only and knows nothing about Blender.

One `execute_code` call returns everything the viewport needs: each visible
object's name, type, location, dimensions, materials, whether it is selected,
its bounding box projected into the 3D view as a rectangle, and the viewport
image itself (rendered off screen by the add-on, so it works when Blender is
behind other windows). That takes under 100 ms here. The module re-reads it
every 3 s, and every 1.2 s while the agent is working.

Each object becomes a focus target laid over the image, as page elements do
in the Code preview. Lights, cameras and empties have no size on screen, so
they get a minimum rectangle to look at. Where targets overlap, gaze resolves
to the smallest one under the point.

## Undo

OpenCode's undo restores files through git and knows nothing about Blender.
Undo here uses Blender's own undo stack:

- Changes made by scripts are not undo steps on their own. BrainOS pushes a
  checkpoint once before the first task and once after every task
  (`bpy.ops.ed.undo_push`).
- **Undo** is then a single `bpy.ops.ed.undo()`, which returns to the
  previous checkpoint however many operations the agent performed. **Redo**
  works the same way.

Verified: after an agent task changed a material and another doubled the
cube's height, one Undo each restored the previous state exactly.

## Interfaces

| Piece | File | Role |
|---|---|---|
| `SceneBridge` | `src/core/scene/types.ts` | connect, launch, snapshot, select, checkpoint, undo, redo |
| `BlenderBridge` | `src/core/scene/BlenderBridge.ts` | the above, over the add-on socket |
| `MockSceneBridge` | `src/core/scene/MockSceneBridge.ts` | a fixed sample scene for the browser preview |
| `SceneController` | `src/core/scene/SceneController.ts` | keeps the snapshot current, brackets tasks with checkpoints |
| `sceneAgentController` | `src/core/runtime.ts` | a second `AgentController`: own session, own store, Blender tool server |
| contexts | `src/modules/three-d/contexts.ts` | pure functions from state to actions |

Additions to the agent layer that made this possible, all provider-neutral:
`AgentTask.context` (background sent as instructions, not shown as the
user's message), `CodingAgent.addToolServer` (optional), and a `workspace`
option on `AgentController` for modules whose work is not a code project.

Another creative tool would implement `SceneBridge` and name its own tool
server; the module, the contexts and the agent layer stay as they are.

## Limits and risks

- **The add-on executes arbitrary Python.** That is how both the MCP server
  and BrainOS drive Blender. It listens on localhost only, but anything on
  this machine that can reach port 9876 can run code in Blender.
- **The agent decides how to do things.** The handful of tasks tried so far
  (a material, a height change, a move) were done correctly, but it is a
  model interpreting a sentence, and each action takes several seconds. If that becomes a problem, Move and
  Scale are the first candidates to run directly through the bridge instead.
- **Agent failures still add an undo step.** A task that fails after partial
  changes can be undone; one that changed nothing leaves a step that undoes
  nothing.
- **Selection is single.** With several objects selected in Blender, no
  selection is passed as context.
- **The viewport is a picture, not a live view.** It refreshes every few
  seconds; you cannot orbit from BrainOS (ask the agent, or use Blender).
- **Blender's API changes between versions.** Tested on 3.6 only.
- **The browser preview shows a sample scene.** Blender is reachable from
  the desktop app only.
