import { useEffect, useState } from "react";
import { system, type GazeFeatures } from "../../core/system";

const EYE_WIDTH = 150;
const EYE_HEIGHT = 62;
/** A fully open eye measures about this (lid gap / eye width). */
const OPEN_REFERENCE = 0.32;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** One eye as the tracker sees it: the lids open and close, the iris moves inside. */
function Eye({
  centre,
  iris,
  pupil,
  openness,
}: {
  centre: number;
  iris: [number, number];
  pupil: [number, number];
  openness: number;
}) {
  const open = clamp(openness / OPEN_REFERENCE, 0.06, 1.15);
  const ry = (EYE_HEIGHT / 2) * open;
  // Offsets arrive in eye widths from the eye's centre, on both axes.
  const x = centre + clamp(iris[0], -0.5, 0.5) * EYE_WIDTH;
  const y = 60 + clamp(iris[1], -0.25, 0.25) * EYE_WIDTH;
  return (
    <>
      <ellipse cx={centre} cy={60} rx={EYE_WIDTH / 2} ry={ry} className="fill-panel-strong stroke-line-strong" strokeWidth={2} />
      <circle cx={x} cy={y} r={Math.min(17, ry)} className="fill-gaze" />
      <circle cx={x} cy={y} r={Math.min(6, ry / 2)} className="fill-ink" />
      {/* The pupil as measured from the camera's pixels; the disc above is the model's guess. */}
      <circle
        cx={centre + clamp(pupil[0], -0.5, 0.5) * EYE_WIDTH}
        cy={60 + clamp(pupil[1], -0.25, 0.25) * EYE_WIDTH}
        r={5}
        className="fill-none stroke-text"
        strokeWidth={2}
      />
    </>
  );
}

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
      <svg viewBox="0 0 400 120" className={`h-[7.5rem] w-[25rem] flex-none transition-opacity ${features ? "" : "opacity-30"}`}>
        {/* The camera's image is not mirrored; swapping the eyes and the sign makes this one. */}
        <Eye
          centre={105}
          iris={features ? [-features.irisR[0], features.irisR[1]] : [0, 0]}
          pupil={features ? [-features.pupilR[0], features.pupilR[1]] : [0, 0]}
          openness={features?.openness ?? OPEN_REFERENCE}
        />
        <Eye
          centre={295}
          iris={features ? [-features.irisL[0], features.irisL[1]] : [0, 0]}
          pupil={features ? [-features.pupilL[0], features.pupilL[1]] : [0, 0]}
          openness={features?.openness ?? OPEN_REFERENCE}
        />
      </svg>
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
