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

/** Why a run did not start: this computer's limit for all projects is reached. */
export const COMPUTER_USED_UP =
  'This computer’s daily limit for all projects is used up';

/** How often a run's use is looked at while it goes. */
const EVERY_MS = 10_000;

/**
 * Runs one agent call held to what is left of the day's limit: the limit decides whether a run may start, and this
 * stops one that passes it while it goes (a run on a big project used more than twice the day's limit before it
 * ended). A try is held to it like any run. `run` MUST end when its signal aborts.
 */
export async function withCeiling<T>(o: {
  room: Room | null;
  /** What is left of this computer's limit for all projects (tokens); the run stops at whichever comes first. */
  computer?: Room | null;
  /** The person's stop, a quit, sleep. */
  signal: AbortSignal;
  /** What the run used so far. */
  used: () => { tokens: number; eur: number | null };
  everyMs?: number;
  run: (signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const room = o.room;
  const computer = o.computer ?? null;
  if (room === null && computer === null) return o.run(o.signal);
  if (computer && computer.left <= 0) throw new BotCallFailed(COMPUTER_USED_UP);
  if (room && room.left <= 0)
    throw new BotCallFailed('Today’s limit is used up');
  const over = new AbortController();
  /** The limit that stopped the run. */
  let hit = null as 'project' | 'computer' | null;
  const reached = (r: Room, u: { tokens: number; eur: number | null }) => {
    // A use without a price cannot be judged in euros while it goes; it is when the run ends.
    const spent = r.kind === 'tokens' ? u.tokens : u.eur;
    return spent !== null && spent >= r.left;
  };
  const timer = setInterval(() => {
    let u: { tokens: number; eur: number | null };
    try {
      u = o.used();
    } catch {
      return;
    }
    hit =
      computer && reached(computer, u)
        ? 'computer'
        : room && reached(room, u)
          ? 'project'
          : null;
    if (hit) over.abort();
  }, o.everyMs ?? EVERY_MS);
  try {
    return await o.run(AbortSignal.any([o.signal, over.signal]));
  } catch (e) {
    if (over.signal.aborted && !o.signal.aborted)
      throw new BotCallFailed(
        hit === 'computer' && computer
          ? `Stopped at this computer’s daily limit for all projects: ${leftWords(computer)} for this run`
          : `Stopped at today’s limit: ${room ? leftWords(room) : ''} for this run`,
      );
    throw e;
  } finally {
    clearInterval(timer);
  }
}
