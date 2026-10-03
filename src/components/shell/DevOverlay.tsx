import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState, type ReactNode } from "react";
import { useFocusStore } from "../../core/focus/focusStore";
import { describeCommand } from "../../core/input/commands";
import { useContextState } from "../../hooks/useContextActions";
import { useSettings } from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { useTelemetry } from "../../stores/telemetryStore";
import { SOURCE_COLOR } from "../ui/signalColors";

function useFps(active: boolean): number {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    if (!active) return;
    let frames = 0;
    let since = performance.now();
    let handle = requestAnimationFrame(function tick(now) {
      frames++;
      if (now - since >= 500) {
        setFps(Math.round((frames * 1000) / (now - since)));
        frames = 0;
        since = now;
      }
      handle = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(handle);
  }, [active]);
  return fps;
}

function Cell({ label, children, width }: { label: string; children: ReactNode; width: string }) {
  return (
    <div className="flex-none" style={{ width }}>
      <div className="text-[0.72rem] text-faint">{label}</div>
      <div className="mt-0.5 truncate text-[0.92rem] text-text">{children}</div>
    </div>
  );
}

const dash = <span className="text-faint">none</span>;

/**
 * Live readout of the input pipeline, docked along the bottom edge.
 * Toggle with F1; it never takes pointer input, so it cannot affect a demo.
 */
export function DevOverlay() {
  const visible = useSettings((s) => s.developerMode);
  const fps = useFps(visible);
  const focusedId = useFocusStore((s) => s.focusedId);
  const hoveredId = useFocusStore((s) => s.hoveredId);
  const gazeTargetId = useFocusStore((s) => s.gazeTargetId);
  const stimulatedIds = useFocusStore((s) => s.stimulatedIds);
  const scope = useFocusStore((s) => s.scope);
  const activeModuleId = useShell((s) => s.activeModuleId);
  const lastCommand = useTelemetry((s) => s.lastCommand);
  const commands = useTelemetry((s) => s.commands);
  const socket = useTelemetry((s) => s.socket);
  const { entityId, context } = useContextState();
  const contextId = context?.id;

  // Layouts leave room for the dock so nothing is hidden behind it.
  useEffect(() => {
    document.documentElement.style.setProperty("--dev-dock", visible ? "6.4rem" : "0rem");
  }, [visible]);

  const socketLabel =
    socket.state === "connected"
      ? `${socket.clients} client${socket.clients === 1 ? "" : "s"}`
      : socket.state === "listening"
        ? "listening"
        : socket.state === "error"
          ? "error"
          : "offline";
  const socketColor =
    socket.state === "connected"
      ? "var(--sig-controller)"
      : socket.state === "listening"
        ? "var(--sig-p300)"
        : "var(--sig-websocket)";

  return (
    <AnimatePresence>
      {visible && (
        <motion.aside
          initial={{ y: "100%", opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: "100%", opacity: 0 }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-50 h-[6.4rem] border-t border-line-strong bg-ink-raised/92 px-[2rem] font-mono backdrop-blur-xl"
        >
          <div className="flex h-[3.7rem] items-center gap-[1.6rem]">
            <Cell label="command" width="12rem">
              {lastCommand ? describeCommand(lastCommand.command) : dash}
            </Cell>
            <Cell label="source" width="7rem">
              {lastCommand ? (
                <span style={{ color: SOURCE_COLOR[lastCommand.source] }}>{lastCommand.source}</span>
              ) : (
                dash
              )}
            </Cell>
            <Cell label="focused" width="11rem">
              {focusedId ?? dash}
            </Cell>
            <Cell label="hovered" width="8rem">
              {hoveredId ?? dash}
            </Cell>
            <Cell label="entity / context" width="13rem">
              {entityId ? <span className="text-p300">{entityId}</span> : dash}
              {contextId && <span className="ml-2 text-faint">{contextId}</span>}
            </Cell>
            <Cell label="gaze target" width="10rem">
              {gazeTargetId ? <span className="text-gaze">{gazeTargetId}</span> : dash}
            </Cell>
            <Cell label="stimulated" width="9rem">
              {stimulatedIds.length ? <span className="text-p300">{stimulatedIds.join(" ")}</span> : dash}
            </Cell>
            <Cell label="module" width="7rem">
              {activeModuleId ?? "home"}
            </Cell>
            <Cell label="scope" width="8rem">
              {scope}
            </Cell>
            <Cell label={`socket ${socket.endpoint?.replace("ws://", "") ?? ""}`} width="12rem">
              <span style={{ color: socketColor }}>{socketLabel}</span>
              {socket.error && <span className="ml-2 text-faint">{socket.error}</span>}
            </Cell>
            <div className="ml-auto text-right">
              <div className="text-[0.72rem] text-faint">fps</div>
              <div className="mt-0.5 text-[0.92rem] tabular-nums">{fps || "…"}</div>
            </div>
          </div>
          <div className="flex h-[2.3rem] items-center gap-2 overflow-hidden border-t border-line text-[0.78rem]">
            <span className="mr-2 flex-none text-faint">recent</span>
            <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              {commands.slice(0, 14).map((event, index) => (
                <span
                  key={event.id}
                  className="flex-none rounded-md border border-line px-2 py-0.5"
                  style={{ color: SOURCE_COLOR[event.source], opacity: 1 - index * 0.06 }}
                >
                  {describeCommand(event.command)}
                </span>
              ))}
            </span>
            <span className="flex-none pl-4 text-faint">F1 hide · F2 demo console · F11 fullscreen · Ctrl+Shift+Q quit</span>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
