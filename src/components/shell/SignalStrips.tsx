import { useEffect, useRef, useState } from "react";
import { useFocusStore } from "../../core/focus/focusStore";
import { system, type GazeFeatures } from "../../core/system";
import { eegWaves, type Trace, type Waves } from "../../core/waves";
import { EyesView } from "../gaze/EyesView";
import { useShell } from "../../stores/shellStore";

/** A strip with nothing new for this long shows as having no signal. */
const SILENT_MS = 2000;
/** Redrawn this often; the signals themselves change faster than is worth painting. */
const FRAME_MS = 50;

/** How a strip turns its numbers into heights. */
type Scale =
  /** Around its own middle, as tall as its own swing: a wave. */
  | { kind: "wave"; floor: number }
  /** Between two fixed ends: a position. */
  | { kind: "range"; from: number; to: number };

function draw(canvas: HTMLCanvasElement, waves: Waves, scales: (trace: Trace) => Scale, color: string): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.clearRect(0, 0, width, height);
  const rows = waves.traces.length;
  if (rows === 0) return;

  const rowHeight = height / rows;
  context.lineWidth = Math.max(1, ratio);
  context.strokeStyle = color;
  context.lineJoin = "round";
  waves.traces.forEach((trace, row) => {
    const values = trace.read();
    if (values.length < 2) return;
    const scale = scales(trace);
    let middle = 0;
    let half = 1;
    if (scale.kind === "range") {
      middle = (scale.from + scale.to) / 2;
      half = (scale.to - scale.from) / 2;
    } else {
      middle = values.reduce((sum, value) => sum + value, 0) / values.length;
      const swing = Math.sqrt(values.reduce((sum, value) => sum + (value - middle) ** 2, 0) / values.length);
      // Three times its usual swing fills the row; a quiet signal is not blown up into noise.
      half = Math.max(3 * swing, scale.floor);
    }
    const centre = rowHeight * (row + 0.5);
    const reach = rowHeight * 0.42;
    // The newest value is at the right edge, wherever the strip started filling.
    const step = width / (trace.capacity - 1);
    const offset = width - (values.length - 1) * step;
    context.beginPath();
    values.forEach((value, index) => {
      const y = centre - Math.max(-1, Math.min(1, (value - middle) / half)) * reach;
      if (index === 0) context.moveTo(offset, y);
      else context.lineTo(offset + index * step, y);
    });
    context.stroke();
  });
}

interface StripProps {
  title: string;
  side: "left" | "right";
  waves: Waves;
  scales: (trace: Trace) => Scale;
  /** CSS colour of the lines. */
  color: string;
  /** Said in place of the title while nothing is arriving. */
  silent: string;
}

function Strip({ title, side, waves, scales, color, silent }: StripProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let shown = "";
    const timer = setInterval(() => {
      if (!canvas.current || !root.current) return;
      const quiet = performance.now() - waves.heardAt > SILENT_MS || waves.heardAt === 0;
      root.current.toggleAttribute("data-silent", quiet);
      if (heading.current) heading.current.textContent = quiet ? silent : title;
      // The row labels follow whatever channels are arriving.
      const labels = waves.traces.map((trace) => trace.name).join("|");
      if (names.current && labels !== shown) {
        shown = labels;
        names.current.replaceChildren(
          ...waves.traces.map((trace) => Object.assign(document.createElement("span"), { textContent: trace.name })),
        );
      }
      draw(canvas.current, waves, scales, getComputedStyle(root.current).color);
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, [waves, scales, title, silent]);

  return (
    <div ref={root} className="signal-strip" data-side={side} style={{ color }} data-silent aria-hidden="true">
      <span ref={heading} className="signal-strip-title">
        {silent}
      </span>
      <div className="signal-strip-body">
        <div ref={names} className="signal-strip-names" />
        <canvas ref={canvas} />
      </div>
    </div>
  );
}

const EEG_SCALE = (): Scale => ({ kind: "wave", floor: 5 });

/**
 * The eyes as the tracker sees them, as in Settings and its calibration:
 * the irises move with the user's own, and the lids close when they blink.
 */
function EyesStrip() {
  const [features, setFeatures] = useState<GazeFeatures | null>(null);
  useEffect(() => system.onGazeFeatures(setFeatures), []);
  return (
    <div className="signal-strip" data-side="right" data-silent={!features || undefined} aria-hidden="true">
      <span className="signal-strip-title">{features ? "Eyes" : "Eyes: not tracked"}</span>
      <EyesView features={features} className="min-h-0 w-full flex-1" />
    </div>
  );
}

/**
 * Two small strips in the bottom corners of an app: on the left the EEG the
 * decoder is reading, one line for each channel it analyses, and on the
 * right the eyes as the tracker sees them, moving and blinking with the
 * user's own. They are there to be glanced at: is the headset on, is the
 * signal alive, are the eyes being followed. Nothing in them can be
 * selected, and nothing in them flashes.
 *
 * Shown inside apps, in the room the action row leaves at either side. Not
 * on the home screen, and not on the keyboard, whose keys take the corners.
 */
export function SignalStrips() {
  const module = useShell((s) => s.activeModuleId);
  const overlay = useFocusStore((s) => s.scope.startsWith("overlay:"));
  const visible = module !== null && module !== "keyboard" && !overlay;

  if (!visible) return null;
  return (
    <>
      <Strip
        title="EEG"
        side="left"
        waves={eegWaves}
        scales={EEG_SCALE}
        color="var(--sig-ssvep)"
        silent="EEG: no signal"
      />
      <EyesStrip />
    </>
  );
}
