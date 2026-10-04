import type { SceneAvailability, SceneBridge, SceneObject, SceneSnapshot } from "./types";

const OBJECTS: SceneObject[] = [
  {
    name: "Cube",
    type: "MESH",
    location: [0, 0, 0],
    dimensions: [2, 2, 2],
    selected: true,
    materials: ["Material"],
    rect: { left: 0.41, top: 0.4, width: 0.18, height: 0.3 },
  },
  {
    name: "Light",
    type: "LIGHT",
    location: [4.08, 1.01, 5.9],
    dimensions: [0, 0, 0],
    selected: false,
    materials: [],
    rect: { left: 0.7, top: 0.16, width: 0, height: 0 },
  },
  {
    name: "Camera",
    type: "CAMERA",
    location: [7.36, -6.93, 4.96],
    dimensions: [0, 0, 0],
    selected: false,
    materials: [],
    rect: { left: 0.2, top: 0.52, width: 0, height: 0 },
  },
];

const IMAGE = `data:image/svg+xml,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 560">
  <rect width="900" height="560" fill="#3a3a3a"/>
  <g stroke="#4a4a4a" stroke-width="1">
    ${Array.from({ length: 13 }, (_, i) => `<line x1="${i * 75}" y1="330" x2="${450 + (i - 6) * 190}" y2="560"/>`).join("")}
    ${Array.from({ length: 6 }, (_, i) => `<line x1="0" y1="${330 + i * i * 9}" x2="900" y2="${330 + i * i * 9}"/>`).join("")}
  </g>
  <polygon points="369,270 450,224 531,270 450,316" fill="#9a9a9a"/>
  <polygon points="369,270 450,316 450,392 369,346" fill="#6f6f6f"/>
  <polygon points="531,270 450,316 450,392 531,346" fill="#585858"/>
  <circle cx="630" cy="90" r="9" fill="none" stroke="#111" stroke-width="2"/>
  <path d="M168 280l26 12-26 12z M160 276h16v32h-16z" fill="none" stroke="#111" stroke-width="2"/>
</svg>`)}`;

/**
 * A fixed sample scene for the browser preview, where Blender cannot be
 * reached. Selection works; nothing else changes it.
 */
export class MockSceneBridge implements SceneBridge {
  readonly name = "Sample scene";
  private selected = "Cube";

  async connect(): Promise<SceneAvailability> {
    return { available: true, detail: "Sample scene. Blender is only reachable from the desktop app." };
  }

  async launch(): Promise<boolean> {
    return false;
  }

  async snapshot(): Promise<SceneSnapshot> {
    return {
      scene: "Sample",
      objects: OBJECTS.map((object) => ({ ...object, selected: object.name === this.selected })),
      image: IMAGE,
      width: 900,
      height: 560,
    };
  }

  async select(objectName: string): Promise<void> {
    this.selected = objectName;
  }

  async checkpoint(): Promise<void> {}
  async undo(): Promise<void> {}
  async redo(): Promise<void> {}
}
