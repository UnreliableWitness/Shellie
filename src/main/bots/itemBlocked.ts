import { holdsLane } from '../../shared/botBuild';
import {
  BOT_TAGS,
  hasTag,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_OPS,
  IMPLEMENTER_TAGS,
  kindTags,
  tagOps,
  TRIAGE_OPS,
  WORKING_OPS,
} from '../../shared/botTags';
import type { BotWish } from '../../shared/botStart';
import { botItemKey, jobKey, type BotTarget } from '../../shared/botTracker';
import { isSameUser, stateCategoryOf } from '../../shared/workItemStart';
import type { ImplementDeps } from './implement/clear';
import { markOf } from './implement/item';
import { lookBlocked } from './implement/look';
import type { ItemAsked } from './scheduler';
import {
  ownClaims,
  STALE_CLAIM_MS,
  writeTags,
  type Claims,
} from './run/itemLock';

type Deps = Pick<
  ImplementDeps,
  | 'store'
  | 'tracker'
  | 'me'
  | 'github'
  | 'brain'
  | 'hasTask'
  | 'workRepositories'
  | 'setupWaits'
  | 'builder'
  | 'now'
>;

/**
 * Why a bot cannot take an item a person chose, in words; null when it can. The rules of the bot's own look (triaged,
 * its size, risk and type, who has it, how old it is) are not here: the person chose. The claim still decides between
 * two computers; this tells the one that lost who was first.
 */
export async function itemBlocked(
  d: Deps,
  o: Omit<ItemAsked, 'project'> & { project: string },
): Promise<string | null> {
  const { bot, place } = o;
  const item = await d.tracker.items.forBot(place, o.itemId, o.repo);
  if (!item) return 'The item is gone.';
  if (item.closedDate !== null) return 'The item is closed.';
  if (d.hasTask(item.repo, item.id))
    return 'The item has a task on this computer.';
  const has = (tag: string) => hasTag(item.tags, tag);
  const building = d.builder?.builds
    .all(o.project)
    .some((b) => holdsLane(b) && jobKey(b.item) === jobKey(o));
  if (building) return 'A bot is building this item already.';
  // The claim was the last change of the item, where the tracker says whose that was.
  const by =
    item.changedBy && !isSameUser(item.changedBy, d.me)
      ? ` ${item.changedBy} was the last to change it.`
      : '';
  const isLeft =
    has(IMPLEMENTER_MARKS.working) &&
    d.store
      .runs(o.project)
      .some(
        (r) =>
          jobKey(r) === jobKey(o) &&
          WORKING_OPS.claimIs(item.tags, markOf(r.id)),
      );
  if (isLeft)
    return 'A build that ended on this computer still has to let go of the item. Try again in a few minutes.';
  if (has(IMPLEMENTER_MARKS.working))
    return `A bot is building this item on another computer.${by}`;
  const fresh = d.now() - Date.parse(item.changedDate) <= STALE_CLAIM_MS;
  // A claim this computer left itself, asleep or closed during a run, is taken over: nothing runs on the item here.
  const own = ownClaims(d.store, o);
  const holder = o.bots.find((b) => {
    if (b.kind === 'auditor') return false;
    const ops = tagOps(kindTags(b));
    return has(ops.tags.claim) && !own.some((t) => ops.claimIs(item.tags, t));
  });
  if (holder && fresh)
    return `${holder.name} is at work on this item on another computer.${by}`;
  if (bot.kind === 'triage')
    return has(BOT_TAGS.done)
      ? `${bot.name} has done this item already.`
      : null;
  if (has(IMPLEMENTER_TAGS.done))
    return `${bot.name} has done this item already.`;
  const { state, type } = await d.tracker.items.forStart(
    botItemKey(place, item.repo, item.id),
  );
  const states = await d.tracker.items.typeStates(place, type);
  if (stateCategoryOf(state, states, item.repo !== null) !== 'todo')
    return `Somebody started this item already: it is ${state}.`;
  const pulls = await d.tracker.items.pullRequests(place, item.id, item.repo);
  if (pulls.some((p) => !p.merged && p.closedDate === null))
    return 'The item has an open pull request.';
  return lookBlocked(d, { place, repo: o.repo }, { bot });
}

/** The claim of a start that does not go on comes off, when it is still this computer's. Never throws. */
export async function freeStart(
  d: Claims & Pick<ImplementDeps, 'store'>,
  o: { project: string; place: string; wish: BotWish },
): Promise<void> {
  const { itemId, repo, claim } = o.wish;
  const own = ownClaims(d.store, { project: o.project, itemId, repo, claim });
  await writeTags(d, { place: o.place, itemId, repo }, (tags) =>
    [TRIAGE_OPS, IMPLEMENTER_OPS].reduce(
      (now, ops) =>
        own.some((t) => ops.claimIs(now, t)) ? ops.withoutClaim(now) : now,
      tags,
    ),
  ).catch(() => undefined);
}

/**
 * Whether the row of a start has nothing to say any more: the item is gone or closed, or the question it asked
 * (`asked`) was answered and read somewhere else.
 */
export async function isRowOver(
  d: Pick<ImplementDeps, 'tracker'>,
  o: BotTarget & { place: string; asked: boolean },
): Promise<boolean> {
  const item = await d.tracker.items.forBot(o.place, o.itemId, o.repo);
  if (!item || item.closedDate !== null) return true;
  return (
    o.asked &&
    ![IMPLEMENTER_MARKS.asked, IMPLEMENTER_TAGS.claim].some((t) =>
      hasTag(item.tags, t),
    )
  );
}
