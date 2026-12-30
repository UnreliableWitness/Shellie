import { usedOf, type DayLimit, type Used } from '../../shared/dayLimit';
import { spacedNumber } from '../../shared/text';
import type { DreamLimit, DreamUsage } from '../../shared/dreams';
import { BotLimitReached } from './opencodeBot';

/** What a run may still use of the day's limit, in the limit's own unit. */
export type Room = {
  kind: 'tokens' | 'eur';
  left: number;
  /** Nothing of the limit was used yet today: a run that passes it needs more than a whole day's. */
  whole?: true;
};

const roomOf = (kind: Room['kind'], perDay: number, used: number): Room => ({
  kind,
  left: Math.max(0, perDay - used),
  ...(used === 0 ? { whole: true } : {}),
});
/** What is left today of a daily limit. */
export const dayRoom = (limit: DayLimit, used: Used): Room =>
  roomOf(limit.kind, limit.perDay, usedOf(limit, used));

/** What a run that starts now may still use; null when there is no limit to hold it to. */
export function roomLeft(limit: DreamLimit, usage: DreamUsage): Room | null {
  if (limit.kind === 'none') return null;
  return dayRoom({ kind: limit.kind, perDay: limit.perDay }, usage);
}

const leftWords = (r: Room): string =>
  r.kind === 'tokens'
    ? `${spacedNumber(Math.round(r.left))} tokens were left`
    : `€${r.left.toFixed(2)} was left`;

/** Why a run did not start: this computer's limit for all projects is reached. */
export const COMPUTER_USED_UP =
  'This computer’s daily limit for all projects is used up';
/** Why a run did not start: the bot's own limit on this computer is reached. */
export const BOT_USED_UP = 'This bot’s daily limit is used up';

type InUse = { tokens: number; eur: number | null };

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
  /** What is left of the bot's own limit on this computer; it comes on top of the other two. */
  bot?: Room | null;
  /** The person's stop, a quit, sleep. */
  signal: AbortSignal;
  /** What the run used so far. */
  used: () => InUse | Promise<InUse>;
  everyMs?: number;
  run: (signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  type Held = { room: Room; usedUp: string; stoppedAt: string };
  const rooms: Held[] = [
    {
      room: o.computer ?? null,
      usedUp: COMPUTER_USED_UP,
      stoppedAt: 'this computer’s daily limit for all projects',
    },
    {
      room: o.room,
      usedUp: 'Today’s limit is used up',
      stoppedAt: 'today’s limit',
    },
    {
      room: o.bot ?? null,
      usedUp: BOT_USED_UP,
      stoppedAt: 'this bot’s daily limit',
    },
  ].filter((h): h is Held => h.room !== null);
  if (rooms.length === 0) return o.run(o.signal);
  const none = rooms.find((h) => h.room.left <= 0);
  if (none) throw new BotLimitReached(none.usedUp, 'nothing');
  const over = new AbortController();
  /** The limit that stopped the run. */
  let hit: Held | null = null;
  /** How much of the room is used; 1 and more is all of it. */
  const share = (r: Room, u: { tokens: number; eur: number | null }) =>
    // A use without a price cannot be judged in euros while it goes; it is when the run ends.
    ((r.kind === 'tokens' ? u.tokens : u.eur) ?? 0) / r.left;
  let looking = false;
  let ended = false;
  const look = async () => {
    // A look that takes longer than the time between two is not joined by another.
    if (hit || looking) return;
    looking = true;
    let u: InUse;
    try {
      u = await o.used();
    } catch {
      return;
    } finally {
      looking = false;
    }
    if (ended) return;
    // One look can find several passed. The least of them, whatever its unit, is the one passed by the most.
    let most = 1;
    for (const h of rooms) {
      const s = share(h.room, u);
      if (hit ? s > most : s >= most) {
        hit = h;
        most = s;
      }
    }
    if (hit) over.abort();
  };
  const timer = setInterval(() => void look(), o.everyMs ?? EVERY_MS);
  try {
    return await o.run(AbortSignal.any([o.signal, over.signal]));
  } catch (e) {
    // Set by the timer, which the compiler does not follow.
    const by = hit as Held | null;
    if (by && !o.signal.aborted)
      throw new BotLimitReached(
        `Stopped at ${by.stoppedAt}: ${leftWords(by.room)} for this run`,
        by.room.whole ? 'whole' : 'rest',
      );
    throw e;
  } finally {
    ended = true;
    clearInterval(timer);
  }
}
