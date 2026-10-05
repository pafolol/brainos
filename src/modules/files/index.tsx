import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "./reminders.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const filesModule = defineModule({
  id: "files",
  name: "Reminders",
  description: "Tasks, lists and dates",
  category: "explore",
  order: 40,
  accent: "#64d2ff",
  icon: <LogoIcon svg={logoSvg} />,
  component: lazyModule(() => import("./FilesApp")),
  artwork: <LogoArt svg={logoSvg} />,
});
