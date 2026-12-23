import { holdsLane } from '../../shared/botBuild';
import {
  BOT_TAGS,
  hasTag,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_TAGS,
  kindTags,
} from '../../shared/botTags';
import { botItemKey, jobKey } from '../../shared/botTracker';
import { isSameUser, stateCategoryOf } from '../../shared/workItemStart';
import type { ImplementDeps } from './implement/clear';
import { lookBlocked } from './implement/look';
import type { ItemAsked } from './scheduler';
import { STALE_CLAIM_MS } from './run/itemLock';

type Deps = Pick<
  ImplementDeps,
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
  if (has(IMPLEMENTER_MARKS.working))
    return `A bot is building this item on another computer.${by}`;
  const fresh = d.now() - Date.parse(item.changedDate) <= STALE_CLAIM_MS;
  const holder = o.bots.find((b) => has(kindTags(b).claim));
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
