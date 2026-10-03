import type { CSSProperties } from "react";
import { Focusable } from "../../core/focus/Focusable";
import { useModuleStatus } from "../../core/modules/registry";
import type { BrainModule } from "../../core/modules/types";
import { openModule } from "../../core/shell/shell";

/** One application on the home screen. Rendered from the registry entry alone. */
export function ModuleTile({ module, priority, pinned }: { module: BrainModule; priority?: number; pinned?: boolean }) {
  const live = useModuleStatus(module.id);
  const notifications = live?.notifications ?? 0;

  return (
    <Focusable
      id={module.id}
      priority={priority}
      actions={["open"]}
      onSelect={() => openModule(module.id)}
      className="tile"
      style={{ "--accent": module.accent ?? "var(--focus)" } as CSSProperties}
    >
      <div className="tile-glow" />
      <div className="tile-body">
        <div className="tile-art">{module.artwork}</div>
        <div className="tile-sheen" />

        {notifications > 0 && (
          <span className="absolute right-[1.5rem] top-[1.5rem] grid h-[1.9rem] min-w-[1.9rem] place-items-center rounded-full bg-[var(--accent)] px-2 text-[0.9rem] font-bold text-ink">
            {notifications}
          </span>
        )}

        {pinned && (
          <span className="absolute left-[1.6rem] top-[1.5rem] size-[0.6rem] rounded-full bg-[var(--accent)] shadow-[0_0_0.8rem_var(--accent)]" />
        )}

        <div className="absolute inset-x-[1.7rem] bottom-[1.5rem]">
          <div className="font-display text-[1.55rem] font-medium leading-tight">{module.name}</div>
        </div>
      </div>
    </Focusable>
  );
}
