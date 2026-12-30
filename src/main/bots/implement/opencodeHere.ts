import { whyNoOpencode, type AgentProbe } from '../../../shared/agents';

/** While OpenCode cannot build here the person may be installing it. */
const AGAIN_MS = 60_000;
const LATER_MS = 60 * 60_000;

/**
 * What OpenCode's database says, null when it cannot say it. Another program may be writing in it: it is asked some
 * times, with the app going on in between.
 */
export async function askOpencode<T>(
  ask: () => T | null | Promise<T | null>,
): Promise<T | null> {
  for (let left = 4; ; left--) {
    try {
      return await ask();
    } catch {
      if (left === 0) return null;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

/**
 * The OpenCode of this computer for who must answer at once: what was last found, null before the first answer. Asking
 * looks again in the background when that is some time ago.
 */
export function opencodeHere(d: {
  probe: () => Promise<AgentProbe>;
  changed: () => void;
  now: () => number;
}): () => AgentProbe | null {
  let found: AgentProbe | null = null;
  let lookedAt = -Infinity;
  let looking = false;
  return () => {
    const every = whyNoOpencode(found) === null ? LATER_MS : AGAIN_MS;
    if (!looking && d.now() - lookedAt >= every) {
      looking = true;
      void d
        .probe()
        .then((next) => {
          const was = whyNoOpencode(found);
          found = next;
          if (whyNoOpencode(next) !== was) d.changed();
        })
        .catch(() => undefined)
        .finally(() => {
          lookedAt = d.now();
          looking = false;
        });
    }
    return found;
  };
}
