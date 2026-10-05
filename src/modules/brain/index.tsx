import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/brain.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule, moduleRegistry } from "../../core/modules/registry";
import { useTelemetry } from "../../stores/telemetryStore";

export const brainModule = defineModule({
  id: "brain",
  name: "Brain",
  description: "Watch signals become intent, and intent become commands",
  category: "system",
  order: 60,
  accent: "#ff375f",
  status: "Simulated signals",
  icon: <LogoIcon svg={logoSvg} original />,
  component: lazyModule(() => import("./BrainApp")),
  permissions: ["signals:read"],
  artwork: <LogoArt svg={logoSvg} original />,
});

// The tile reports whether a real controller is attached.
useTelemetry.subscribe((state, previous) => {
  if (state.socket.clients === previous.socket.clients) return;
  moduleRegistry.setStatus("brain", {
    status: state.socket.clients > 0 ? "Controller linked" : "Simulated signals",
  });
});
