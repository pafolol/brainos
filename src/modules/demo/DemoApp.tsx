import { FocusButton, SectionTitle } from "../../components/ui/controls";
import { useDemoControls } from "../../hooks/useDemoControls";
import { useShell } from "../../stores/shellStore";
import { useTelemetry } from "../../stores/telemetryStore";

/**
 * The hackathon remote: every trigger as a large focus target, so the demo
 * controller is itself operable by keyboard, gaze or SSVEP. The same controls
 * are available over any screen from the floating console (F2).
 */
export default function DemoApp() {
  const groups = useDemoControls();
  const consoleOpen = useShell((s) => s.demoConsoleOpen);
  const socket = useTelemetry((s) => s.socket);

  return (
    <div className="scroll-y h-full pr-2">
      <div className="mb-5 flex items-center justify-between gap-6">
        <p className="max-w-[58rem] text-[1.1rem] leading-relaxed text-muted">
          Each control sends a command or a simulated signal through the same engines the real hardware will use.
          External programs can do the same at{" "}
          <span className="font-mono text-text">{socket.endpoint ?? "ws://127.0.0.1:8765"}</span>.
        </p>
        <FocusButton
          id="demo.console"
          label="Keep controls on screen"
          active={consoleOpen}
          onSelect={() => useShell.setState({ demoConsoleOpen: !consoleOpen })}
        />
      </div>

      <div className="grid grid-cols-2 gap-[1.2rem]">
        {groups.map((group, groupIndex) => (
          <section key={group.id} className={`panel p-5 ${group.id === "apps" ? "row-span-2" : ""}`}>
            <SectionTitle aside={group.note}>{group.title}</SectionTitle>
            <div className="flex flex-wrap gap-2.5">
              {group.controls.map((control, index) => (
                <FocusButton
                  key={control.id}
                  id={`demo.${group.id}.${control.id}`}
                  label={control.label}
                  active={control.active}
                  priority={groupIndex === 0 && index === 0 ? 1 : 0}
                  onSelect={control.run}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
