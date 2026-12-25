import { withoutCopied } from '../look/keptOut';
import { createHash } from 'node:crypto';
import {
  isUnderstanding,
  type Build,
  type BuildRound,
} from '../../../shared/botBuild';
import {
  COMMENT_ONLY,
  isStuckComment,
  renderStuck,
  repliesAfterStuck,
} from '../../../shared/botImplement';
import { linesOf } from '../../../shared/botCustom';
import {
  hasTag,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_OPS,
  IMPLEMENTER_TAGS,
  withBuildEnd,
  withoutCheck,
  withoutWorking,
  withWorking,
  WORKING_OPS,
} from '../../../shared/botTags';
import {
  botItemKey,
  type BotItem,
  type BotTarget,
} from '../../../shared/botTracker';
import { errorMessage } from '../../../shared/errors';
import type { Task } from '../../../shared/types';
import { isSameUser, stateCategoryOf } from '../../../shared/workItemStart';
import type { ItemsPart, MarksPart } from '../../trackers/Tracker';
import { TrackerError } from '../../trackers/TrackerError';
import { STALE_CLAIM_MS, writeTags, type Claims } from '../run/itemLock';

/**
 * What a build does to its item on the tracker. The build holds the item by `implementer-working` with a mark of its
 * own (`WORKING_OPS`), which only this computer can tell to be its own.
 *
 *   take       the item is this build's, in one write
 *   giveBack   the task could not be set up: the hold goes, the marks of the check come back
 *   stuck      one comment, and `implementer-check-failed`
 *   opened     a pull request is open: `implementer-checked`
 *   takenOver  a person goes on with it: the same
 *   discarded  a person threw the work away: `implementer-check-failed`
 *   letGo      the item is new again: its state, its assignee, no tag
 *   isHeld     whether the item is still the build's to work on
 *
 * Each reads the item afresh and can be called again after a crash or a failure: what is there already is not done
 * twice. A build that practises writes nothing, whatever is called.
 */
export type ItemDeps = {
  tracker: {
    items: Pick<
      ItemsPart,
      | 'forBot'
      | 'forStart'
      | 'typeStates'
      | 'comments'
      | 'addComment'
      | 'update'
    >;
    marks: Pick<MarksPart, 'updateItemTags' | 'claimSettleMs'>;
  };
  /** Where the bot works in the tracker: the connection's project. */
  place: string;
  /** Who is signed in, as a work item names its assignee; null when not known. */
  me: string | null;
  github: boolean;
  /** A Shellie task on this computer has the item; the task of `own` does not count. */
  hasTask: (repo: string | null, itemId: number, own?: OwnBuild) => boolean;
  now?: () => number;
};

/** A build as its own task is known by: by the build's id also before the build knows its task. */
export type OwnBuild = Pick<Build, 'id' | 'taskId'>;

/**
 * How a write ended. `lost`: the item is not this build's any more, and trying again changes nothing. `left`: then
 * this build's mark may still be on it, beside the winner's.
 */
export type Put =
  | { ok: true }
  | { ok: false; reason: string; lost?: true; left?: true };

/** The mark of the build that comes from this run. The run is kept apart from the build, so it outlives a lost one. */
export const markOf = (runId: string): string =>
  createHash('sha256').update(runId).digest('hex').slice(0, 6);

const GONE = 'The work item is gone.';
const NOT_OURS = 'The work item is no longer held by this build.';
const NOT_SET = 'The tags of the work item could not be set. Try again.';

const lost = (reason: string): Put => ({ ok: false, reason, lost: true });

/** Thrown out of a tag write to write nothing. */
class NotOurs extends Error {}

type At = { place: string } & BotTarget;
const atOf = (d: Pick<ItemDeps, 'place'>, t: BotTarget): At => ({
  place: d.place,
  itemId: t.itemId,
  repo: t.repo,
});
const read = (d: { tracker: { items: Pick<ItemsPart, 'forBot'> } }, at: At) =>
  d.tracker.items.forBot(at.place, at.itemId, at.repo);
const keyOf = (at: At) => botItemKey(at.place, at.repo, at.itemId);

/** Whether a build holds the item, by its tags: this one's when `token` is given. */
const isWorking = (tags: string[], token?: string): boolean =>
  token === undefined
    ? hasTag(tags, IMPLEMENTER_MARKS.working)
    : WORKING_OPS.claimIs(tags, token);

