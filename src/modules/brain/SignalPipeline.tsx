import { useEffect, useRef, useState } from "react";
import { SOURCE_COLOR, SOURCE_LABEL } from "../../components/ui/signalColors";
import { useFocusStore } from "../../core/focus/focusStore";
import { describeCommand, type InputSource } from "../../core/input/commands";
import { useTelemetry } from "../../stores/telemetryStore";

type NodeSource = Extract<InputSource, "ssvep" | "gaze" | "keyboard" | "mouse" | "controller" | "websocket">;

const SOURCES: { id: NodeSource; y: number }[] = [
  { id: "ssvep", y: 44 },
  { id: "gaze", y: 106 },
  { id: "keyboard", y: 178 },
  { id: "mouse", y: 240 },
  { id: "controller", y: 302 },
  { id: "websocket", y: 364 },
];

const SOURCE_RIGHT = 196;
const INTENT = { x: 350, y: 40, w: 180, h: 70 };
const ENGINE = { x: 590, y: 168, w: 180, h: 72 };
const SHELL = { x: 840, y: 168, w: 150, h: 72 };

const midY = (box: { y: number; h: number }) => box.y + box.h / 2;

/** Signals pass through the Intent Engine; ready-made commands go straight to the Input Engine. */
const toIntent = (y: number) =>
  `M${SOURCE_RIGHT} ${y} C ${SOURCE_RIGHT + 80} ${y}, ${INTENT.x - 80} ${midY(INTENT)}, ${INTENT.x} ${midY(INTENT)}`;
const INTENT_TO_ENGINE = `M${INTENT.x + INTENT.w} ${midY(INTENT)} C ${ENGINE.x - 10} ${midY(INTENT)}, ${ENGINE.x - 70} ${midY(ENGINE)}, ${ENGINE.x} ${midY(ENGINE)}`;
const toEngine = (y: number) =>
  `M${SOURCE_RIGHT} ${y} C ${SOURCE_RIGHT + 200} ${y}, ${ENGINE.x - 200} ${midY(ENGINE)}, ${ENGINE.x} ${midY(ENGINE)}`;
const ENGINE_TO_SHELL = `M${ENGINE.x + ENGINE.w} ${midY(ENGINE)} L ${SHELL.x} ${midY(SHELL)}`;

const viaIntent = (source: NodeSource) => source === "ssvep" || source === "gaze";
const sourceY = (source: NodeSource) => SOURCES.find((s) => s.id === source)?.y ?? 0;

/** Demo and scripted commands enter where an external controller would. */
function nodeFor(source: InputSource): NodeSource {
  return source === "api" || source === "demo" || source === "system" ? "websocket" : source;
}

interface Pulse {
  id: number;
  path: string;
  color: string;
  durationMs: number;
}

function PulseDot({ pulse, onDone }: { pulse: Pulse; onDone: (id: number) => void }) {
  const motion = useRef<SVGAnimateMotionElement>(null);
  useEffect(() => {
    motion.current?.beginElement();
    const timer = setTimeout(() => onDone(pulse.id), pulse.durationMs + 60);
    return () => clearTimeout(timer);
  }, [pulse.id, pulse.durationMs, onDone]);

  return (
    <circle r="6" fill={pulse.color} style={{ filter: `drop-shadow(0 0 6px ${pulse.color})` }}>
      <animateMotion
        ref={motion}
        path={pulse.path}
        dur={`${pulse.durationMs}ms`}
        begin="indefinite"
        fill="freeze"
        calcMode="spline"
        keyTimes="0;1"
        keySplines="0.4 0 0.2 1"
      />
    </circle>
  );
}

function Box({
  box,
  title,
  detail,
  color,
  flashKey,
}: {
  box: { x: number; y: number; w: number; h: number };
  title: string;
  detail: string;
  color: string;
  flashKey: number;
}) {
  return (
    <g>
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx="16" fill="rgba(255,255,255,0.045)" stroke="rgba(255,255,255,0.16)" />
      {/* Re-keyed on every event so the flash restarts. */}
      <rect key={flashKey} x={box.x} y={box.y} width={box.w} height={box.h} rx="16" fill={color} className="brain-flash" />
      <text x={box.x + box.w / 2} y={box.y + 30} textAnchor="middle" className="fill-text font-display" fontSize="14" fontWeight="500">
        {title}
      </text>
      <text x={box.x + box.w / 2} y={box.y + 52} textAnchor="middle" className="fill-muted" fontSize="12.5">
        {detail.length > 26 ? `${detail.slice(0, 25)}…` : detail}
      </text>
    </g>
  );
}

let pulseId = 0;

/**
 * The architecture, live: every command that reaches the shell is drawn
 * travelling from its source, in that source's colour.
 */
