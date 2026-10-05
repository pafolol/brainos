import { useEffect, useState } from "react";
import { EyesView, OPEN_REFERENCE } from "../../components/gaze/EyesView";
import { system, type GazeFeatures } from "../../core/system";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function Meter({ label, value, text }: { label: string; value: number; text: string }) {
  return (
    <div className="flex items-center gap-3 text-[0.92rem]">
      <span className="w-[7.5rem] text-muted">{label}</span>
      <span className="relative h-1.5 w-[9rem] rounded-full bg-panel-strong">
        <span className="absolute left-1/2 top-0 h-full w-px bg-line-strong" />
        <span
          className="absolute top-[-0.2rem] size-[0.65rem] -translate-x-1/2 rounded-full bg-gaze"
          style={{ left: `${clamp(value, 0, 1) * 100}%` }}
        />
      </span>
      <span className="w-[3.5rem] text-right font-mono text-text">{text}</span>
    </div>
  );
}

/**
 * What the webcam tracker sees, live: both irises, the lids, the head pose
 * and how sure the model is. Works before calibration, which is the point —
 * it shows whether the camera can follow the eyes at all.
 *
 * Drawn like a mirror: your left is on the left.
 */
export function GazeLiveView() {
  const [features, setFeatures] = useState<GazeFeatures | null>(null);

  useEffect(() => system.onGazeFeatures(setFeatures), []);

  return (
    <div className="row !items-center justify-between gap-6 !py-4">
      <span className="flex-none">
        <span className="block text-[1.1rem] font-semibold text-text">Live view</span>
        <span className="block max-w-[16rem] text-[0.92rem] text-muted">
          {features
            ? "Move your eyes: the white ring (measured pupil) should follow them further than the disc. Blink: the lids should close."
            : "No face in view"}
        </span>
      </span>
      <EyesView features={features} className="h-[7.5rem] w-[25rem] flex-none" />
      <div className="flex flex-none flex-col gap-2">
        <Meter label="Gaze left/right" value={0.5 - (features?.gaze[0] ?? 0) * 1.5} text={(features ? -features.gaze[0] : 0).toFixed(2)} />
        <Meter label="Gaze up/down" value={0.5 - (features?.gaze[1] ?? 0) * 1.5} text={(features?.gaze[1] ?? 0).toFixed(2)} />
        <Meter label="Face gaze left/right" value={0.5 - (features?.faceGaze[0] ?? 0)} text={(features ? -features.faceGaze[0] : 0).toFixed(2)} />
        <Meter label="Face gaze up/down" value={0.5 - (features?.faceGaze[1] ?? 0)} text={(features?.faceGaze[1] ?? 0).toFixed(2)} />
        <Meter label="Head turn" value={0.5 - (features?.yaw ?? 0) * 2} text={(features ? -features.yaw : 0).toFixed(2)} />
        <Meter label="Head nod" value={0.5 + (features?.pitch ?? 0) * 2} text={(features?.pitch ?? 0).toFixed(2)} />
        <Meter label="Eyes open" value={(features?.openness ?? 0) / (OPEN_REFERENCE * 1.5)} text={(features?.openness ?? 0).toFixed(2)} />
        <Meter label="Face score" value={features?.score ?? 0} text={`${Math.round((features?.score ?? 0) * 100)}%`} />
      </div>
    </div>
  );
}
