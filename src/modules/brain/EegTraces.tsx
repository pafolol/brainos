import { useEffect, useRef } from "react";
import { intentEngine, stimulus } from "../../core/runtime";

const CHANNELS = ["Fz", "Cz", "Pz", "Oz", "P3", "P4", "PO7", "PO8"];
/** How strongly each site shows the P300; largest over the parietal midline. */
const P300_WEIGHT = [0.45, 0.8, 1, 0.5, 0.75, 0.75, 0.4, 0.4];
const SAMPLE_RATE = 250;
const WINDOW_SECONDS = 4;
const SAMPLES = SAMPLE_RATE * WINDOW_SECONDS;

interface Marker {
  /** Sample index at which the event happened. */
  at: number;
  kind: "flash" | "p300";
}

/**
 * Synthetic EEG: pink-ish noise plus alpha, with an evoked response added
 * when the simulator reports a detection. This is an illustration of what the
 * decoder sees, not a recording — BrainOS receives decisions, never raw EEG.
 */
export function EegTraces() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;

    const buffers = CHANNELS.map(() => new Float32Array(SAMPLES));
    const drift = CHANNELS.map(() => 0);
    const phase = CHANNELS.map(() => Math.random() * Math.PI * 2);
    let head = 0; // total samples generated
    let markers: Marker[] = [];
    /** Sample index of pending evoked responses. */
    let evoked: number[] = [];

    const offStimulus = stimulus.subscribe(() => markers.push({ at: head, kind: "flash" }));
    const offIntent = intentEngine.subscribe((record) => {
      if (!record.decision.accepted) return;
      markers.push({ at: head, kind: "p300" });
      evoked.push(head);
    });

    const generate = (count: number) => {
      for (let n = 0; n < count; n++) {
        const t = head / SAMPLE_RATE;
        for (let c = 0; c < CHANNELS.length; c++) {
          drift[c] = drift[c] * 0.97 + (Math.random() - 0.5) * 0.55;
          const alpha = Math.sin(t * Math.PI * 2 * (9.5 + c * 0.25) + phase[c]) * (c >= 3 ? 0.5 : 0.25);
          let value = drift[c] + alpha + (Math.random() - 0.5) * 0.35;
          for (const start of evoked) {
            // Gaussian bump peaking ~300 ms after the event.
            const ms = ((head - start) / SAMPLE_RATE) * 1000;
            value += 2.6 * P300_WEIGHT[c] * Math.exp(-Math.pow((ms - 320) / 90, 2));
          }
          buffers[c][head % SAMPLES] = value;
        }
        head++;
      }
      evoked = evoked.filter((start) => head - start < SAMPLE_RATE);
      markers = markers.filter((marker) => head - marker.at < SAMPLES);
    };

    const styles = getComputedStyle(document.documentElement);
    const colorP300 = styles.getPropertyValue("--sig-p300").trim() || "#ffc46b";
    const colorText = styles.getPropertyValue("--muted").trim() || "#9097ad";

    let frame = 0;
    let last = performance.now();
    let carry = 0;

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const ratio = window.devicePixelRatio || 1;
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
        element.width = Math.round(width * ratio);
        element.height = Math.round(height * ratio);
      }

      carry += (Math.min(now - last, 100) / 1000) * SAMPLE_RATE;
      last = now;
      const due = Math.floor(carry);
      carry -= due;
      generate(due);

      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);

      const gutter = Math.max(34, width * 0.045);
      const plotWidth = width - gutter;
      const rowHeight = height / CHANNELS.length;
      const xOf = (index: number) => gutter + ((index - (head - SAMPLES)) / SAMPLES) * plotWidth;

      for (const marker of markers) {
        const x = xOf(marker.at);
        if (x < gutter) continue;
        context.fillStyle = colorP300;
        context.globalAlpha = marker.kind === "p300" ? 0.9 : 0.22;
        context.fillRect(x, 0, marker.kind === "p300" ? 2 : 1, height);
        if (marker.kind === "p300") {
          // Shade the window in which the response appears.
          context.globalAlpha = 0.08;
          context.fillRect(x, 0, (0.6 * SAMPLE_RATE * plotWidth) / SAMPLES, height);
        }
      }
      context.globalAlpha = 1;

      context.font = `${Math.max(10, rowHeight * 0.36)}px "JetBrains Mono Variable", monospace`;
      context.textBaseline = "middle";
      for (let c = 0; c < CHANNELS.length; c++) {
        const baseline = rowHeight * (c + 0.5);
        context.fillStyle = colorText;
        context.fillText(CHANNELS[c], 0, baseline);

        context.beginPath();
        const step = Math.max(1, Math.floor(SAMPLES / plotWidth));
        for (let i = Math.max(0, head - SAMPLES); i < head; i += step) {
          const y = baseline - buffers[c][i % SAMPLES] * rowHeight * 0.3;
          if (i === Math.max(0, head - SAMPLES)) context.moveTo(xOf(i), y);
          else context.lineTo(xOf(i), y);
        }
        context.strokeStyle = `hsla(${330 - c * 9}, 90%, 76%, 0.9)`;
        context.lineWidth = 1.3;
        context.stroke();
      }
    };

    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      offStimulus();
      offIntent();
    };
  }, []);

  return <canvas ref={canvas} className="h-full w-full" />;
}