export function SignalPipeline() {
  const lastCommand = useTelemetry((s) => s.lastCommand);
  const lastIntent = useTelemetry((s) => s.lastIntent);
  const gazeSeenAt = useTelemetry((s) => s.gazeSeenAt);
  const activity = useTelemetry((s) => s.sourceActivity);
  const focusedId = useFocusStore((s) => s.focusedId);
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const mounted = useRef(false);

  const spawn = (pulse: Omit<Pulse, "id">) =>
    setPulses((list) => [...list.slice(-24), { ...pulse, id: ++pulseId }]);
  const remove = useRef((id: number) => setPulses((list) => list.filter((p) => p.id !== id))).current;

  useEffect(() => {
    if (!mounted.current || !lastCommand) return;
    const node = nodeFor(lastCommand.source);
    const color = SOURCE_COLOR[lastCommand.source];
    const y = sourceY(node);
    spawn({
      color,
      durationMs: viaIntent(node) ? 760 : 560,
      path: viaIntent(node)
        ? `${toIntent(y)} ${INTENT_TO_ENGINE} ${ENGINE_TO_SHELL}`
        : `${toEngine(y)} ${ENGINE_TO_SHELL}`,
    });
  }, [lastCommand]);

  // A rejected detection reaches the Intent Engine and stops there.
  useEffect(() => {
    if (!mounted.current || !lastIntent || lastIntent.decision.accepted) return;
    spawn({ color: SOURCE_COLOR.ssvep, durationMs: 420, path: toIntent(sourceY("ssvep")) });
  }, [lastIntent]);

  useEffect(() => {
    if (!mounted.current || !gazeSeenAt) return;
    spawn({ color: SOURCE_COLOR.gaze, durationMs: 420, path: toIntent(sourceY("gaze")) });
  }, [gazeSeenAt]);

  useEffect(() => {
    mounted.current = true;
  }, []);

  const intentDetail = lastIntent
    ? `${lastIntent.decision.accepted ? "accepted" : "rejected"}, ${Math.round(lastIntent.decision.confidence * 100)}%`
    : "waiting for a signal";

  return (
    <svg viewBox="0 0 1000 408" className="h-full w-full" fill="none">
      <style>{`
        .brain-flash { opacity: 0; animation: brain-flash 900ms ease-out; }
        @keyframes brain-flash { from { opacity: 0.55; } to { opacity: 0; } }
      `}</style>

      <g stroke="rgba(255,255,255,0.13)" strokeWidth="1.5">
        {SOURCES.map((source) => (
          <path key={source.id} d={viaIntent(source.id) ? toIntent(source.y) : toEngine(source.y)} />
        ))}
        <path d={INTENT_TO_ENGINE} />
        <path d={ENGINE_TO_SHELL} />
      </g>

      {SOURCES.map((source) => {
        const seen = source.id === "websocket" ? Math.max(activity.websocket ?? 0, activity.api ?? 0, activity.demo ?? 0) : (activity[source.id] ?? 0);
        const color = SOURCE_COLOR[source.id];
        return (
          <g key={source.id}>
            <rect x="4" y={source.y - 23} width={SOURCE_RIGHT - 4} height="46" rx="14" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.12)" />
            <rect key={seen} x="4" y={source.y - 23} width={SOURCE_RIGHT - 4} height="46" rx="14" fill={color} className="brain-flash" />
            <circle cx="26" cy={source.y} r="5" fill={color} />
            <text x="44" y={source.y + 5} className="fill-text" fontSize="14.5" fontWeight="550">
              {SOURCE_LABEL[source.id]}
            </text>
          </g>
        );
      })}

      <Box box={INTENT} title="Intent Engine" detail={intentDetail} color={SOURCE_COLOR.ssvep} flashKey={lastIntent?.id ?? 0} />
      <Box
        box={ENGINE}
        title="Input Engine"
        detail={lastCommand ? describeCommand(lastCommand.command) : "no commands yet"}
        color={lastCommand ? SOURCE_COLOR[lastCommand.source] : "transparent"}
        flashKey={lastCommand?.id ?? 0}
      />
      <Box box={SHELL} title="BrainOS" detail={focusedId ?? "nothing focused"} color="var(--focus)" flashKey={lastCommand?.id ?? 0} />

      <text x={INTENT.x + INTENT.w / 2} y={INTENT.y + INTENT.h + 22} textAnchor="middle" className="fill-faint" fontSize="12">
        signals: where and which
      </text>
      <text x={ENGINE.x + ENGINE.w / 2} y={ENGINE.y + ENGINE.h + 22} textAnchor="middle" className="fill-faint" fontSize="12">
        one command vocabulary
      </text>

      {pulses.map((pulse) => (
        <PulseDot key={pulse.id} pulse={pulse} onDone={remove} />
      ))}
    </svg>
  );
}