/**
 * Whether the tags leave the item to the build with this mark as it ends. So does a hold without any mark: a build
 * always writes one, so somebody took it off by hand.
 */
export const isOurs = (tags: string[], token: string): boolean =>
  isWorking(tags, token) ||
  (isWorking(tags) && WORKING_OPS.claimMarks(tags).length === 0);

/** Says plainly what went wrong instead of throwing it. */
const plainly = (e: unknown): Put =>
  e instanceof NotOurs
    ? lost(e.message)
    : e instanceof TrackerError && (e.status === 412 || e.status === 409)
      ? { ok: false, reason: 'The work item changed just now. Try again.' }
      : { ok: false, reason: errorMessage(e) };

/**
 * The item becomes the build's in one write, if `may` agrees with the item as it is right before it: that it still has
 * this computer's claim, or has not changed. Of two computers one keeps it, also on GitHub, where both writes can
 * land: then the item is read back, and the smallest mark wins (`claimIs`).
 *
 * It throws when the tracker cannot be asked: then nobody knows whether the write landed.
 */
export async function take(
  d: Claims,
  at: At,
  token: string,
  may: (item: BotItem) => boolean,
): Promise<Put> {
  const isMine = (tags: string[]) => isWorking(tags, token);
  /** Not without its mark: a write that landed beside the winner's leaves it there. */
  const lose = async (reason: string): Promise<Put> => {
    const isOff = await dropMark(d, at, token);
    return { ok: false, reason, lost: true, ...(isOff ? {} : { left: true }) };
  };
  try {
    const wrote = await writeTags(d, at, (tags, item) => {
      if (isMine(tags)) return tags;
      if (isWorking(tags)) throw new NotOurs('Another computer builds it.');
      if (!may(item)) throw new NotOurs('The work item changed just now.');
      return withWorking(tags, token);
    });
    if (wrote === 'gone') return lost(GONE);
  } catch (e) {
    // Also from the read after a write that failed, and that may have landed.
    if (e instanceof NotOurs) return lose(e.message);
    throw e;
  }
  const settle = d.tracker.marks.claimSettleMs;
  if (settle) await new Promise((resolve) => setTimeout(resolve, settle));
  // The write was accepted. Whoever cannot read it back goes on: `isHeld` is asked before anything is made.
  const now = await read(d, at).catch(() => undefined);
  if (now === undefined) return { ok: true };
  if (now === null) return lost(GONE);
  if (isMine(now.tags)) return { ok: true };
  return lose('Another computer builds it.');
}

/**
 * Takes this build's mark off beside a winner's, or with the hold when it is the only one; `back` as in `giveBack`.
 * Never throws: false when the tracker did not answer, so the mark may still be there.
 */
export async function dropMark(
  d: Claims,
  at: At,
  token: string,
  back: readonly string[] = [],
): Promise<boolean> {
  return writeTags(d, at, (tags) =>
    isWorking(tags, token) && WORKING_OPS.claimMarks(tags).length === 1
      ? withoutWorking(tags, back)
      : WORKING_OPS.withoutMark(tags, token),
  ).then(
    () => true,
    () => false,
  );
}

/** The tags of the item in whatever order and case the tracker gives them. */
const asSet = (tags: string[]): string =>
  JSON.stringify(tags.map((t) => t.toLowerCase()).sort());

/** Changes the tags as the build's own, and reads them back: `change` throws `NotOurs` when they are not. */
async function put(
  d: ItemDeps,
  at: At,
  change: (tags: string[], item: BotItem) => string[],
): Promise<Put> {
  // The same tags in another order are no change.
  const next = (tags: string[], item: BotItem) => {
    const wanted = change(tags, item);
    return asSet(wanted) === asSet(tags) ? tags : wanted;
  };
  try {
    if ((await writeTags(d, at, next)) === 'gone') return lost(GONE);
    const now = await read(d, at);
    if (!now) return lost(GONE);
    // `change` throws when somebody took the item right after: what this build had to write was written.
    return next(now.tags, now) === now.tags
      ? { ok: true }
      : { ok: false, reason: NOT_SET };
  } catch (e) {
    return plainly(e);
  }
}

