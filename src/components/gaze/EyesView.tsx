import type { GazeFeatures } from "../../core/system";

const EYE_WIDTH = 150;
const EYE_HEIGHT = 62;
/** A fully open eye measures about this (lid gap / eye width). */
export const OPEN_REFERENCE = 0.32;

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

/**
 * Both eyes as the webcam tracker sees them, live: the irises move, the
 * lids close on a blink. Dimmed with no face in view.
 *
 * Drawn like a mirror: your left is on the left.
 */
export function EyesView({ features, className = "" }: { features: GazeFeatures | null; className?: string }) {
  return (
    <svg viewBox="0 0 400 120" className={`transition-opacity ${features ? "" : "opacity-30"} ${className}`}>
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
  );
}
