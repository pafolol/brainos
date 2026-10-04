import type { AgentAvailability } from "../../core/agent/types";
import { Focusable } from "../../core/focus/Focusable";
import { useSettings } from "../../stores/settingsStore";

interface ModelPickerProps {
  /** Prefix for the focus-target ids, unique per module (e.g. `code.model`). */
  idPrefix: string;
  availability: AgentAvailability | null;
  onClose: () => void;
}

/**
 * The list of models the assistant can use. The choice is shared by every
 * module. Meant to be shown inside a `Sheet`, which supplies the title and
 * closes on Back.
 */
export function ModelPicker({ idPrefix, availability, onClose }: ModelPickerProps) {
  const model = useSettings((s) => s.agent.model);
  const choose = (id: string) => {
    useSettings.getState().patch("agent", { model: id });
    onClose();
  };

  return (
    <div className="scroll-y flex min-h-0 flex-1 flex-col gap-1.5 p-1">
      <Focusable id={`${idPrefix}.default`} priority={2} active={model === ""} onSelect={() => choose("")} className="fx-ring row">
        <span className="min-w-0">
          <span className="block truncate text-[1rem] font-semibold">The assistant's own default</span>
          <span className="block truncate text-[0.85rem] text-muted">{availability?.defaultModel ?? "not set"}</span>
        </span>
      </Focusable>
      {availability?.models.map((item, index) => (
        <Focusable
          key={item.id}
          id={`${idPrefix}.${index}`}
          active={item.id === model}
          onSelect={() => choose(item.id)}
          className="fx-ring row"
        >
          <span className="min-w-0">
            <span className="block truncate text-[1rem] font-semibold">{item.label}</span>
            <span className="block truncate text-[0.85rem] text-muted">{item.provider}</span>
          </span>
        </Focusable>
      ))}
    </div>
  );
}
