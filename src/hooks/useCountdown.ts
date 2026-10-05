import { useEffect, useRef, useState } from "react";

/**
 * Counts whole seconds down while `running` and calls `onDone` at zero, once.
 * Returns the seconds left, for showing on whatever happens by itself when
 * they run out. Stopping (or unmounting) before then cancels it.
 */
export function useCountdown(running: boolean, seconds: number, onDone: () => void): number {
  const [left, setLeft] = useState(seconds);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (!running) return;
    setLeft(seconds);
    const started = performance.now();
    const timer = setInterval(() => {
      const remaining = seconds - Math.floor((performance.now() - started) / 1000);
      if (remaining > 0) {
        setLeft(remaining);
        return;
      }
      clearInterval(timer);
      done.current();
    }, 200);
    return () => clearInterval(timer);
  }, [running, seconds]);

  return left;
}
