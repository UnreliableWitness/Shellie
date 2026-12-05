/**
 * What a line of a bot run's output says the agent is doing, for the person who watches: plain words, and the brain
 * page or file it opened. The run's folder holds `item.md`, `items.md`, `brain/` and `repos/` (see `prepareRun`).
 */
export type BotStep = { step: string; read: string | null };

/** The path inside the run's folder; null for anything outside it. */
function inWork(p: unknown): string | null {
  if (typeof p !== 'string' || p === '') return null;
  const s = p.replaceAll('\\', '/');
  const at = s.lastIndexOf('/work/');
  if (at >= 0) return s.slice(at + '/work/'.length);
  return s.startsWith('/') || /^\w:\//.test(s) ? null : s.replace(/^\.\//, '');
}

const where = (rel: string | null): 'brain' | 'code' | 'items' | null =>
  rel === null
    ? null
    : rel.startsWith('brain')
      ? 'brain'
      : rel.startsWith('repos')
        ? 'code'
        : rel.startsWith('items.md')
          ? 'items'
          : null;

export function stepOf(line: string): BotStep | null {
  let e: {
    type?: unknown;
    part?: {
      tool?: unknown;
      state?: { input?: Record<string, unknown> };
    };
  };
  try {
    e = JSON.parse(line) as typeof e;
  } catch {
    return null;
  }
  if (e.type !== 'tool_use' || typeof e.part?.tool !== 'string') return null;
  const input = e.part.state?.input ?? {};
  const rel = inWork(input.filePath ?? input.path);
  switch (e.part.tool) {
    case 'read': {
      if (rel === null) return null;
      if (rel === 'item.md')
        return { step: 'Reading the work item', read: null };
      if (rel === 'items.md')
        return { step: 'Looking for similar items', read: null };
      if (rel.startsWith('brain/'))
        return {
          step: `Reading the brain: ${rel.slice('brain/'.length)}`,
          read: rel,
        };
      if (rel.startsWith('repos/'))
        return { step: `Reading ${rel.slice('repos/'.length)}`, read: rel };
      return null;
    }
    case 'grep':
    case 'glob':
    case 'list': {
      const w = where(rel);
      return {
        step:
          w === 'brain'
            ? 'Searching the brain'
            : w === 'items'
              ? 'Looking for similar items'
              : 'Searching the code',
        read: null,
      };
    }
    case 'write':
    case 'edit':
      return { step: 'Writing what it found', read: null };
    default:
      return null;
  }
}
