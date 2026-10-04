import { Crosshair } from "lucide-react";
import { useRef } from "react";
import { FocusScope } from "../../core/focus/Focusable";
import { useFocusStore } from "../../core/focus/focusStore";
import {
  cancelSelection,
  startSelection,
  useSelection,
} from "../../stores/selectionStore";
import { useSettings } from "../../stores/settingsStore";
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
 */
export function SelectionButton() {
  const active = useSelection((s) => s.active);
  const startMs = useSettings((s) => s.view.selectStartMs);
  // It belongs to whichever screen is showing, like the action row.
  const scope = useFocusStore((s) => s.scope);
  const lastHold = useRef(0);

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
          {active ? "Look at something" : "Start selection"}
        </DwellControl>
      </FocusScope>
    </div>
  );
}
