import { HeadIndicator } from "./HeadIndicator";
import { AnimatePresence, motion } from "framer-motion";
import { BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, Brain, Eye, VolumeX, Wifi, WifiOff } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { describeGaze } from "../../core/gaze/status";
import { moduleRegistry } from "../../core/modules/registry";
import type { BatteryInfo } from "../../core/system";
import { useNow, useSystemStatus } from "../../hooks/useSystemStatus";
import { useSettings } from "../../stores/settingsStore";
import { useShell } from "../../stores/shellStore";
import { useTelemetry } from "../../stores/telemetryStore";
import { Logo } from "./Logo";
import { SelectionButton } from "./SelectionButton";

/** A signal counts as live if it was seen this recently. */
const LIVE_WINDOW_MS = 2000;

function StatusItem({
  icon,
  label,
  on,
  color,
}: {
  icon: ReactNode;
  label: string;
  on: boolean;
  color?: string;
}) {
  return (
    <span className="flex items-center gap-2 text-[0.9rem]" style={{ "--dot": color } as CSSProperties}>
      <span className={`transition-colors duration-300 [&>svg]:size-[1.15rem] ${on ? "text-text" : "text-faint"}`}>
        {icon}
      </span>
      <span className={`transition-colors duration-300 ${on ? "text-text" : "text-muted"}`}>{label}</span>
      <span className="status-dot" data-on={on} />
    </span>
  );
}

function BatteryIcon({ battery }: { battery: BatteryInfo }) {
  if (battery.charging) return <BatteryCharging />;
  if (battery.level > 0.7) return <BatteryFull />;
  if (battery.level > 0.3) return <BatteryMedium />;
  return <BatteryLow />;
}

/** Global status strip. Present on every screen, never the centre of attention. */
export function SystemBar() {
  const now = useNow();
  const { info, battery, online } = useSystemStatus();
  const activeModuleId = useShell((s) => s.activeModuleId);
  const debug = useShell((s) => s.debug);
  const socket = useTelemetry((s) => s.socket);
  const gazeSeenAt = useTelemetry((s) => s.gazeSeenAt);
  const ssvepSeenAt = useTelemetry((s) => s.sourceActivity.ssvep ?? 0);
  const stimulusOn = useSettings((s) => s.stimulus.enabled);
  const muted = useSettings((s) => s.sound.muted);
  const bciEnabled = useSettings((s) => s.bci.enabled);
  const gazeEnabled = useSettings((s) => s.eyeTracking.enabled);
  const gazeFromWebcam = useSettings((s) => s.eyeTracking.source === "webcam");
  const nativeGaze = useTelemetry((s) => s.gaze);

  const activeModule = activeModuleId ? moduleRegistry.get(activeModuleId) : undefined;
  const clock = performance.now();
  const gazeLive = gazeEnabled && gazeSeenAt > 0 && clock - gazeSeenAt < LIVE_WINDOW_MS;
  const bciLinked = socket.clients > 0;
  const bciSimulating = stimulusOn || (ssvepSeenAt > 0 && clock - ssvepSeenAt < LIVE_WINDOW_MS * 2);

  const bciLabel = !bciEnabled ? "BCI off" : bciLinked ? "BCI linked" : bciSimulating ? "BCI simulated" : "BCI standby";
  // The webcam tracker says why there is no gaze (no face, not calibrated…).
  const gazeLabel = !gazeEnabled
    ? "Gaze off"
    : gazeFromWebcam
      ? describeGaze(nativeGaze).label
      : gazeLive
        ? "Gaze tracking"
        : "Gaze standby";
  const webcamRunning = ["tracking", "no-face", "uncalibrated"].includes(nativeGaze.state);
  const user = info?.displayName || info?.username || "Guest";

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-40 flex h-[3.5rem] items-center justify-between px-[2rem]">
      <div className="flex items-center gap-3">
        <Logo className="size-[1.7rem] text-text" />
        <span className="font-display text-[1rem] font-semibold">BrainOS</span>
        <AnimatePresence mode="wait">
          {activeModule && (
            <motion.span
              key={activeModule.id}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -8 }}
              transition={{ duration: 0.25 }}
              className="flex items-center gap-3 text-[0.95rem] text-muted"
            >
              <span className="text-faint">/</span>
              {activeModule.name}
            </motion.span>
          )}
        </AnimatePresence>
        {debug && (
          <span className="rounded-full border border-[var(--sig-websocket)] px-3 py-[0.15rem] text-[0.85rem] font-semibold text-[var(--sig-websocket)]">
            Debug mode on · keyboard and mouse · F8
          </span>
        )}
        {/* Placed by its own styles on the left edge, the same on every screen. */}
        <SelectionButton />
      </div>

      <div className="flex items-center gap-[1.6rem]">
        <StatusItem
          icon={<Brain />}
          label={bciLabel}
          on={bciEnabled && (bciLinked || bciSimulating)}
          color={bciLinked ? "var(--sig-controller)" : "var(--sig-ssvep)"}
        />
        <StatusItem icon={<Eye />} label={gazeLabel} on={gazeLive} color="var(--sig-gaze)" />
        {/* Only the webcam tracker depends on where the head is. */}
        {gazeEnabled && gazeFromWebcam && webcamRunning && <HeadIndicator />}
        <span className="h-4 w-px bg-line-strong" />
        <span className="flex items-center gap-4 text-muted [&_svg]:size-[1.2rem]">
          {muted && <VolumeX />}
          {online ? <Wifi /> : <WifiOff className="text-faint" />}
          {battery && (
            <span className="flex items-center gap-1.5 text-[0.9rem]">
              <BatteryIcon battery={battery} />
              {Math.round(battery.level * 100)}%
            </span>
          )}
        </span>
        <span className="flex items-center gap-2.5 text-[0.9rem] text-muted">
          <span className="grid size-[1.7rem] place-items-center rounded-full bg-panel-strong text-[0.8rem] font-semibold text-text">
            {user.slice(0, 1).toUpperCase()}
          </span>
          <span className="max-w-[10rem] truncate">{user}</span>
        </span>
        <time className="w-[4.2rem] text-right text-[0.98rem] font-semibold tabular-nums">
          {now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}
        </time>
      </div>
    </header>
  );
}
