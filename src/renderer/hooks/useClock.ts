import { useEffect, useState } from 'react';

/** Re-renders the caller every `ms` milliseconds, so time-based views (LIVE, sliding windows) follow the clock; gives how often it did. */
export function useClock(ms: number): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return tick;
}

/** The time now, told again every so often while `ticks`. */
export function useNow(ticks: boolean, everyMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticks) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [ticks, everyMs]);
  return now;
}
