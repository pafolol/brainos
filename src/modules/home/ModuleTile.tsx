import type { CSSProperties } from "react";
import { Focusable } from "../../core/focus/Focusable";
import { useModuleStatus } from "../../core/modules/registry";
import type { BrainModule } from "../../core/modules/types";
import { openModule } from "../../core/shell/shell";

/** One application on the home screen. Rendered from the registry entry alone. */
export function ModuleTile({
  module,
  priority,
  moving,
  onSelect,
}: {
  module: BrainModule;
  priority?: number;
  /** This tile has been picked up and is waiting for its new place. */
  moving?: boolean;
  /** What selecting the tile does; opening the app unless told otherwise. */
  onSelect?: () => void;
}) {
  const live = useModuleStatus(module.id);
  const notifications = live?.notifications ?? 0;

  return (
    <Focusable
      id={module.id}
      priority={priority}
      actions={["open"]}
      onSelect={onSelect ?? (() => openModule(module.id))}
      className={moving ? "tile opacity-45" : "tile"}
      style={{ "--accent": module.accent ?? "var(--focus)" } as CSSProperties}
    >
      <div className="tile-glow" />
      <div className="tile-body">
        <div className="tile-art">{module.artwork}</div>
        <div className="tile-sheen" />

        {notifications > 0 && (
          <span className="absolute right-[1.5rem] top-[1.5rem] grid h-[1.9rem] min-w-[1.9rem] place-items-center rounded-full bg-[var(--sig-websocket)] px-2 text-[0.9rem] font-semibold text-white">
            {notifications}
          </span>
        )}

        <div className="absolute inset-x-[1.7rem] bottom-[1.5rem]">
          <div className="font-display text-[1.5rem] font-semibold leading-tight">{module.name}</div>
        </div>
      </div>
    </Focusable>
  );
}
