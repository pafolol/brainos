// src/modules/notes/BoardView.tsx
import { useEffect, useRef, useState, type CSSProperties, type Dispatch, type PointerEvent, type RefObject, type SetStateAction } from "react";
import { TextTarget } from "../../components/ui/controls";
import { Focusable, useFocusable } from "../../core/focus/Focusable";
import { inputEngine } from "../../core/input/InputEngine";
import { contextRegistry } from "../../core/context/ContextRegistry";
import { contextEngine } from "../../core/runtime";
import { pushBackHandler } from "../../core/shell/shell";
import { useContextProvider, useContextState } from "../../hooks/useContextActions";
import { COLS, DEFAULT_SIZE, PALETTE, ROWS, edgePoints, freeCells, moveNode, type BoardNode, type History } from "./board";
import { CELL_PREFIX, EDGE_PREFIX, NODE_PREFIX, PROMPT_ID, boardContext, edgeContext, nodeContext, type BoardViewState } from "./contexts";
import { apply, boardOps, chooseCell, chooseNode, useNotesUi } from "./notesUi";

const percent = (cells: number, of: number) => `${(cells / of) * 100}%`;

/** Where a run of cells sits on the board. */
function cellBox(col: number, row: number, w: number, h: number): CSSProperties {
  return { position: "absolute", left: percent(col, COLS), top: percent(row, ROWS), width: percent(w, COLS), height: percent(h, ROWS) };
}

const setDraft: Dispatch<SetStateAction<string>> = (next) =>
  useNotesUi.setState((ui) => ({ draft: typeof next === "function" ? next(ui.draft) : next }));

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
        if (event.button !== 0 || useNotesUi.getState().mode.kind !== "idle") return;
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
        if (useNotesUi.getState().mode.kind === "idle") boardOps.editText({ kind: "node", id: node.id });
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

  const view: BoardViewState = { board, mode, menu, undoable: history.past.length, redoable: history.future.length };

  // Registered once and reading the latest values through a ref: re-registering on every
  // edit would leave the engine without a context for a moment and send the bar back to page 1.
  const latest = useRef({ view, board, mode });
  latest.current = { view, board, mode };

  useContextProvider("notes.board", () => boardContext(latest.current.view, boardOps), []);
  useContextProvider(
    "notes.shape",
    ({ entityId: id }) => {
      const { view, board, mode } = latest.current;
      // In the middle of placing, moving, connecting or typing, only the way out is offered.
      if (mode.kind !== "idle" || !id) return null;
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
  useEffect(() => contextRegistry.invalidate(), [history, mode, menu]);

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

      {mode.kind === "typing" && (
        <div className="absolute inset-x-0 bottom-[1.1rem] z-10 flex justify-center">
          <TextTarget
            id={PROMPT_ID}
            value={draft}
            onChange={setDraft}
            onSubmit={boardOps.submitText}
            placeholder={mode.target.kind === "title" ? "Name this note" : "Type the text"}
            className="scene-prompt w-[44rem] max-w-[90%]"
          />
        </div>
      )}
    </div>
  );
}
