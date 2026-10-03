import { lazyModule } from "../../core/modules/lazyModule";
import vscodeLogo from "../../assets/logos/vscode.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const codeModule = defineModule({
  id: "code",
  name: "Code",
  description: "Give a coding agent a task and steer what it does",
  category: "create",
  order: 10,
  accent: "#7c8cff",
  icon: <LogoIcon svg={vscodeLogo} />,
  component: lazyModule(() => import("./CodeApp")),
  permissions: ["fs:read", "process:run"],
  artwork: <LogoArt svg={vscodeLogo} />,
});
