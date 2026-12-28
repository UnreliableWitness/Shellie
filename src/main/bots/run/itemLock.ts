import { randomBytes } from 'node:crypto';
import {
  hasTag,
  kindTags,
  tagOps,
  TRIAGE_OPS,
  type TagOps,
} from '../../../shared/botTags';
import {
  jobKey,
  type BotItem,
  type BotTarget,
} from '../../../shared/botTracker';
import type { ItemsPart, MarksPart } from '../../trackers/Tracker';
import type { BotRun, BotStore } from '../BotStore';
import type { Held, Lock } from './lock';

/**
 * The claim on a work item: the kind's claim tag and a mark of this computer's own (`triaging` and
 * `triaging-3fa9c1`), written behind the item's revision. Azure DevOps lets one write through; the mark is read back,
 * because an answer of "done" alone does not prove the claim is this computer's (`2026-12-05-bots-first-real-run.md`).
 *
 *   done      the kind's done tag (written by the bot's post, with its result)
 *   failed    the kind's failed tag, at the second failure of the item on this computer; no computer takes it then
 *   released  only while the item is still on the revision this computer's claim made (`BotRun.claimRev`), unless
 *             the bot wrote on the item itself: then the claim always comes off
 */
const CLAIM_JITTER_MS = 20_000;
/** How long a claim that won beside another mark waits for its loser to take that mark off. */
const LOSER_WAIT_MS = 1000;
/** A claim nobody finished in this long is taken over: its computer went to sleep. */
export const STALE_CLAIM_MS = 30 * 60_000;
/** Failures of one item on this computer after which it is left alone. */
export const ITEM_FAILURES = 2;

/** The tracker calls a claim needs. */
export type Claims = {
  tracker: {
    items: Pick<ItemsPart, 'forBot'>;
    marks: Pick<MarksPart, 'updateItemTags' | 'claimSettleMs'>;
  };
};
type At = { place: string; itemId: number; repo: string | null };

const iso = (ms: number) => new Date(ms).toISOString();
const sameTags = (a: string[], b: string[]) =>
  a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * Writes `change(tags)` behind the item's revision as it is now; read again and once more when someone changed the
 * item in between. A write that threw may still have landed (a timeout), so the item is read before giving up.
 *
 * Tags that `change` leaves as they are count as written. Where that is not so, as for an item that is somebody
 * else's by now, `change` throws: nothing is written, and the caller gets what it threw.
 */
export async function writeTags(
  d: Claims,
  o: At,
  change: (tags: string[], item: BotItem) => string[],
): Promise<'ok' | 'gone'> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const item = await d.tracker.items.forBot(o.place, o.itemId, o.repo);
    if (!item) return 'gone';
    const next = change(item.tags, item);
    if (sameTags(next, item.tags)) return 'ok';
    let result: 'ok' | 'moved' | 'gone';
    try {
      result = await d.tracker.marks.updateItemTags(
        item.id,
        item.rev,
        next,
        item.repo,
      );
    } catch (e) {
      const after = await d.tracker.items
        .forBot(o.place, o.itemId, o.repo)
        .catch(() => null);
      if (after && sameTags(change(after.tags, after), after.tags)) return 'ok';
      throw e;
    }
    if (result !== 'moved') return result;
  }
  throw new Error('The work item kept changing');
}

/**
 * Takes the claim off again, and with `failed` leaves the failed tag. Never throws.
 *
 * With `ownRev` (the item's revision right after this computer's claim) the claim comes off only while the item
 * still is on that revision: after a sleep or a crash another computer may have taken the item over, and its claim
 * is not this computer's to remove. A person who changed the item meanwhile leaves the claim on too; it is taken
 * over like any stale one. Without `ownRev` (this computer wrote on the item) the claim always comes off.
 */
async function release(
  d: Claims,
  o: At,
  failed: boolean,
  ownRev: number | null,
  ops: TagOps = TRIAGE_OPS,
): Promise<void> {
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const item = await d.tracker.items.forBot(o.place, o.itemId, o.repo);
      if (!item || !hasTag(item.tags, ops.tags.claim)) return;
      if (ownRev !== null && item.rev !== ownRev) return;
      const result = await d.tracker.marks.updateItemTags(
        item.id,
        item.rev,
        failed ? ops.withFailed(item.tags) : ops.withoutClaim(item.tags),
        item.repo,
      );
      if (result !== 'moved' || ownRev !== null) return;
    }
  } catch {
    /* the claim is taken over when it is old enough */
  }
}

/**
 * Puts this computer's claim on the item, behind its revision: the item's revision right after, or null when
 * another computer (or a person) was first.
 */
