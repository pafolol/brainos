// src/modules/notes/BoardView.tsx
import { ArrowUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type Dispatch, type PointerEvent, type RefObject, type SetStateAction } from "react";
import { Island } from "../../components/agent/Island";
import { ModelPicker } from "../../components/agent/ModelPicker";
import { Sheet } from "../../components/agent/Sheet";
import { FocusButton, TextTarget } from "../../components/ui/controls";
import { EMPTY_SESSION } from "../../core/agent/sessionState";
import { Focusable, useFocusable } from "../../core/focus/Focusable";
import { inputEngine } from "../../core/input/InputEngine";
import { contextRegistry } from "../../core/context/ContextRegistry";
import { connectNotesAgent, contextEngine } from "../../core/runtime";
import { pushBackHandler } from "../../core/shell/shell";
import { askMove } from "../../core/suggest/moves";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { useSuggestions } from "../../hooks/useSuggestions";
import { useNotesAgentStore } from "../../stores/agentStore";
import { useSettings } from "../../stores/settingsStore";
import { COLS, DEFAULT_SIZE, PALETTE, ROWS, edgePoints, freeCells, moveNode, type BoardNode, type History } from "./board";
import { CELL_PREFIX, EDGE_PREFIX, NODE_PREFIX, PROMPT_ID, agentContext, boardContext, edgeContext, nodeContext, type BoardViewState } from "./contexts";
import { islandView } from "./islandView";
import { agentOps, apply, boardOps, chooseCell, chooseNode, finishAgentTask, sendToAgent, useNotesUi } from "./notesUi";
import { boardSituation, labelMove, labelSituation } from "./situation";

const percent = (cells: number, of: number) => `${(cells / of) * 100}%`;

/** Where a run of cells sits on the board. */
function cellBox(col: number, row: number, w: number, h: number): CSSProperties {
  return { position: "absolute", left: percent(col, COLS), top: percent(row, ROWS), width: percent(w, COLS), height: percent(h, ROWS) };
}

const setDraft: Dispatch<SetStateAction<string>> = (next) =>
  useNotesUi.setState((ui) => ({ draft: typeof next === "function" ? next(ui.draft) : next }));

/** Starting points, offered until the assistant has suggestions of its own. */
const STARTERS = ["Draw a flowchart of my morning", "Add a title", "Make a pros and cons list"];

const ASK = askMove((text) => void sendToAgent(text));
const LABEL = labelMove((text) => {
  setDraft(text);
  boardOps.submitText();
});

/**
 * One shape. It is a focus target like any other, so every input source can
 * select it; a pointer can also drag it, snapping to cells when let go.
 */
function Shape({ node, active, grid }: { node: BoardNode; active: boolean; grid: RefObject<HTMLDivElement | null> }) {
  const { ref, props } = useFocusable<HTMLDivElement>({
    id: `${NODE_PREFIX}${node.id}`,
    actions: ["select-entity"],
    onSelect: () => chooseNode(node.id),
  });
  const [drag, setDrag] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  // The click that ends a drag must not also select the shape.
  const dragged = useRef(false);

  const drop = () => {
    const box = grid.current?.getBoundingClientRect();
    if (drag && box) {
      const cols = Math.round(drag.dx / (box.width / COLS));
      const rows = Math.round(drag.dy / (box.height / ROWS));
      if (cols || rows) {
        dragged.current = true;
        apply((board) => moveNode(board, node.id, node.col + cols, node.row + rows));
      }
    }
    setDrag(null);
  };

  return (
    <div
      ref={ref}
      {...props}
      data-active={active || undefined}
      className={`fx preview-hit note-node note-${node.kind}`}
      style={
        {
          ...cellBox(node.col, node.row, node.w, node.h),
          "--note-color": PALETTE[node.color ?? "slate"],
          transform: drag ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined,
        } as CSSProperties
      }
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        dragged.current = false;
        // Only the primary button drags, and only while nothing else is in progress.
        // The assistant has the board while it works: nothing moves.
        if (event.button !== 0 || useNotesUi.getState().mode.kind !== "idle" || useNotesUi.getState().taskBase) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ x: event.clientX, y: event.clientY, dx: 0, dy: 0 });
      }}
      onPointerMove={(event) => drag && setDrag({ ...drag, dx: event.clientX - drag.x, dy: event.clientY - drag.y })}
      onPointerUp={drop}
      onPointerCancel={() => setDrag(null)}
      onClick={(event) => {
        // Stops the document-level click that would select the shape.
        if (dragged.current) event.stopPropagation();
        dragged.current = false;
      }}
      onDoubleClick={() => {
        const { mode, taskBase } = useNotesUi.getState();
        if (mode.kind === "idle" && !taskBase) boardOps.editText({ kind: "node", id: node.id });
      }}
    >
      <span>{node.text}</span>
    </div>
  );
}

