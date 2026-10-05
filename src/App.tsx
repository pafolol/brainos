import { MotionConfig } from "framer-motion";
import { Backdrop } from "./components/shell/Backdrop";
import { ContextActionBar } from "./components/shell/ContextActionBar";
import { SelectionButton } from "./components/shell/SelectionButton";
import { DemoConsole } from "./components/shell/DemoConsole";
import { DevOverlay } from "./components/shell/DevOverlay";
import { GazeCalibration } from "./components/shell/GazeCalibration";
import { GazeRecentre } from "./components/shell/GazeRecentre";
import { SsvepCalibration } from "./components/shell/SsvepCalibration";
import { GazeIndicator } from "./components/shell/GazeIndicator";
import { ModuleHost } from "./components/shell/ModuleHost";
import { Notifications } from "./components/shell/Notifications";
import { SystemBar } from "./components/shell/SystemBar";
import { HomeScreen } from "./modules/home/HomeScreen";
import { useSettings } from "./stores/settingsStore";

/** The shell: a home screen, whichever module is open, and global chrome. */
export default function App() {
  const reduced = useSettings((s) => s.animations === "reduced");

  return (
    <MotionConfig reducedMotion={reduced ? "always" : "user"}>
      <div className="relative h-full w-full overflow-hidden bg-ink">
        <Backdrop />
        <HomeScreen />
        <ModuleHost />
        <ContextActionBar />
        <SelectionButton />
        <SystemBar />
        <Notifications />
        <DemoConsole />
        <DevOverlay />
        <GazeCalibration />
        <GazeRecentre />
        <SsvepCalibration />
        <GazeIndicator />
      </div>
    </MotionConfig>
  );
}
