import type { SceneObject, SceneSnapshot } from "../../core/scene/types";
import type { SceneViewState } from "./contexts";

/**
 * What the user is doing in 3D, for the suggestion model. Null while there
 * is nothing to suggest about: Blender or the agent is missing or busy.
 */
export function sceneSituation(view: SceneViewState, snapshot: SceneSnapshot | null, selected: SceneObject | null): string | null {
  const { session } = view;
  if (!view.scene?.available || !view.agent?.available) return null;
  if (session.status === "working" || session.status === "waiting") return null;

  const objects = snapshot?.objects ?? [];
  const lines = [
    "Module: 3D. The user directs an assistant that edits a Blender scene; they never use Blender's own controls.",
    objects.length
      ? `In the scene: ${objects.slice(0, 30).map((o) => `${o.name} (${o.type})`).join(", ")}`
      : "The scene is empty.",
  ];
  if (session.lastTask) lines.push(`Last request: ${session.lastTask.text.slice(0, 200)}`);
  if (session.status === "error") lines.push("The assistant ran into a problem.");
  lines.push(
    selected
      ? `The user is pointing at "${selected.name}", a ${selected.type} at ${selected.location.map((v) => Number(v.toFixed(2))).join(", ")}. Suggest changes to that object only.`
      : "Nothing is selected. Suggest the next changes to the scene as a whole.",
  );
  return lines.join("\n");
}