/**
 * A note: shapes on a 16 by 9 grid, arrows drawn beneath them. While
 * something is being placed or moved, the empty cells become targets too.
 */
export function BoardView({ history }: { history: History }) {
  const mode = useNotesUi((s) => s.mode);
  const menu = useNotesUi((s) => s.menu);
  const draft = useNotesUi((s) => s.draft);
  const { entityId } = useContextState();
  const grid = useRef<HTMLDivElement>(null);
  const board = history.present;
  const agent = useNotesAgentStore();
  const details = useNotesUi((s) => s.details);
  const modelPicker = useNotesUi((s) => s.modelPicker);
  const backend = useSettings((s) => s.agent.backend);
  const { session } = agent;
  const busy = session.status === "working" || session.status === "waiting";
  const ready = agent.availability?.available ?? false;
  const selected = entityId?.startsWith(NODE_PREFIX) ? (board.nodes.find((node) => node.id === entityId.slice(NODE_PREFIX.length)) ?? null) : null;
  const namingId = mode.kind === "typing" && mode.target.kind === "node" ? mode.target.id : null;
  const naming = namingId ? board.nodes.find((node) => node.id === namingId) : undefined;

  const view: BoardViewState = { board, mode, menu, undoable: history.past.length, redoable: history.future.length };
  const agentState = { availability: agent.availability, session };

  // Registered once and reading the latest values through a ref: re-registering on every
  // edit would leave the engine without a context for a moment and send the bar back to page 1.
  const latest = useRef({ view, board, mode, busy, agentState });
  latest.current = { view, board, mode, busy, agentState };

  useContextProvider("notes.board", () => boardContext(latest.current.view, boardOps, { state: latest.current.agentState, ops: agentOps }), []);
  // While the assistant has the board, Stop and Allow must stay in reach.
  useContextProvider("notes.agent", () => agentContext(latest.current.agentState, agentOps), [], 20);
  useContextProvider(
    "notes.shape",
    ({ entityId: id }) => {
      const { view, board, mode } = latest.current;
      // In the middle of placing, moving, connecting or typing, only the way out is offered.
      if (mode.kind !== "idle" || latest.current.busy || !id) return null;
      if (id.startsWith(NODE_PREFIX)) {
        const node = board.nodes.find((item) => item.id === id.slice(NODE_PREFIX.length));
        return node ? nodeContext(node, view, boardOps) : null;
      }
      if (id.startsWith(EDGE_PREFIX)) {
        const edge = board.edges.find((item) => item.id === id.slice(EDGE_PREFIX.length));
        return edge ? edgeContext(edge, board, boardOps) : null;
      }
      return null;
    },
    [],
    10,
  );
  useEffect(() => contextRegistry.invalidate(), [history, mode, menu, agent, busy]);

  // Connect on arrival, and again when the settings switch to another agent.
  useEffect(() => {
    if (useNotesAgentStore.getState().connecting) return;
    void connectNotesAgent();
  }, [backend]);

  // When the assistant's turn ends, however it ends, take in what it wrote.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) void finishAgentTask();
    wasBusy.current = busy;
  }, [busy]);

  // What fits this board right now: labels while a shape is being named,
  // otherwise things to ask for. Until the model has answered, the
  // assistant's own follow-ups (or the starters) stand in.
  const ideas = useSuggestions(
    busy ? null : naming ? { text: labelSituation(board, naming), moves: [LABEL] } : ready ? { text: boardSituation(board, selected), moves: [ASK] } : null,
  );
  const chips = ideas.length
    ? ideas
    : mode.kind === "typing"
      ? []
      : (session.suggestions.length ? session.suggestions : STARTERS).map((label) => ({ label, run: () => void sendToAgent(label) }));

  const toggleDetails = useCallback((open: boolean) => useNotesUi.setState({ details: open }), []);
  const closePicker = useCallback(() => useNotesUi.setState({ modelPicker: false }), []);

  // The text field takes the focus as soon as there is something to type.
  useEffect(() => {
    if (mode.kind === "typing") inputEngine.dispatch({ type: "FOCUS", target: PROMPT_ID }, "system");
  }, [mode]);

  // A shape's sub-menu belongs to that shape.
  useEffect(() => useNotesUi.setState({ menu: null }), [entityId]);

  // Back steps out one level at a time: what is in progress, a sub-menu, the selection, the note.
  useEffect(
    () =>
      pushBackHandler(() => {
        const ui = useNotesUi.getState();
        if (ui.mode.kind !== "idle") boardOps.cancel();
        else if (ui.menu) boardOps.openMenu(ui.menu === "more" ? null : "more");
        else if (contextEngine.getState().entityId) contextEngine.setEntity(null);
        else boardOps.close();
        return true;
      }),
    [],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const id = contextEngine.getState().entityId;
      if (event.key !== "Delete" || !id || useNotesUi.getState().mode.kind !== "idle") return;
      if (id.startsWith(NODE_PREFIX)) boardOps.remove(id.slice(NODE_PREFIX.length));
      else if (id.startsWith(EDGE_PREFIX)) boardOps.removeEdge(id.slice(EDGE_PREFIX.length));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const arrows = board.edges.flatMap((edge) => {
    const from = board.nodes.find((node) => node.id === edge.from);
    const to = board.nodes.find((node) => node.id === edge.to);
    return from && to ? [{ edge, ...edgePoints(from, to) }] : [];
  });

  const moving = mode.kind === "moving" ? board.nodes.find((node) => node.id === mode.id) : undefined;
  const size = mode.kind === "placing" ? DEFAULT_SIZE[mode.node] : moving;
  const cells = size ? freeCells(board, size, moving?.id) : [];

  return (
    <div className="relative h-full">
      <div className="absolute inset-0 grid place-items-center" style={{ containerType: "size" }}>
        <div
          ref={grid}
          className="note-board"
          style={{ aspectRatio: `${COLS} / ${ROWS}`, width: `min(100cqw, 100cqh * ${COLS / ROWS})` }}
        >
          <svg className="note-edges" viewBox={`0 0 ${COLS} ${ROWS}`}>
            <defs>
              <marker id="note-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0 10 5 0 10z" />
              </marker>
            </defs>
            {arrows.map(({ edge, x1, y1, x2, y2 }) => (
              <line
                key={edge.id}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                markerEnd="url(#note-arrow)"
                data-active={entityId === `${EDGE_PREFIX}${edge.id}` || undefined}
              />
            ))}
          </svg>

          {board.nodes.map((node) => (
            <Shape key={node.id} node={node} grid={grid} active={entityId === `${NODE_PREFIX}${node.id}`} />
          ))}

          {mode.kind === "idle" &&
            arrows.map(({ edge, x1, y1, x2, y2 }) => {
              const id = `${EDGE_PREFIX}${edge.id}`;
              return (
                <Focusable
                  key={edge.id}
                  id={id}
                  actions={["select-entity"]}
                  active={entityId === id}
                  onSelect={() => contextEngine.setEntity(id)}
                  className="preview-hit note-edge-handle"
                  style={{ left: percent((x1 + x2) / 2, COLS), top: percent((y1 + y2) / 2, ROWS) }}
                >
                  {edge.label}
                </Focusable>
              );
            })}

          {cells.map(({ col, row }) => (
            <Focusable
              key={`${col}.${row}`}
              id={`${CELL_PREFIX}${col}.${row}`}
              onSelect={() => chooseCell(col, row)}
              className="note-cell"
              style={cellBox(col, row, 1, 1)}
            />
          ))}
        </div>
      </div>

      {!modelPicker && (
        <Island
          id="notes.island"
          view={islandView({ agentAvailable: ready, session, title: board.title, selectedText: selected ? selected.text : null, nodeCount: board.nodes.length })}
          idle={islandView({ agentAvailable: ready, session: EMPTY_SESSION, title: board.title, selectedText: selected ? selected.text : null, nodeCount: board.nodes.length })}
          open={details}
          onToggle={toggleDetails}
        />
      )}

      {/* One field: text for a shape while typing, a request to the assistant otherwise. */}
      {!modelPicker && !busy && (mode.kind === "typing" || (ready && mode.kind === "idle")) && (
        <div className="absolute inset-x-0 bottom-[1.1rem] z-10 flex flex-col items-center gap-[0.7rem]">
          {!draft && chips.length > 0 && (
            <div className="flex flex-wrap justify-center gap-2">
              {chips.slice(0, 3).map((chip, index) => (
                <FocusButton key={chip.label} id={`notes.suggest.${index}`} label={chip.label} onSelect={chip.run} className="scene-chip" />
              ))}
            </div>
          )}
          <div className="flex w-[44rem] max-w-[90%] gap-2">
            <TextTarget
              id={PROMPT_ID}
              value={draft}
              onChange={setDraft}
              onSubmit={() => (mode.kind === "typing" ? boardOps.submitText() : void sendToAgent(draft))}
              placeholder={
                mode.kind === "typing"
                  ? mode.target.kind === "title"
                    ? "Name this note"
                    : "Type the text"
                  : selected
                    ? `Say what to do with ${selected.text ? `“${selected.text}”` : "this shape"}`
                    : "Say what to draw or change"
              }
              className="scene-prompt flex-1"
            />
            {mode.kind === "idle" && (
              <FocusButton
                id="notes.send"
                label="Send"
                icon={<ArrowUp />}
                disabled={!draft.trim()}
                onSelect={() => void sendToAgent(draft)}
                className="scene-chip !min-h-[3.6rem]"
              />
            )}
          </div>
        </div>
      )}

      {modelPicker && (
        <Sheet title="Assistant model" aside={agent.agentName} onClose={closePicker}>
          <ModelPicker idPrefix="notes.model" availability={agent.availability} onClose={closePicker} />
        </Sheet>
      )}
    </div>
  );
}
