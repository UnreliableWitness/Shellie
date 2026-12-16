/** Which measure the booked time is closest to; custom when it is more than 5 minutes from all of them (telemetry). */
export function closestMeasure(
  booked: number,
  m: { measured: number; realistic: number; wallClock: number },
): 'measured' | 'realistic' | 'wallClock' | 'custom' {
  const entries = Object.entries(m) as [keyof typeof m, number][];
  let best: [keyof typeof m, number] | null = null;
  for (const [k, v] of entries) {
    const d = Math.abs(booked - v);
    if (d <= 300 && (!best || d < best[1])) best = [k, d];
  }
  return best ? best[0] : 'custom';
}
