import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "../../assets/logos/keyboard.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const keyboardModule = defineModule({
  id: "keyboard",
  name: "Keyboard",
  description: "Write by looking at the keys",
  category: "create",
  order: 25,
  accent: "#8e8e93",
  icon: <LogoIcon svg={logoSvg} original />,
  component: lazyModule(() => import("./KeyboardApp")),
  commands: ["TEXT"],
  artwork: <LogoArt svg={logoSvg} original />,
});
