import { create } from "zustand";
import { EMPTY_SCENE, type SceneView } from "../core/scene/SceneController";

/** What BrainOS knows about the 3D scene. Written by SceneController only. */
export const useSceneStore = create<SceneView>(() => EMPTY_SCENE);
