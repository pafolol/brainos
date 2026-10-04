import type { SceneAvailability, SceneBridge, SceneSnapshot } from "./types";

export const BLENDER_MCP_PORT = 9876;

/** Printed before the JSON we want, to tell it apart from the add-on's own log lines. */
const MARKER = "__BRAINOS__";

/**
 * Starts the MCP add-on's socket once Blender is up. A timer is used because
 * the operator needs a window, which does not exist yet while the command
 * line is being processed.
 */
export const START_SERVER_EXPR =
  "import bpy; bpy.app.timers.register(lambda: (bpy.ops.blendermcp.start_server(), None)[1], first_interval=1.5)";

/**
 * One call that returns everything BrainOS shows: the objects, where each
 * one appears in the viewport, and the viewport image itself.
 */
const SNAPSHOT_CODE = `
import bpy, json, base64, os, tempfile
from mathutils import Vector
from bpy_extras import view3d_utils

area = next((a for a in bpy.context.screen.areas if a.type == 'VIEW_3D'), None)
region = next((r for r in area.regions if r.type == 'WINDOW'), None) if area else None
rv3d = area.spaces.active.region_3d if area else None
out = {"scene": bpy.context.scene.name, "objects": [], "image": None, "width": 0, "height": 0}
if region and rv3d:
    W, H = region.width, region.height
    for obj in bpy.context.view_layer.objects:
        if not obj.visible_get():
            continue
        corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
        pts = [view3d_utils.location_3d_to_region_2d(region, rv3d, c) for c in corners]
        pts = [p for p in pts if p is not None]
        rect = None
        if pts:
            x0, x1 = min(p.x for p in pts), max(p.x for p in pts)
            y0, y1 = min(p.y for p in pts), max(p.y for p in pts)
            # Blender counts from the bottom-left; screens count from the top.
            rect = {"left": x0 / W, "top": 1 - y1 / H, "width": (x1 - x0) / W, "height": (y1 - y0) / H}
        out["objects"].append({
            "name": obj.name, "type": obj.type,
            "location": [round(v, 3) for v in obj.location],
            "dimensions": [round(v, 3) for v in obj.dimensions],
            "selected": obj.select_get(),
            "materials": [s.material.name for s in obj.material_slots if s.material],
            "rect": rect,
        })
    path = os.path.join(tempfile.gettempdir(), "brainos_viewport.jpeg")
    shot = bpy.types.blendermcp_server.get_viewport_screenshot(max_size=1100, filepath=path, format="jpeg")
    if shot.get("success"):
        with open(path, "rb") as f:
            out["image"] = base64.b64encode(f.read()).decode("ascii")
        out["width"], out["height"] = shot["width"], shot["height"]
print("${MARKER}" + json.dumps(out))
`;

/** Runs an editor operator with the 3D viewport as context, as undo and redo require. */
function inViewport(operation: string): string {
  return `
import bpy
window = bpy.context.window_manager.windows[0]
area = next(a for a in window.screen.areas if a.type == 'VIEW_3D')
with bpy.context.temp_override(window=window, area=area):
    ${operation}
`;
}

/** Sends one JSON message and resolves with the JSON reply, or null if unreachable. */
export type LocalTransport = (payload: string, timeoutMs?: number) => Promise<string | null>;

interface Reply {
  status: "success" | "error";
  message?: string;
  result?: { result?: string; pong?: boolean };
}

/**
 * Observes and selects in Blender through the socket of the "MCP for
 * Blender" add-on, the same socket the Blender MCP server uses. BrainOS and
 * the agent therefore see one Blender, through one add-on.
 */
export class BlenderBridge implements SceneBridge {
  readonly name = "Blender";

  constructor(
    private transport: LocalTransport,
    private launcher: (args: string[]) => Promise<boolean>,
  ) {}

  async connect(): Promise<SceneAvailability> {
    const reply = await this.send("ping", {}, 2500).catch(() => null);
    return reply?.status === "success"
      ? { available: true, detail: "Blender is connected" }
      : {
          available: false,
          detail: 'Blender is not connected. Open it from here, or start "MCP for Blender" in its sidebar.',
        };
  }

  launch(): Promise<boolean> {
    return this.launcher(["--python-expr", START_SERVER_EXPR]);
  }

  async snapshot(): Promise<SceneSnapshot> {
    const output = await this.run(SNAPSHOT_CODE);
    const start = output.lastIndexOf(MARKER);
    if (start < 0) throw new Error("Blender returned no scene data");
    const raw = JSON.parse(output.slice(start + MARKER.length)) as SceneSnapshot;
    return { ...raw, image: raw.image ? `data:image/jpeg;base64,${raw.image}` : null };
  }

  async select(objectName: string): Promise<void> {
    // A JSON string literal is also a valid Python string literal.
    const name = JSON.stringify(objectName);
    await this.run(`
import bpy
target = bpy.data.objects.get(${name})
if target is not None:
    for obj in bpy.context.view_layer.objects:
        obj.select_set(obj == target)
    bpy.context.view_layer.objects.active = target
`);
  }

  async checkpoint(label: string): Promise<void> {
    await this.run(`import bpy\nbpy.ops.ed.undo_push(message=${JSON.stringify(label)})`);
  }

  async undo(): Promise<void> {
    await this.run(inViewport("bpy.ops.ed.undo()"));
  }

  async redo(): Promise<void> {
    await this.run(inViewport("bpy.ops.ed.redo()"));
  }

  /** Executes Python in Blender and returns what it printed. */
  private async run(code: string): Promise<string> {
    const reply = await this.send("execute_code", { code });
    if (reply.status !== "success") throw new Error(reply.message ?? "Blender refused the request");
    return reply.result?.result ?? "";
  }

  private async send(type: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Reply> {
    const raw = await this.transport(JSON.stringify({ type, params }), timeoutMs);
    if (raw === null) throw new Error("Blender is not reachable");
    return JSON.parse(raw) as Reply;
  }
}
