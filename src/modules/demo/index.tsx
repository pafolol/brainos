import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/play.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const demoModule = defineModule({
  id: "demo",
  name: "Demo",
  description: "Trigger every BrainOS behaviour by hand, no hardware needed",
  category: "system",
  order: 80,
  accent: "#ff9f6b",
  icon: <LogoIcon svg={logoSvg} />,
  component: lazyModule(() => import("./DemoApp")),
  permissions: ["signals:write"],
  artwork: <LogoArt svg={logoSvg} />,
});
