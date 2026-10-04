/**
 * BrainOS's view of a 3D scene in an external creative tool.
 *
 * The bridge only observes and selects. Changing the scene is the agent's
 * job (through its own tools); BrainOS supplies what the user is pointing at
 * as context, and keeps undo honest around each task.
 */

/** Rectangle in the viewport image, as fractions of its width and height. */
export interface ViewRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SceneObject {
  name: string;
  /** The tool's own type name, e.g. MESH, LIGHT, CAMERA. */
  type: string;
  location: [number, number, number];
  dimensions: [number, number, number];
  selected: boolean;
  materials: string[];
  /** Where the object appears in the viewport image; null when off screen. */
  rect: ViewRect | null;
}

export interface SceneSnapshot {
  scene: string;
  objects: SceneObject[];
  /** The viewport as a data URL, or null if it could not be captured. */
  image: string | null;
  width: number;
  height: number;
}

export interface SceneAvailability {
  available: boolean;
  detail: string;
}

export interface SceneBridge {
  readonly name: string;
  /** Checks that the tool is running and reachable. Never throws. */
  connect(): Promise<SceneAvailability>;
  /** Starts the tool with its bridge enabled. Resolves to whether it was attempted. */
  launch(): Promise<boolean>;
  /** What is in the scene and where it appears. */
  snapshot(): Promise<SceneSnapshot>;
  /** Makes one object the selection in the tool itself. */
  select(objectName: string): Promise<void>;
  /** Records the current state as an undo step, so a task can be undone as a whole. */
  checkpoint(label: string): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
}

/** Lights, cameras and empties have no size on screen; give them one to point at. */
const MIN_WIDTH = 0.05;
const MIN_HEIGHT = 0.08;

/** A rectangle large enough to look at, kept inside the image. */
export function targetRect(rect: ViewRect): ViewRect {
  if (rect.width >= MIN_WIDTH && rect.height >= MIN_HEIGHT) return rect;
  const width = Math.max(rect.width, MIN_WIDTH);
  const height = Math.max(rect.height, MIN_HEIGHT);
  const centreX = rect.left + rect.width / 2;
  const centreY = rect.top + rect.height / 2;
  const left = Math.min(Math.max(centreX - width / 2, 0), 1 - width);
  const top = Math.min(Math.max(centreY - height / 2, 0), 1 - height);
  return { left, top, width: Math.min(width, 1), height: Math.min(height, 1) };
}

/** Whether any part of the rectangle is inside the image. */
export function isOnScreen(rect: ViewRect | null): rect is ViewRect {
  return rect !== null && rect.left < 1 && rect.top < 1 && rect.left + rect.width > 0 && rect.top + rect.height > 0;
}

/** One line an agent can use to know exactly which object is meant. */
export function describeObject(object: SceneObject): string {
  const vector = (values: number[]) => `(${values.map((v) => Number(v.toFixed(2))).join(", ")})`;
  const materials = object.materials.length ? `, materials: ${object.materials.join(", ")}` : "";
  return `"${object.name}" (${object.type}, location ${vector(object.location)}, dimensions ${vector(object.dimensions)}${materials})`;
}

/** Context for an agent about the scene and what the user has selected in it. */
export function sceneContext(snapshot: SceneSnapshot | null, selected: SceneObject | null): string {
  const lines = [
    "You are working in Blender through the Blender MCP tools (their names start with `blender_`).",
    "Change the open scene only. Do not create or edit files on disk.",
  ];
  if (selected) {
    lines.push(`The user has selected the object ${describeObject(selected)}. "It", "this" or "the selection" means that object.`);
  }
  if (snapshot) {
    const others = snapshot.objects.filter((object) => object.name !== selected?.name).slice(0, 30);
    if (others.length) lines.push(`Other objects in the scene: ${others.map((o) => `${o.name} (${o.type})`).join(", ")}.`);
  }
  lines.push("When you are done, reply in one or two short sentences saying what changed.");
  return lines.join("\n");
}
