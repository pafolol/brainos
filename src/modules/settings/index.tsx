import { lazyModule } from "../../core/modules/lazyModule";
import gearIcon from "../../assets/logos/gear.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";

export const settingsModule = defineModule({
  id: "settings",
  name: "Settings",
  description: "Appearance, input methods, BCI and eye tracking",
  category: "system",
  order: 70,
  accent: "#8e8e93",
  icon: <LogoIcon svg={gearIcon} original />,
  component: lazyModule(() => import("./SettingsApp")),
  artwork: <LogoArt svg={gearIcon} original />,
});
