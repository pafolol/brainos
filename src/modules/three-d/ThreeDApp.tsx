import { Box, Play } from "lucide-react";
import blenderLogo from "../../assets/logos/blender.svg?raw";
import { FocusButton, SectionTitle } from "../../components/ui/controls";
import { Focusable } from "../../core/focus/Focusable";
import { system } from "../../core/system";
import { notify } from "../../stores/notificationStore";

/** Sample scenes; a real build would read Blender's recent-files list. */
const SCENES = [
  { id: "headset", name: "headset-mount.blend", detail: "Edited yesterday" },
  { id: "electrodes", name: "electrode-cap.blend", detail: "Edited 3 days ago" },
  { id: "logo", name: "brainos-logo.blend", detail: "Edited last week" },
];

async function openBlender(): Promise<void> {
  const launched = await system.launchApp("blender");
  if (launched) notify("Opening Blender", undefined, "success");
  else notify("Blender did not open", "Install Blender, or use the desktop build of BrainOS", "warning");
}

export default function ThreeDApp() {
  return (
    <div className="mx-auto flex h-full w-[76rem] max-w-full flex-col justify-center gap-[2.4rem]">
      <div className="flex items-center gap-[2.4rem]">
        <div
          className="size-[9rem] flex-none text-[var(--accent)] [&_svg]:size-full [&_svg]:fill-current"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: blenderLogo }}
        />
        <div>
          <div className="font-display text-[2.6rem] font-light leading-tight">3D</div>
          <div className="mt-2 text-[1.2rem] text-muted">Blender opens in its own window, on top of BrainOS.</div>
          <div className="mt-5">
            <FocusButton
              id="three-d.open"
              label="Open Blender"
              icon={<Play />}
              size="lg"
              priority={1}
              onSelect={() => void openBlender()}
            />
          </div>
        </div>
      </div>

      <section>
        <SectionTitle aside="sample data">Recent scenes</SectionTitle>
        <div className="grid grid-cols-3 gap-[1.2rem]">
          {SCENES.map((scene) => (
            <Focusable
              key={scene.id}
              id={`three-d.scene.${scene.id}`}
              onSelect={() => void openBlender()}
              className="fx-ring panel flex items-center gap-4 px-5 py-5"
            >
              <span className="grid size-[3rem] flex-none place-items-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]">
                <Box className="size-[1.5rem]" />
              </span>
              <span className="min-w-0">
                <span className="block truncate font-mono text-[1.02rem] text-text">{scene.name}</span>
                <span className="block text-[0.92rem] text-muted">{scene.detail}</span>
              </span>
            </Focusable>
          ))}
        </div>
      </section>
    </div>
  );
}