/** Throws when another build has the item, or a check of the bot when this build does not hold it. */
function notAnothers(tags: string[], token: string): void {
  if (isOurs(tags, token)) return;
  if (isWorking(tags) || hasTag(tags, IMPLEMENTER_TAGS.claim))
    throw new NotOurs(NOT_OURS);
}

/** Whether a check's claim on the item is old enough to be taken over (`itemLock`): it was not changed for so long. */
const isStale = (d: Pick<ItemDeps, 'now'>, item: BotItem): boolean =>
  Date.parse(item.changedDate) <= (d.now ?? Date.now)() - STALE_CLAIM_MS;

/**
 * Without the claim of a check that was left beside the hold, when it was old at the read of `seen`: no look comes
 * back to an item that is done. A newer one may be of a computer at work.
 */
function withoutStale(
  d: Pick<ItemDeps, 'now'>,
  tags: string[],
  seen: BotItem,
): string[] {
  const marks = (t: string[]) => asSet(IMPLEMENTER_OPS.claimMarks(t));
  return isStale(d, seen) && marks(tags) === marks(seen.tags)
    ? IMPLEMENTER_OPS.withoutClaim(tags)
    : tags;
}

/** The task could not be set up, before any code: the item is as it was before the build took it. */
export async function giveBack(d: ItemDeps, b: Build): Promise<Put> {
  if (b.practising) return { ok: true };
  const token = markOf(b.runId);
  // Without the hold it was given back before, or is somebody else's: either way there is nothing to take off.
  return put(d, atOf(d, b.item), (tags) =>
    isOurs(tags, token) ? withoutWorking(tags, b.marks) : tags,
  );
}

/** A pull request is open. No comment: it is linked to the item. */
export const opened = (d: ItemDeps, b: Build): Promise<Put> => finished(d, b);

/** A person goes on with the task: from here on it is theirs. */
export const takenOver = (d: ItemDeps, b: Build): Promise<Put> =>
  finished(d, b);

/** From a build that holds the item, one that was stuck, and one that practised until a person made it a real one. */
async function finished(d: ItemDeps, b: Build): Promise<Put> {
  if (b.practising) return { ok: true };
  const token = markOf(b.runId);
  return put(d, atOf(d, b.item), (tags, item) => {
    const has = (tag: string) => hasTag(tags, tag);
    // Done already, whatever else is on it by now.
    if (
      has(IMPLEMENTER_TAGS.done) &&
      !has(IMPLEMENTER_TAGS.failed) &&
      !isWorking(tags)
    )
      return tags;
    notAnothers(tags, token);
    return withBuildEnd(withoutStale(d, tags, item), 'done');
  });
}

/**
 * A person discarded the task: no computer takes the item again until a person says so. Without a comment: whoever
 * threw the work away knows why.
 */
export async function discarded(d: ItemDeps, b: Build): Promise<Put> {
  if (b.practising) return { ok: true };
  const token = markOf(b.runId);
  return put(d, atOf(d, b.item), (tags, item) => {
    if (hasTag(tags, IMPLEMENTER_TAGS.failed) && !isWorking(tags)) return tags;
    notAnothers(tags, token);
    return withBuildEnd(withoutStale(d, tags, item), 'failed');
  });
}

/** How far a build got, for people who do not know its steps. */
function gotTo(b: Build): string {
  const n = b.rounds.length;
  const last: BuildRound | undefined = b.rounds.at(-1);
  if (!last) return 'It had not begun to build.';
  // The try is in it: the comment of each Try again must be another one.
  if (isUnderstanding(b))
    return `It was still finding out what is going on${n > 1 ? `, try ${n}` : ''}. Nothing is built.`;
  const rounds = `${n} ${n === 1 ? 'round' : 'rounds'} of building`;
  if (last.review) return `${rounds}; the last one was tested and reviewed.`;
  if (last.checks.length > 0)
    return `${rounds}; the last one was checked, not reviewed.`;
  return `${rounds}; the last one was not finished.`;
}

/** The comment of a stuck build. The number of rounds makes that of each Try again another one. */
export function stuckComment(b: Build): string {
  const report = b.rounds.at(-1)?.report;
  const text = renderStuck({
    got: gotTo(b),
    reason: b.stuck?.reason ?? 'It could not go on.',
    tried: report?.result === 'stuck' ? report.tried : null,
    question: b.stuck?.question ?? null,
  });
  return withoutCopied(text, b.looked?.found);
}

