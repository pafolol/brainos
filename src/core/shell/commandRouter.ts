import { useSettings } from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { focusManager } from "../focus/FocusManager";
import { directionOf, type CommandEvent, type SystemAction } from "../input/commands";
import { sound } from "../sound/SoundManager";
import { system } from "../system";
import { closeModule, openModule, runBackHandlers } from "./shell";

function runSystemAction(action: SystemAction): void {
  switch (action) {
    case "toggle-dev-overlay":
      useSettings.getState().set({ developerMode: !useSettings.getState().developerMode });
      break;
    case "toggle-demo-console":
      useShell.setState((s) => ({ demoConsoleOpen: !s.demoConsoleOpen }));
      break;
    case "toggle-debug":
      useShell.setState((s) => ({ debug: !s.debug }));
      break;
    case "toggle-fullscreen": {
      const fullscreen = !useShell.getState().fullscreen;
      useShell.setState({ fullscreen });
      void system.setFullscreen(fullscreen);
      break;
    }
    case "toggle-mute":
      useSettings.getState().patch("sound", { muted: !useSettings.getState().sound.muted });
      break;
    case "quit":
      void system.quit();
      break;
  }
}

/**
 * Gives BrainCommands their meaning. This is the only place that maps the
 * command vocabulary onto shell behaviour, and it never looks at where a
 * command came from except to keep pointer hover silent.
 */
export function routeCommand({ command, source }: CommandEvent): void {
  const direction = directionOf(command);
  if (direction) {
    sound.play(focusManager.move(direction) ? "navigate" : "bump");
    return;
  }

  switch (command.type) {
    case "SELECT": {
      const before = useShell.getState().activeModuleId;
      const activated = focusManager.activate();
      // Opening or closing a module has its own sound.
      if (activated && useShell.getState().activeModuleId === before) sound.play("select");
      break;
    }
    case "BACK":
      if (runBackHandlers()) sound.play("back");
      else if (!closeModule()) sound.play("bump");
      break;
    case "HOME":
      closeModule();
      break;
    case "FOCUS": {
      const before = focusManager.focusedId;
      if (focusManager.focus(command.target) && before !== command.target && source !== "mouse") {
        sound.play("navigate");
      }
      break;
    }
    case "OPEN":
      // A module id opens that module; anything else is a focus target to activate.
      if (!openModule(command.target) && focusManager.focus(command.target)) {
        if (focusManager.activate()) sound.play("select");
      }
      break;
    case "ACTIVATE":
      // In place: focus stays where it is (e.g. on the entity being acted on).
      if (focusManager.activate(command.target)) sound.play("select");
      else sound.play("bump");
      break;
    case "CLOSE":
      if (!command.target || command.target === useShell.getState().activeModuleId) closeModule();
      break;
    case "TEXT":
      focusManager.sendText(command.value);
      break;
    case "SYSTEM":
      runSystemAction(command.action);
      break;
  }
}
