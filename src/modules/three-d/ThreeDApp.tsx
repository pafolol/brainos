import { ArrowUp, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { create } from "zustand";
import { Island } from "../../components/agent/Island";
import { ModelPicker } from "../../components/agent/ModelPicker";
import { Sheet } from "../../components/agent/Sheet";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { EMPTY_SESSION } from "../../core/agent/sessionState";
import { SUGGESTION_INSTRUCTIONS } from "../../core/agent/suggestions";
import { Focusable } from "../../core/focus/Focusable";
import { inputEngine } from "../../core/input/InputEngine";
import { contextEngine, sceneAgentController, sceneController } from "../../core/runtime";
import { isOnScreen, sceneContext, targetRect } from "../../core/scene/types";
import { pushBackHandler } from "../../core/shell/shell";
import { askMove } from "../../core/suggest/moves";
import { system } from "../../core/system";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { useSuggestions } from "../../hooks/useSuggestions";
import { useSceneAgentStore } from "../../stores/agentStore";
import { notify } from "../../stores/notificationStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useSettings } from "../../stores/settingsStore";
import {
  OBJECT_PREFIX,
  PROMPT_ID,
  objectContext,
  sceneAgentContext,
  type ObjectMenu,
  type SceneOps,
  type SceneViewState,
} from "./contexts";

import { islandView } from "./islandView";
import { sceneSituation } from "./situation";

/** Starting points, offered until the assistant has suggestions of its own. */
const STARTERS = ["Add a sphere next to it", "Light the scene with a warm sun", "Put everything on a ground plane"];

/** How often the viewport is re-read while this screen is open. */
const REFRESH_IDLE_MS = 3000;
const REFRESH_WORKING_MS = 1200;

interface SceneUi {
  draft: string;
  details: boolean;
  modelPicker: boolean;
  menu: ObjectMenu | null;
}

const useSceneUi = create<SceneUi>(() => ({ draft: "", details: false, modelPicker: false, menu: null }));

/**
 * What "it" means in a task: the object being pointed at, or failing that
 * the one selected in Blender. Pointing selects in Blender too, so the
 * selection survives focus moving to the prompt to type, and a selection
 * made in Blender itself counts just the same.
 */
function selectedObject() {
  const entityId = contextEngine.getState().entityId;
  if (entityId?.startsWith(OBJECT_PREFIX)) return sceneController.object(entityId.slice(OBJECT_PREFIX.length));
  const selected = useSceneStore.getState().snapshot?.objects.filter((object) => object.selected) ?? [];
  return selected.length === 1 ? selected[0] : null;
}

/** Gives the agent a task, telling it what the user has selected. */
async function send(task: string): Promise<void> {
  const text = task.trim();
  if (!text) return;
  useSceneUi.setState({ draft: "", menu: null });
  const context = `${sceneContext(useSceneStore.getState().snapshot, selectedObject())}\n\n${SUGGESTION_INSTRUCTIONS}`;
  // From here on the task is the subject: show the agent's state, not the object's actions.
  contextEngine.setEntity(null);
  await sceneController.beginTask();
  await sceneAgentController.sendTask(text, "build", context);
}

const ASK = askMove((text) => void send(text));

/** How long BrainOS stays on top after Blender is up: its window can still be settling. */
const SETTLE_MS = 3000;
let opening = false;

/**
 * Starts Blender on its start-up scene and waits for it, without it ever
 * being seen: BrainOS holds the top of the screen while Blender's window
 * comes up behind it, then takes the keyboard back.
 */
async function openBlender(): Promise<void> {
  if (opening) return;
  opening = true;
  await system.keepOnTop(true);
  try {
    await sceneController.launch();
  } finally {
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    await system.keepOnTop(false);
    opening = false;
  }
}

const ops: SceneOps = {
  send: (task) => void send(task),
  compose: (prefill) => {
    if (prefill !== undefined) useSceneUi.setState({ draft: prefill });
    inputEngine.dispatch({ type: "FOCUS", target: PROMPT_ID }, "system");
  },
  openMenu: (menu) => useSceneUi.setState({ menu }),
  retry: () => void sceneAgentController.retry(),
  stop: () => void sceneAgentController.stop(),
  respond: (reply, answer) => void sceneAgentController.respond(reply, answer),
  dismissError: () => sceneAgentController.dismissError(),
  undo: () => void sceneController.undo(),
  redo: () => void sceneController.redo(),
  refresh: () => void sceneController.refresh(),
  openBlender: () => void openBlender(),
  reconnect: () => {
    void sceneController.connect();
    if (!useSceneAgentStore.getState().availability?.available) void sceneAgentController.connect();
  },
  newSession: () => void sceneAgentController.newSession(),
  toggleDetails: () => useSceneUi.setState((ui) => ({ details: !ui.details })),
  pickModel: () => useSceneUi.setState({ modelPicker: true }),
  useMockAgent: () => useSettings.getState().patch("agent", { backend: "mock" }),
  goHome: () => void inputEngine.dispatch({ type: "HOME" }, "system"),
  say: (title, detail) => notify(title, detail),
};

/**
 * The Blender viewport, with a focus target over every object in it. Looking
 * at (or moving focus to) an object makes it the entity, and the selection
 * in Blender follows.
 */
function Viewport() {
  const snapshot = useSceneStore((s) => s.snapshot);
  const { entityId } = useContextState();

  const connecting = useSceneStore((s) => s.connecting);
  const connected = useSceneStore((s) => s.availability?.available ?? false);

  if (!snapshot?.image) {
    return (
      <div className="grid h-full place-items-center text-center">
        <div className="flex flex-col items-center gap-6">
          <div className="font-display text-[2.2rem] font-semibold leading-tight">
            {connected ? "Getting the view from Blender" : "Open Blender to begin"}
          </div>
          {!connected && (
            <>
              <p className="max-w-[34rem] text-[1.15rem] leading-relaxed text-muted">
                You will see your scene here. Look at an object to select it, then choose what to do.
              </p>
              <FocusButton
                id="three-d.open"
                label={connecting ? "Opening Blender…" : "Open Blender"}
                icon={<Play />}
                size="lg"
                priority={2}
                disabled={connecting}
                onSelect={ops.openBlender}
              />
            </>
          )}
        </div>
      </div>
    );
  }

  // Largest first, so a small object in front of a large one stays reachable by pointer.
  const objects = snapshot.objects
    .filter((object) => isOnScreen(object.rect))
    .map((object) => ({ object, rect: targetRect(object.rect!) }))
    .sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height);

  return (
    // The image keeps its proportions and fills whichever dimension is tighter,
    // so the overlay rectangles (fractions of the image) stay exact.
    <div className="grid h-full place-items-center" style={{ containerType: "size" }}>
      <div
        className="relative overflow-hidden rounded-xl"
        style={{
          aspectRatio: `${snapshot.width} / ${snapshot.height}`,
          width: `min(100cqw, 100cqh * ${snapshot.width / snapshot.height})`,
        }}
      >
        <img src={snapshot.image} alt="" className="absolute inset-0 h-full w-full select-none" draggable={false} />
        {objects.map(({ object, rect }) => {
          const id = `${OBJECT_PREFIX}${object.name}`;
          return (
            <Focusable
              key={object.name}
              id={id}
              actions={["select-entity"]}
              active={entityId === id}
              onSelect={() => contextEngine.setEntity(id)}
              className="preview-hit scene-hit"
              style={{
                position: "absolute",
                left: `${rect.left * 100}%`,
                top: `${rect.top * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
              }}
            >
              <span className="scene-hit-label">{object.name}</span>
            </Focusable>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A control surface for working in Blender through an agent: the viewport
 * shows what is there, pointing at an object selects it, and the agent (with
 * the Blender MCP tools) makes the changes.
 */
export default function ThreeDApp() {
  const scene = useSceneStore();
  const agent = useSceneAgentStore();
  const { draft, details, modelPicker, menu } = useSceneUi();
  const { entityId } = useContextState();
  const { session } = agent;
  const busy = session.status === "working" || session.status === "waiting";
  const ready = Boolean(scene.availability?.available && agent.availability?.available);

  useEffect(() => {
    // Blender is part of this app as far as the user goes: if it is not
    // running, opening the app opens it, with nothing to choose first.
    void sceneController.connect().then((availability) => {
      if (!availability.available && system.native) void openBlender();
    });
    if (useSceneAgentStore.getState().availability === null && !useSceneAgentStore.getState().connecting) {
      void sceneAgentController.connect();
    }
  }, []);

  // Keep the picture current: quickly while the agent works, lazily otherwise.
  useEffect(() => {
    const timer = setInterval(() => void sceneController.refresh(), busy ? REFRESH_WORKING_MS : REFRESH_IDLE_MS);
    return () => clearInterval(timer);
  }, [busy]);

  // When the agent's turn ends, however it ends, close the undo step around it.
  const wasWorking = useRef(false);
  useEffect(() => {
    if (wasWorking.current && !busy) void sceneController.endTask();
    wasWorking.current = busy;
  }, [busy]);

  // The selection in Blender follows the entity, so Blender, the agent and BrainOS agree.
  const entityName = entityId?.startsWith(OBJECT_PREFIX) ? entityId.slice(OBJECT_PREFIX.length) : null;
  useEffect(() => {
    if (entityName) void sceneController.select(entityName);
    else useSceneUi.setState({ menu: null });
  }, [entityName]);

  // Back steps out one level at a time: sub-menu, then the selected object.
  useEffect(() => {
    if (!entityName) return;
    return pushBackHandler(() => {
      if (useSceneUi.getState().menu) useSceneUi.setState({ menu: null });
      else contextEngine.setEntity(null);
      return true;
    });
  }, [entityName]);

  const view: SceneViewState = useMemo(
    () => ({
      scene: scene.availability,
      sceneConnecting: scene.connecting,
      agent: agent.availability,
      agentConnecting: agent.connecting,
      agentName: agent.agentName,
      session: agent.session,
      undoable: scene.undoable,
      redoable: scene.redoable,
    }),
    [scene, agent],
  );

  const objects = scene.snapshot?.objects;
  // What fits this scene, or the object pointed at, right now. Until the
  // model has answered, the assistant's own follow-ups stand in.
  const pointed = (entityName && objects?.find((item) => item.name === entityName)) || null;
  const text = sceneSituation(view, scene.snapshot, pointed);
  const ideas = useSuggestions(text === null ? null : { text, moves: [ASK] }).map((idea) => idea.label);
  const general = !pointed && ideas.length ? ideas : agent.session.suggestions;
  const forObject = pointed ? ideas.join("\n") : "";

  useContextProvider(
    "three-d.agent",
    () => sceneAgentContext({ ...view, session: { ...view.session, suggestions: general } }, ops),
    [view, general.join("|")],
  );

  useContextProvider(
    "three-d.object",
    ({ entityId: id }) => {
      // While the agent is working or asking, Stop and Allow must stay in reach.
      if (!id?.startsWith(OBJECT_PREFIX) || busy || !ready) return null;
      const object = objects?.find((item) => item.name === id.slice(OBJECT_PREFIX.length));
      return object ? objectContext(object, menu, ops, forObject ? forObject.split("\n") : []) : null;
    },
    [objects, menu, busy, ready, forObject],
    10,
  );

  const submit = () => {
    if (draft.trim() && ready && !busy) void send(draft);
  };
  const inBlender = objects?.filter((object) => object.selected) ?? [];
  const selectedName = entityName ?? (inBlender.length === 1 ? inBlender[0].name : null);

  const island = {
    blenderConnected: scene.availability?.available ?? false,
    blenderConnecting: scene.connecting,
    agentAvailable: agent.availability?.available ?? false,
    selectedName,
    objectCount: objects?.length ?? 0,
  };
  const toggleDetails = useCallback((open: boolean) => useSceneUi.setState({ details: open }), []);
  const closePicker = useCallback(() => useSceneUi.setState({ modelPicker: false }), []);

  return (
    <div className="relative h-full">
      <div className="absolute inset-0">
        <Viewport />
      </div>

      {!modelPicker && (
        <Island
          id="three-d.island"
          view={islandView({ ...island, session })}
          idle={islandView({ ...island, session: EMPTY_SESSION })}
          open={details}
          onToggle={toggleDetails}
        />
      )}

      {ready && !modelPicker && (
        <div className="absolute inset-x-0 bottom-[1.1rem] z-10 flex flex-col items-center gap-[0.7rem]">
          {!busy && !draft && (
            <div className="flex flex-wrap justify-center gap-2">
              {(general.length ? general : STARTERS).map((suggestion, index) => (
                <FocusButton
                  key={suggestion}
                  id={`three-d.suggest.${index}`}
                  label={suggestion}
                  onSelect={() => void send(suggestion)}
                  className="scene-chip"
                />
              ))}
            </div>
          )}
          <div className="flex w-[56rem] max-w-[90%] gap-3">
            <TextTarget
              id={PROMPT_ID}
              value={draft}
              onChange={(next) => useSceneUi.setState((ui) => ({ draft: typeof next === "function" ? next(ui.draft) : next }))}
              onSubmit={submit}
              submitLabel="Send"
              placeholder={selectedName ? `Say what to do with ${selectedName}` : "Say what you would like to change"}
              className="scene-prompt flex-1"
            />
            <FocusButton
              id="three-d.send"
              label="Send"
              icon={<ArrowUp />}
              disabled={busy || !draft.trim()}
              onSelect={submit}
              className="scene-chip !min-h-[4.8rem] !px-7 !text-[1.25rem]"
            />
          </div>
        </div>
      )}

      {modelPicker && (
        <Sheet title="Assistant model" aside={agent.agentName} onClose={closePicker}>
          <ModelPicker idPrefix="three-d.model" availability={agent.availability} onClose={closePicker} />
        </Sheet>
      )}
    </div>
  );
}
