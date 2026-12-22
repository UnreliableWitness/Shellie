import type { CpuProfile } from './stallWatchdog';

const MAX_FRAMES = 14;

/** `name (file.js:line:column)`: only the file's name, never its folder; 1-based, as in an error's stack. */
function frame(c: CpuProfile['nodes'][number]['callFrame']): string {
  const name = c.functionName || '(anonymous)';
  const file = c.url?.split(/[\\/]/).pop();
  return file
    ? `${name} (${file}:${(c.lineNumber ?? 0) + 1}:${(c.columnNumber ?? 0) + 1})`
    : name;
}

/**
 * The call stack a profile spent most time in, innermost first, as `a < b < c`. `(program)` alone is native code that
 * no JavaScript called (Electron or Windows itself), `(idle)` a thread that waited for events.
 */
export function heaviestStack(p: CpuProfile): { stack: string; ms: number } {
  const time = new Map<number, number>();
  p.samples.forEach((id, i) =>
    time.set(id, (time.get(id) ?? 0) + (p.timeDeltas[i] ?? 0)),
  );
  let top: number | undefined;
  for (const [id, us] of time)
    if (top === undefined || us > (time.get(top) ?? 0)) top = id;
  if (top === undefined) return { stack: '', ms: 0 };
  const nodes = new Map(p.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of p.nodes)
    for (const c of n.children ?? []) parent.set(c, n.id);
  const frames: string[] = [];
  for (
    let id: number | undefined = top;
    id !== undefined && frames.length < MAX_FRAMES;
    id = parent.get(id)
  ) {
    const n = nodes.get(id);
    if (n && n.callFrame.functionName !== '(root)')
      frames.push(frame(n.callFrame));
  }
  return {
    stack: frames.join(' < '),
    ms: Math.round((time.get(top) ?? 0) / 1000),
  };
}
