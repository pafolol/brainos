import { create } from "zustand";
import { EMPTY_SESSION, type SessionState } from "../core/agent/sessionState";
import { EMPTY_SCENE, type SceneView } from "../core/scene/SceneController";
import type { AgentAvailability, AgentProject, AgentSessionInfo, FileChange } from "../core/agent/types";

/** Everything the Code module shows about the agent. Written by AgentController only. */
export interface AgentStore {
  agentName: string;
  /** null until the first connection attempt has finished. */
  availability: AgentAvailability | null;
  connecting: boolean;
  projectsRoot: string;
  projects: AgentProject[];
  project: AgentProject | null;
  sessions: AgentSessionInfo[];
  session: SessionState;
  /** Full diffs for the files the session has changed. */
  diffs: FileChange[];
  /** The project's page, for the preview pane. */
  previewHtml: string | null;
  /** Bumped whenever the preview content was re-read. */
  previewVersion: number;
  /** How to run this project's tests, if it has any. */
  testCommand: string | null;
}

/** Each module that drives an agent has its own conversation, so its own store. */
export function createAgentStore() {
  return create<AgentStore>(() => ({
    agentName: "",
    availability: null,
    connecting: false,
    projectsRoot: "",
    projects: [],
    project: null,
    sessions: [],
    session: EMPTY_SESSION,
    diffs: [],
    previewHtml: null,
    previewVersion: 0,
    testCommand: null,
  }));
}

/** The Code module's agent. */
export const useAgentStore = createAgentStore();
/** The 3D module's agent: a separate session that works in Blender. */
export const useSceneAgentStore = createAgentStore();

/** What BrainOS knows about the 3D scene. Written by SceneController only. */
export const useSceneStore = create<SceneView>(() => EMPTY_SCENE);
