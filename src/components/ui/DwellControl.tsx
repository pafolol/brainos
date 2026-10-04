import { useEffect, useRef, type ReactNode } from "react";
import { Dwell } from "../../core/focus/dwell";
import { useFocusable } from "../../core/focus/Focusable";
import { CONTROL_ACTION } from "../../core/focus/types";

interface DwellControlProps {
  id: string;
  label: string;
  icon: ReactNode;
  /**
   * Called every frame while the control is engaged, with the seconds since
   * the previous call. Move, scroll or zoom in proportion to it.
   */
  onHold: (seconds: number) => void;
  /** One discrete step, for SELECT (Enter, a click). */
  onStep: () => void;
  /** How long attention must rest on the control before it starts. */
  dwellMs?: number;
  /** How long attention may wander off before the control stops. */
  toleranceMs?: number;
  disabled?: boolean;
  /** Replaces the round button look, for controls that carry a label. */
  className?: string;
  /** Text shown beside the icon. */
  children?: ReactNode;
}

/**
 * A control that works by resting your eyes on it.
 *
 * It reads attention from the focus system (gaze-targeted, or hovered when a
 * mouse is standing in for the eyes), not from any device, and uses a dwell
 * so that a passing glance does nothing. The ring around it fills while it
 * waits and stays lit while it acts. Once running it carries on through a
 * brief look away, and stops when attention has been gone too long.
 */
export function DwellControl({
  id,
  label,
  icon,
  onHold,
  onStep,
  dwellMs,
  toleranceMs,
  disabled,
  className,
  children,
}: DwellControlProps) {
  const { ref, props, state } = useFocusable<HTMLDivElement>({ id, onSelect: onStep, disabled, actions: [CONTROL_ACTION, "hold"] });
  const attending = !disabled && (state.gazed || state.hovered);

  // The newest callback and attention, readable from the animation loop.
  const live = useRef({ attending, onHold });
  live.current = { attending, onHold };
  const dwell = useRef(new Dwell());
  const frame = useRef(0);
  if (dwellMs !== undefined) dwell.current.configure({ dwellMs });
  if (toleranceMs !== undefined) dwell.current.configure({ toleranceMs });

  useEffect(() => {
    if (!attending) return;
    const tick = (now: number) => {
      const step = dwell.current.update(live.current.attending, now);
      const element = ref.current;
      if (element) {
        // Written straight to the element: this changes every frame.
        element.style.setProperty("--dwell", String(step.progress));
        element.toggleAttribute("data-engaged", step.engaged);
        // Still running, but the eyes are elsewhere: shown so it is no surprise.
        element.toggleAttribute("data-away", step.engaged && step.away);
      }
      if (step.engaged && step.seconds > 0) live.current.onHold(step.seconds);
      // Keep running while attention is away but still within the tolerance.
      frame.current = step.tracking ? requestAnimationFrame(tick) : 0;
    };
    if (!frame.current) frame.current = requestAnimationFrame(tick);
    // The loop ends itself once the dwell stops tracking.
  }, [attending, ref]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );

  return (
    <div ref={ref} {...props} className={`fx ${className ?? "dwell-control"}`} aria-label={label} title={label}>
      <span className="dwell-ring" />
      <span className="dwell-icon">{icon}</span>
      {children}
    </div>
  );
}