/** Says once on the item where the build is stuck, and leaves it to a person. A closed item gets no comment. */
export async function stuck(d: ItemDeps, b: Build): Promise<Put> {
  if (b.practising) return { ok: true };
  const token = markOf(b.runId);
  const at = atOf(d, b.item);
  let said = false;
  // As it was before the comment, which is a change too.
  let seen: BotItem;
  try {
    const item = await read(d, at);
    if (!item) return lost(GONE);
    seen = item;
    if (!isOurs(item.tags, token))
      // Done before, when only the end of it was not kept.
      return hasTag(item.tags, IMPLEMENTER_TAGS.failed) && !isWorking(item.tags)
        ? { ok: true }
        : lost(NOT_OURS);
    if (item.closedDate !== null) return giveBack(d, { ...b, marks: [] });
    const text = stuckComment(b);
    const comments = await d.tracker.items.comments(keyOf(at), {
      strict: true,
    });
    const lines = (t: string) => linesOf(t).join('\n');
    // An earlier build of the item may have said the same. Both times are the tracker's, unless it is an old build.
    const since = Date.parse(b.itemAt ?? b.startedAt);
    said = comments.some(
      (c) =>
        isStuckComment(c.text) &&
        lines(c.text) === lines(text) &&
        !(Date.parse(c.createdDate) <= since),
    );
    if (!said) await d.tracker.items.addComment(keyOf(at), text);
    said = true;
  } catch (e) {
    return plainly(e);
  }
  const done = await put(d, at, (tags) => {
    if (isOurs(tags, token))
      return withBuildEnd(withoutStale(d, tags, seen), 'failed');
    if (hasTag(tags, IMPLEMENTER_TAGS.failed) && !isWorking(tags)) return tags;
    throw new NotOurs(NOT_OURS);
  });
  return done.ok || done.lost ? done : { ok: false, reason: COMMENT_ONLY };
}

/** What people wrote on the item since the build said that it is stuck, for a person's Try again. Reads only. */
export async function repliesTo(
  d: Pick<ItemDeps, 'tracker' | 'place'>,
  b: Pick<Build, 'item'>,
): Promise<string[]> {
  return repliesAfterStuck(
    await d.tracker.items.comments(keyOf(atOf(d, b.item)), { strict: true }),
  );
}

/**
 * The stuck build takes its item again, for a person's Try again. Only while nobody else has it.
 * Call it before `BuildStore.reopen`; when that fails, `stuck` puts the tag back.
 */
export async function takeAgain(d: ItemDeps, b: Build): Promise<Put> {
  if (b.practising) return { ok: true };
  const at = atOf(d, b.item);
  const token = markOf(b.runId);
  try {
    const item = await read(d, at);
    if (!item) return lost(GONE);
    const why = await whyNotOurs(d, b, item);
    if (why) return lost(why);
    return await take(
      d,
      at,
      token,
      (now) =>
        now.rev === item.rev &&
        now.closedDate === null &&
        (!hasTag(now.tags, IMPLEMENTER_TAGS.claim) || isStale(d, now)) &&
        !hasTag(now.tags, IMPLEMENTER_TAGS.done),
    );
  } catch (e) {
    return plainly(e);
  }
}

/** What the start of a task set on its item (`Task.itemStart`). */
export type ItemStart = NonNullable<Task['itemStart']>;

/**
 * The item is new again for every computer: back to its type's first to-do state and free of the person the bot gave
 * it to. An item that somebody else has by now, that has a task of a person here, or that was closed or moved on,
 * keeps what it has, and only the tags come off, last: until then no computer takes it.
 */
export async function letGoOf(
  d: ItemDeps,
  target: BotTarget,
  o: {
    /** The mark of a build here. Null when a person lets go of an item another computer holds. */
    token: string | null;
    /**
     * What the bot set on the item, null when nothing: the state goes back only from that one, and only that person
     * comes off. For another computer's item, the state and the assignee on the page where a person pressed.
     */
    start: ItemStart | null;
    /** Who had the item before the bot: they keep it. */
    had?: string | null;
    own?: OwnBuild;
  },
): Promise<Put> {
  const at = atOf(d, target);
  // Also from a stuck build. Without a tag of the build it was let go before, or another computer has it since.
  const isOn = (tags: string[]) =>
    (o.token === null ? isWorking(tags) : isOurs(tags, o.token)) ||
    (hasTag(tags, IMPLEMENTER_TAGS.failed) && !isWorking(tags));
  try {
    const item = await read(d, at);
    if (!item) return lost(GONE);
    if (!isOn(item.tags)) return { ok: true };
    if (
      o.start &&
      item.closedDate === null &&
      !d.hasTask(target.repo, target.itemId, o.own)
    )
      await restore(d, at, item, o.start, o.had ?? null);
  } catch (e) {
    return plainly(e);
  }
  return put(d, at, (tags) =>
    isOn(tags) ? withoutCheck(withoutWorking(tags)) : tags,
  );
}

