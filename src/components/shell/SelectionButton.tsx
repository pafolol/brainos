import { Crosshair, Home, Target } from "lucide-react";
import { useRef, useState } from "react";
import { FocusScope } from "../../core/focus/Focusable";
import { useFocusStore } from "../../core/focus/focusStore";
import { inputEngine } from "../../core/input/InputEngine";
import {
  cancelSelection,
  startSelection,
  useSelection,
} from "../../stores/selectionStore";
import { useSettings } from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { AimScreen } from "../keyboard/GazeKey";
import { DwellControl } from "../ui/DwellControl";

/** Calls further apart than this belong to a new stare, not the same one. */
const NEW_STARE_MS = 300;

/**
 * "Start selection": the only way the eyes select anything.
 *
 * Stare at it for a few seconds and selecting switches on; the next thing
 * the eyes rest on becomes the selection, and its four actions start to
 * flicker. The long stare is deliberate: eyes pass over a corner of the
 * screen all the time, and none of that should start anything.
 *
 * Below it, in every app, is Home: the same long stare leaves the app. And
 * below that, Aim: one stare at a dot corrects a gaze point that has drifted
 * off, the same correction the keyboard has, within reach on every screen.
 *
 * They sit on the left edge under the action marker, the same place on every
 * screen, away from the top where the eyes are hardest to follow, and well
 * apart from each other: a gaze that is a little off must not turn Select
 * into Home. Aim keeps its place whether or not Home is there.
 */
export function SelectionButton() {
  const active = useSelection((s) => s.active);
  const startMs = useSettings((s) => s.view.selectStartMs);
  // It belongs to whichever screen is showing, like the action row.
  const scope = useFocusStore((s) => s.scope);
  const lastHold = useRef(0);
  const inApp = useShell((s) => s.activeModuleId !== null);
  const lastHomeHold = useRef(0);
  const goHome = () => void inputEngine.dispatch({ type: "HOME" }, "system");
  const [aiming, setAiming] = useState(false);
  const lastAimHold = useRef(0);
  const onAimHold = () => {
    const now = performance.now();
    const fresh = now - lastAimHold.current > NEW_STARE_MS;
    lastAimHold.current = now;
    if (fresh) setAiming(true);
  };
  const onHomeHold = () => {
    const now = performance.now();
    const fresh = now - lastHomeHold.current > NEW_STARE_MS;
    lastHomeHold.current = now;
    if (fresh) goHome();
  };

  // A stare keeps reporting for as long as it lasts; act on its first report.
  const onHold = () => {
    const now = performance.now();
    const fresh = now - lastHold.current > NEW_STARE_MS;
    lastHold.current = now;
    if (fresh && !useSelection.getState().active) startSelection();
  };

  // An overlay (calibration) owns the whole screen: nothing of the shell's
  // may be focused, looked at or selected underneath it.
  if (scope.startsWith("overlay:")) return null;

  return (
    <div className="select-start-dock" data-active={active || undefined}>
      <FocusScope name={scope}>
        <DwellControl
          id="shell.select"
          label={active ? "Cancel selection" : "Start selection"}
          icon={<Crosshair />}
          onHold={onHold}
          onStep={() =>
            useSelection.getState().active
              ? cancelSelection()
              : startSelection()
          }
          dwellMs={startMs}
          toleranceMs={0}
          className="select-start"
        >
          {active ? "Looking" : "Select"}
        </DwellControl>
        {/* Home's place stays empty on the home screen, so Aim never moves. */}
        {!inApp && <div className="select-start-gap" />}
        {inApp && (
          <DwellControl
            id="shell.home"
            label="Home"
            icon={<Home />}
            onHold={onHomeHold}
            onStep={goHome}
            dwellMs={startMs}
            toleranceMs={0}
            className="select-start"
          >
            Home
          </DwellControl>
        )}
        <DwellControl
          id="shell.aim"
          label="Aim: look at a dot to correct the gaze point"
          icon={<Target />}
          onHold={onAimHold}
          onStep={() => setAiming(true)}
          dwellMs={startMs}
          toleranceMs={0}
          className="select-start"
        >
          Aim
        </DwellControl>
      </FocusScope>
      {aiming && <AimScreen onDone={() => setAiming(false)} />}
    </div>
  );
}
