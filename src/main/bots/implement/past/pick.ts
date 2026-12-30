import { IMPLEMENTER_TAGS, hasTag } from '../../../../shared/botTags';
import { sameName } from '../../../../shared/text';
import { PAST } from '../../../../shared/botPast';
import {
  fromJobKey,
  jobKey,
  type BotItem,
  type ItemPullRequest,
} from '../../../../shared/botTracker';
import type { ItemsPart } from '../../../trackers/Tracker';
import { RECENT_ITEMS } from '../../triage';
import type { WorkRepository } from '../look';

/** An item a person finished with one pull request, whose code is on this computer. */
export type PastWork = {
  item: BotItem;
  pr: ItemPullRequest & { base: string; head: string };
  repository: WorkRepository;
  /** The files the pull request changed. */
  files: string[];
};

type Deps = {
  items: Pick<ItemsPart, 'recent' | 'forBot' | 'pullRequests'>;
  repositories: WorkRepository[];
  /** The files between two commits; null when this computer cannot get them. */
  changed: (
    r: WorkRepository,
    base: string,
    head: string,
  ) => Promise<string[] | null>;
};

/** The item as a test can use it; null when it cannot. More than one merged pull request leaves open which one did it. */
async function workOf(
  d: Deps,
  place: string,
  item: BotItem,
): Promise<PastWork | null> {
  // `done`: the bot built it, or began and a person took over.
  if (item.closedDate === null || hasTag(item.tags, IMPLEMENTER_TAGS.done))
    return null;
  const merged = (await d.items.pullRequests(place, item.id, item.repo)).filter(
    (p) => p.merged,
  );
  const [pr] = merged;
  if (merged.length !== 1 || pr.base === null || pr.head === null) return null;
  const repository = d.repositories.find(
    (r) => r.here && sameName(r.name, pr.repo),
  );
  if (!repository) return null;
  const files = await d.changed(repository, pr.base, pr.head);
  // A very large change is no single piece of work to have an approach to.
  if (!files || files.length === 0 || files.length > PAST.files) return null;
  return {
    item,
    pr: { ...pr, base: pr.base, head: pr.head },
    repository,
    files,
  };
}

/** The items of a test: those of `keys`, else the ones people finished last. */
export async function pickPast(
  d: Deps,
  o: { place: string; keys: string[] | null; signal: AbortSignal },
): Promise<PastWork[]> {
  const items = o.keys
    ? (
        await Promise.all(
          o.keys.map((key) => {
            const { itemId, repo } = fromJobKey(key);
            return d.items.forBot(o.place, itemId, repo);
          }),
        )
      ).filter((i) => i !== null)
    : (await d.items.recent(o.place, RECENT_ITEMS))
        .filter((i) => i.closedDate !== null)
        .sort((a, b) => b.closedDate!.localeCompare(a.closedDate!))
        .slice(0, PAST.looked);
  const out: PastWork[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (o.signal.aborted || out.length === PAST.items) break;
    const work = await workOf(d, o.place, item);
    // One pull request that closed several items is one piece of work.
    const of = work && `${work.repository.name}/${work.pr.id}`;
    if (!work || !of || seen.has(of)) continue;
    seen.add(of);
    out.push(work);
  }
  return out;
}

export const keyOf = (w: PastWork): string =>
  jobKey({ itemId: w.item.id, repo: w.item.repo });
