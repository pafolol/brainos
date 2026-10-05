import { lazyModule } from "../../core/modules/lazyModule";
import blenderLogo from "../../assets/logos/blender.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const threeDModule = defineModule({
  id: "three-d",
  name: "3D",
  description: "Work in Blender by pointing at objects and asking an agent",
  category: "create",
  order: 20,
  accent: "#40c8e0",
  icon: <LogoIcon svg={blenderLogo} original />,
  component: lazyModule(() => import("./ThreeDApp")),
  permissions: ["process:run", "scene:read", "agent"],
  artwork: <LogoArt svg={blenderLogo} original />,
});
