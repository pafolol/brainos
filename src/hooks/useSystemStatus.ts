import { useEffect, useState } from "react";
import { system, type BatteryInfo, type SystemInfo } from "../core/system";

const BATTERY_POLL_MS = 60_000;

/** Host machine facts for the system bar, refreshed in the background. */
export function useSystemStatus() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [battery, setBattery] = useState<BatteryInfo | null>(null);
  const [online, setOnline] = useState(() => system.isOnline());

  useEffect(() => {
    let alive = true;
    void system.getSystemInfo().then((value) => alive && setInfo(value));

    const readBattery = () => void system.getBattery().then((value) => alive && setBattery(value));
    readBattery();
    const timer = setInterval(readBattery, BATTERY_POLL_MS);

    const updateOnline = () => setOnline(system.isOnline());
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  return { info, battery, online };
}

/** Re-renders on an interval and returns the current time. */
export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