async function restore(
  d: ItemDeps,
  at: At,
  item: BotItem,
  start: ItemStart,
  had: string | null,
): Promise<void> {
  const now = await d.tracker.items.forStart(keyOf(at), { fresh: true });
  const { assignedTo } = now;
  const ours = isSameUser(assignedTo, start.assigned);
  if (
    now.closed ||
    (assignedTo !== null &&
      !ours &&
      !isMe(d, now) &&
      !isSameUser(assignedTo, had))
  )
    return;
  const states = await d.tracker.items.typeStates(at.place, now.type);
  const todo = states.find((s) => s.category === 'todo')?.name;
  const isAsSet = now.state.toLowerCase() === start.state?.toLowerCase();
  const change = {
    ...(isAsSet && todo && todo !== now.state ? { state: todo } : {}),
    ...(ours && assignedTo ? { unassign: assignedTo } : {}),
  };
  if (Object.keys(change).length > 0)
    await d.tracker.items.update(keyOf(at), { ...change, rev: item.rev });
}

const isMe = (
  d: Pick<ItemDeps, 'me'>,
  o: { assignedTo: string | null },
): boolean => isSameUser(o.assignedTo, d.me);

/**
 * `letGoOf` for a build of this computer. `start`: the `itemStart` of its task, so call it before the task is removed.
 * That tells what to take back also when the build does not know that its start landed (`Build.started`).
 */
export async function letGo(
  d: ItemDeps,
  b: Build,
  start: ItemStart | null,
): Promise<Put> {
  if (b.practising) return { ok: true };
  return letGoOf(d, b.item, {
    token: markOf(b.runId),
    start,
    had: b.assignedTo,
    own: b,
  });
}

/** Why the build may not work on the item, whatever its own tag says; null when it may. */
async function whyNotOurs(
  d: ItemDeps,
  b: Build,
  item: BotItem,
): Promise<string | null> {
  if (item.closedDate !== null) return 'The work item was closed.';
  if (d.hasTask(b.item.repo, b.item.itemId, b))
    return 'Another task on this computer has the work item.';
  const now = await d.tracker.items.forStart(keyOf(atOf(d, b.item)), {
    fresh: true,
  });
  if (now.closed) return 'The work item was closed.';
  if (
    now.assignedTo !== null &&
    !isMe(d, now) &&
    !isSameUser(now.assignedTo, b.assignedTo)
  ) {
    // Not known is not "somebody else": what follows would throw work away.
    if (d.me === null) throw new Error('It is not known who is signed in.');
    return 'The work item is assigned to somebody else now.';
  }
  const states = await d.tracker.items.typeStates(d.place, now.type);
  const category = stateCategoryOf(now.state, states, d.github);
  return category === 'done' || category === 'removed'
    ? 'The work item was closed.'
    : null;
}

/**
 * Whether the item is still the build's: open, with its tag, and with nobody else on it. Reads only. It throws when
 * the tracker cannot tell, which says nothing about the item.
 */
export async function isHeld(
  d: ItemDeps,
  b: Build,
): Promise<{ held: true } | { held: false; reason: string }> {
  const item = await read(d, atOf(d, b.item));
  if (!item) return { held: false, reason: GONE };
  const { tags } = item;
  // A build that practises has no tag of its own there: any is another's.
  const isAnothers = b.practising
    ? isWorking(tags) ||
      hasTag(tags, IMPLEMENTER_TAGS.claim) ||
      hasTag(tags, IMPLEMENTER_TAGS.done)
    : !isWorking(tags, markOf(b.runId));
  const reason = isAnothers
    ? b.practising
      ? 'Another computer has the work item.'
      : NOT_OURS
    : await whyNotOurs(d, b, item);
  return reason ? { held: false, reason } : { held: true };
}
