import type { DreamLimit, DreamUsage } from '../../shared/dreams';
import { BotCallFailed } from './opencodeBot';

/** What a run may still use of the day's limit, in the limit's own unit. */
export type Room = { kind: 'tokens' | 'eur'; left: number };

/** What a run that starts now may still use; null when there is no limit to hold it to. */
export function roomLeft(limit: DreamLimit, usage: DreamUsage): Room | null {
  if (limit.kind === 'none') return null;
  if (limit.kind === 'tokens')
    return { kind: 'tokens', left: Math.max(0, limit.perDay - usage.tokens) };
  // Euros nobody can count leave no room, as they leave none for a run to start.
  return {
    kind: 'eur',
    left: usage.eur === null ? 0 : Math.max(0, limit.perDay - usage.eur),
  };
}

const leftWords = (r: Room): string =>
  r.kind === 'tokens'
    ? `${Math.round(r.left).toLocaleString('en-US').replaceAll(',', ' ')} tokens were left`
    : `€${r.left.toFixed(2)} was left`;

/** How often a run's use is looked at while it goes. */
const EVERY_MS = 10_000;

/**
 * Runs one agent call held to what is left of the day's limit: the limit decides whether a run may start, and this
 * stops one that passes it while it goes (a run on a big project used more than twice the day's limit before it
 * ended). A try is held to it like any run. `run` MUST end when its signal aborts.
 */
export async function withCeiling<T>(o: {
  room: Room | null;
  /** The person's stop, a quit, sleep. */
  signal: AbortSignal;
  /** What the run used so far. */
  used: () => { tokens: number; eur: number | null };
  everyMs?: number;
  run: (signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const room = o.room;
  if (room === null) return o.run(o.signal);
  if (room.left <= 0) throw new BotCallFailed('Today’s limit is used up');
  const over = new AbortController();
  const timer = setInterval(() => {
    let u: { tokens: number; eur: number | null };
    try {
      u = o.used();
    } catch {
      return;
    }
    // A use without a price cannot be judged in euros while it goes; it is when the run ends.
    const spent = room.kind === 'tokens' ? u.tokens : u.eur;
    if (spent !== null && spent >= room.left) over.abort();
  }, o.everyMs ?? EVERY_MS);
  try {
    return await o.run(AbortSignal.any([o.signal, over.signal]));
  } catch (e) {
    if (over.signal.aborted && !o.signal.aborted)
      throw new BotCallFailed(
        `Stopped at today’s limit: ${leftWords(room)} for this run`,
      );
    throw e;
  } finally {
    clearInterval(timer);
  }
}
