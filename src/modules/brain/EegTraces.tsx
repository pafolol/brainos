import { useEffect, useRef } from "react";
import { intentEngine, stimulus } from "../../core/runtime";

const CHANNELS = ["Fz", "Cz", "Pz", "Oz", "P3", "P4", "PO7", "PO8"];
/** How strongly each site shows the SSVEP; largest over the visual cortex at the back of the head. */
const SSVEP_WEIGHT = [0.08, 0.15, 0.4, 1, 0.45, 0.45, 0.8, 0.8];
/** How long the illustrated response lasts, in seconds. */
const RESPONSE_SECONDS = 1.6;
const SAMPLE_RATE = 250;
const WINDOW_SECONDS = 4;
const SAMPLES = SAMPLE_RATE * WINDOW_SECONDS;

/** A detection: when it happened and the frequency that was found. */
interface Response {
  /** Sample index at which the detection arrived. */
  at: number;
  frequency: number;
}

/**
 * Synthetic EEG: pink-ish noise plus alpha, with an oscillation at the
 * detected action's flicker frequency added when a detection is accepted. This is an illustration of what the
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
    let responses: Response[] = [];

    const offIntent = intentEngine.subscribe((record) => {
      const { signal } = record;
      if (!record.decision.accepted || signal.kind !== "ssvep") return;
      const slot = stimulus.targets().find((target) => target.id === signal.target);
      responses.push({ at: head, frequency: signal.frequency ?? slot?.frequency ?? 10 });
    });

    const generate = (count: number) => {
      for (let n = 0; n < count; n++) {
        const t = head / SAMPLE_RATE;
        for (let c = 0; c < CHANNELS.length; c++) {
          drift[c] = drift[c] * 0.97 + (Math.random() - 0.5) * 0.55;
          const alpha = Math.sin(t * Math.PI * 2 * (9.5 + c * 0.25) + phase[c]) * (c >= 3 ? 0.5 : 0.25);
          let value = drift[c] + alpha + (Math.random() - 0.5) * 0.35;
          for (const response of responses) {
            // The cortex follows the flicker: a steady oscillation that fades out.
            const seconds = (head - response.at) / SAMPLE_RATE;
            if (seconds > RESPONSE_SECONDS) continue;
            const envelope = Math.sin((Math.PI * seconds) / RESPONSE_SECONDS);
            value += 1.7 * SSVEP_WEIGHT[c] * envelope * Math.sin(2 * Math.PI * response.frequency * seconds);
          }
          buffers[c][head % SAMPLES] = value;
        }
        head++;
      }
      responses = responses.filter((response) => head - response.at < SAMPLES);
    };

    const styles = getComputedStyle(document.documentElement);
    const colorSsvep = styles.getPropertyValue("--sig-ssvep").trim() || "#ffc46b";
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

      for (const response of responses) {
        const x = xOf(response.at);
        if (x < gutter) continue;
        context.fillStyle = colorSsvep;
        context.globalAlpha = 0.9;
        context.fillRect(x, 0, 2, height);
        // Shade the stretch in which the response shows, and name its frequency.
        context.globalAlpha = 0.08;
        context.fillRect(x, 0, (RESPONSE_SECONDS * SAMPLE_RATE * plotWidth) / SAMPLES, height);
        context.globalAlpha = 0.9;
        context.font = '11px "JetBrains Mono Variable", monospace';
        context.textBaseline = "top";
        context.fillText(`${response.frequency} Hz`, x + 5, 2);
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
      offIntent();
    };
  }, []);

  return <canvas ref={canvas} className="h-full w-full" />;
}
