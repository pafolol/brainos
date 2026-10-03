# Connecting Blender to BrainOS (not built yet)

Notes for when the 3D module becomes a real control surface. Nothing here is
implemented; the 3D module still only launches Blender. This is a plan, and
the Blender-side details below are from general knowledge of Blender's Python
API, not from a prototype.

## What the contextual action system already gives us

Nothing in the shell needs to change. The 3D module would:

1. Register each selectable scene object as a focus target
   (`three-d.object.<name>`), positioned over a viewport image the same way
   the Code preview positions targets over page elements.
2. Publish one context provider:

   ```tsx
   useContextProvider("three-d.object", ({ entityId }) => objectContext(entityId), [scene], 10);
   // three-d.object.selected → Move · Scale · Material · Ask agent
   ```

Gaze picks the object, a P300 picks the action, exactly as in Code.

## What has to be built

| Piece | What it is | Notes |
|---|---|---|
| A bridge inside Blender | A small add-on that runs a local socket server and executes requests with `bpy` on Blender's main thread | Blender has no built-in remote API. `bpy` must be called from the main thread, so the add-on queues requests and drains them with `bpy.app.timers` |
| A `SceneAgent` interface in BrainOS | The counterpart of `CodingAgent`: list objects, get a viewport image, select, transform, set material, run a described change, undo | Keep it provider-neutral so a different DCC tool could implement it |
| Viewport image + object rectangles | The add-on renders the viewport to an image and projects each object's bounding box to image coordinates | This is what makes objects gaze-targetable |
| Undo | Map to Blender's own undo stack (`bpy.ops.ed.undo`) | One undo step per BrainOS action |

## Two ways to drive it

**Direct tools.** Move, Scale and Material become fixed operations the add-on
exposes. Predictable, fast, no model involved. Good for the four-slot
surface.

**Through an agent, over MCP.** Expose the same operations as MCP tools and
let a coding agent call them for open-ended requests ("make it look like
brushed steel"). OpenCode can use MCP servers (its server docs list `GET`/`POST /mcp`; not
exercised here), so the existing `OpenCodeAgent` could drive Blender with no new
agent adapter: the "Ask agent" action would send a task to a session whose
tools include the Blender MCP server. Community Blender MCP servers exist;
none has been evaluated here.

Recommended order: direct tools first (they make the contextual actions
real), then MCP for "Ask agent".

## Risks

- Arbitrary `bpy` execution is arbitrary code execution. The bridge must bind
  to localhost and expose named operations, not `exec`.
- Rendering a viewport image on every change may be slow on large scenes;
  start with on-demand refresh.
- Blender's Python API changes between major versions; pin a version.
