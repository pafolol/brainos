import { useShell } from "../../stores/shellStore";
import { focusManager } from "../focus/FocusManager";
import { HOME_SCOPE, moduleScope, type Rect } from "../focus/types";
import { moduleRegistry } from "../modules/registry";
import { sound } from "../sound/SoundManager";

const CENTRE_ORIGIN: Rect = { left: 0.4, top: 0.38, width: 0.2, height: 0.24 };

function tileOrigin(moduleId: string): Rect {
  // On the home screen a module's tile is the focus target with the same id.
  const rect = focusManager.get(moduleId)?.scope === HOME_SCOPE ? focusManager.getRect(moduleId) : null;
  if (!rect) return CENTRE_ORIGIN;
  const { innerWidth: w, innerHeight: h } = window;
  return { left: rect.left / w, top: rect.top / h, width: rect.width / w, height: rect.height / h };
}

/** Opens a registered module, growing it out of its home tile. */
export function openModule(id: string): boolean {
  const module = moduleRegistry.get(id);
  if (!module || module.enabled === false) return false;
  if (useShell.getState().activeModuleId === id) return true;

  useShell.setState({ activeModuleId: id, origin: tileOrigin(id) });
  // Returning home lands on the tile that was opened.
  focusManager.remember(HOME_SCOPE, id);
  focusManager.setScope(moduleScope(id));
  sound.play("open");
  return true;
}

/** Returns to the home screen. */
export function closeModule(): boolean {
  const { activeModuleId } = useShell.getState();
  if (activeModuleId === null) return false;
  // Re-measure: the window may have been resized while the module was open.
  useShell.setState({ activeModuleId: null, origin: tileOrigin(activeModuleId) });
  focusManager.setScope(HOME_SCOPE);
  sound.play("close");
  return true;
}

// ---- back handling ---------------------------------------------------------

type BackHandler = () => boolean;
const backHandlers: BackHandler[] = [];

/**
 * Lets a screen consume BACK before the shell closes the module (e.g. to
 * leave a sub-view). Return `true` when the press was handled.
 */
export function pushBackHandler(handler: BackHandler): () => void {
  backHandlers.push(handler);
  return () => {
    const index = backHandlers.lastIndexOf(handler);
    if (index >= 0) backHandlers.splice(index, 1);
  };
}

export function runBackHandlers(): boolean {
  for (let i = backHandlers.length - 1; i >= 0; i--) {
    if (backHandlers[i]()) return true;
  }
  return false;
}