async function claimTags(
  d: Claims,
  o: At,
  item: BotItem,
  ops: TagOps,
  token: string,
): Promise<number | null> {
  const claimed = await d.tracker.marks.updateItemTags(
    item.id,
    item.rev,
    ops.withClaim(item.tags, token),
    item.repo,
  );
  if (claimed !== 'ok') return null;
  // GitHub tests the revision and writes in two calls: wait until a claim that raced this one has landed too.
  const settle = d.tracker.marks.claimSettleMs;
  const wait = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  if (settle) await wait(settle);
  const readBack = () =>
    d.tracker.items.forBot(o.place, o.itemId, o.repo).catch(() => null);
  let mine = await readBack();
  // The read failed: the write was accepted, and that is all there is to go on.
  if (!mine) return item.rev + 1;
  // Lost (to a smaller mark): this computer's own mark comes off, never the winner's. Left on, it goes at takeover.
  const lose = async (tags: string[]) => {
    if (hasTag(tags, ops.claimMark(token)))
      await writeTags(d, o, (t) => ops.withoutMark(t, token)).catch(
        () => undefined,
      );
    return null;
  };
  if (!ops.claimIs(mine.tags, token)) return lose(mine.tags);
  // Won, beside another computer's mark: its computer takes that off now. The revision kept for the release is the
  // one after, or the release would find the item changed and leave the claim on.
  for (
    let tries = 0;
    tries < 3 && ops.claimMarks(mine.tags).length > 1;
    tries += 1
  ) {
    await wait(Math.max(settle ?? 0, LOSER_WAIT_MS));
    const again = await readBack();
    if (!again) break;
    if (!ops.claimIs(again.tags, token)) return lose(again.tags);
    mine = again;
  }
  return mine.rev;
}

/** A work item lock under a kind's tags. The target is the item as `forBot` read it just before. */
export function itemLock(
  d: Claims & { now: () => number; claimToken?: () => string },
  place: string,
  ops: TagOps,
): Lock<BotItem> {
  const held = (at: At, ownRev: number, token: string): Held => ({
    record: { claimRev: ownRev, claim: token },
    release: (wrote) => release(d, at, false, wrote ? null : ownRev, ops),
    failed: (count) => release(d, at, count >= ITEM_FAILURES, ownRev, ops),
  });
  return {
    jitterMs: CLAIM_JITTER_MS,
    async claim(found, { takeOver, posting, person, own, token: given }) {
      const at = { place, itemId: found.id, repo: found.repo };
      let item: BotItem | null = found;
      // Posting a try: the caller said plainly why a done item is refused; a failed one may be posted.
      if (
        !posting &&
        (hasTag(item.tags, ops.tags.done) ||
          (hasTag(item.tags, ops.tags.failed) && !person))
      )
        return null;
      if (hasTag(item.tags, ops.tags.claim)) {
        // A person who posts takes over what an earlier post left behind: on GitHub no claim goes beside another.
        if (!takeOver && !posting) return null;
        // One that this computer left itself, asleep or closed during its run, is not waited for.
        const isOwn = own?.some((t) => ops.claimIs(found.tags, t)) === true;
        // The list this came from can be minutes old: another computer may have taken the item over since. Only
        // a claim that is old on this very read is taken.
        const changed = Date.parse(item.changedDate);
        if (!isOwn && !(changed <= d.now() - STALE_CLAIM_MS)) return null;
        // Taking over is a change of its own: of two computers that try, the revision lets one through.
        const freed = await d.tracker.marks.updateItemTags(
          item.id,
          item.rev,
          ops.withoutClaim(item.tags),
          item.repo,
        );
        if (freed !== 'ok') return null;
        item = await d.tracker.items.forBot(place, found.id, found.repo);
        if (!item || hasTag(item.tags, ops.tags.claim)) return null;
      }
      const token = given ?? d.claimToken?.() ?? randomBytes(3).toString('hex');
      const ownRev = await claimTags(d, at, item, ops, token);
      return ownRev === null ? null : held(at, ownRev, token);
    },
  };
}

/** The marks of the claims this computer made on an item: of its runs, and of the start that asks (`claim`). */
export const ownClaims = (
  store: Pick<BotStore, 'runs'>,
  o: BotTarget & { project: string; claim?: string },
): string[] => [
  ...(o.claim === undefined ? [] : [o.claim]),
  ...store
    .runs(o.project)
    .flatMap((r) =>
      r.claim !== undefined && jobKey(r) === jobKey(o) ? [r.claim] : [],
    ),
];

/** The tags a stored run's claim was made under. */
const opsOf = (run: { kind?: string; botId: string }): TagOps =>
  tagOps(kindTags({ kind: run.kind, id: run.botId }));

/**
 * After a quit or a crash: the claims of runs still marked running come off, and the runs are closed. Only a work
 * item's claim is known again from its run (`claimRev`); a pull request's lasts half an hour, a build's mark stays.
 *
 * `built`: the run ended in a build of the Implementer, and this is what it came to. Such a run is done, not stopped,
 * and nothing comes off its item: that is the build's now (`putRight` in `implement/handOver.ts`, which runs first).
 */
export async function releaseOwnClaims(
  d: Claims & {
    store: BotStore;
    now: () => number;
    built?: (project: string, run: BotRun) => Partial<BotRun> | null;
  },
  o: { project: string; place: string; only?: 'auditor' },
): Promise<void> {
  for (const { project, run } of d.store.unfinished()) {
    if (project !== o.project) continue;
    if (o.only && run.kind !== o.only) continue;
    const built = d.built?.(project, run);
    if (built) {
      await d.store.finish(project, run.id, {
        outcome: 'posted',
        posted: true,
        endedAt: iso(d.now()),
        ...built,
      });
      continue;
    }
    // A run from before claims carried their revision is left to be taken over.
    // An audit's lock is on this computer only: there is no item to free.
    if (run.claimRev !== undefined && run.kind !== 'auditor')
      await release(
        d,
        { place: o.place, itemId: run.itemId, repo: run.repo ?? null },
        false,
        run.claimRev,
        opsOf(run),
      );
    await d.store.finish(project, run.id, {
      outcome: 'stopped',
      reason: 'Shellie was closed during the run',
      endedAt: iso(d.now()),
    });
  }
}
