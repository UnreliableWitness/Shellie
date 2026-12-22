import { answerState } from '../../../shared/botImplement';
import {
  BOT_TAGS,
  hasTag,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_TAGS,
  riskOf,
  sizeOf,
} from '../../../shared/botTags';
import {
  botItemKey,
  jobKey,
  withRepo,
  type BotFound,
  type BotItem,
} from '../../../shared/botTracker';
import type { BotPage } from '../../../shared/bots';
import { stateCategoryOf } from '../../../shared/workItemStart';
import type { ItemsPart, MarksPart, ReposPart } from '../../trackers/Tracker';
import { TrackerError } from '../../trackers/TrackerError';
import { STALE_CLAIM_MS } from '../run/itemLock';

/**
 * Which items the Implementer takes: a triaged bug, task or issue of size S or M and no high risk that nobody
 * started, and one it asked about once a person answered. Everything here only reads.
 */
export type ImplementTarget = {
  item: BotItem;
  stage: 'new' | 'answered';
  /** The questions asked so far. */
  rounds: number;
  /** A person picked the item. */
  fromPerson: boolean;
  assignedTo: string | null;
};

export type ImplementLookDeps = {
  tracker: {
    items: Pick<
      ItemsPart,
      'forBot' | 'forStart' | 'typeStates' | 'pullRequests' | 'comments'
    >;
    marks: Pick<MarksPart, 'taggedItems' | 'staleBotClaims'>;
    repos: Pick<ReposPart, 'isPublic'>;
  };
  /** Who is signed in, as a work item names its assignee; null when not known. */
  me: string | null;
  /** The project is on GitHub: an issue is in a repository there, a work item in the Azure DevOps project itself. */
  github: boolean;
  /** The project has a brain. */
  brain: boolean;
  /** A Shellie task on this computer has the item: somebody is on it. */
  hasTask: (repo: string | null, itemId: number) => boolean;
  /** The project's repositories with role `work`, and whether each is on this computer. */
  workRepositories: () => Promise<
    { name: string; here: boolean; place: string }[]
  >;
  now: () => number;
};

/** The most items one look hands on. */
const FOUND_MAX = 5;
const TYPES = ['bug', 'task', 'issue'];
/** The tags that end the look at an item. A claim does not, for it goes stale. */
const DONE_WITH = [
  IMPLEMENTER_MARKS.clear,
  IMPLEMENTER_MARKS.working,
  IMPLEMENTER_TAGS.done,
  IMPLEMENTER_TAGS.failed,
];
/** Left out by the tracker's query too, so that large and risky items do not fill what it hands back. */
const TOO_MUCH = ['size-l', 'risk-high'];
/** Before any item: for the look at picked items, which may be older than the bot. */
const EVER = '1970-01-01T00:00:00Z';

/** Whether two names, as a work item gives its assignee, are one user. */
export const isSameUser = (a: string | null, b: string | null): boolean =>
  a !== null && a.trim().toLowerCase() === b?.trim().toLowerCase();

/**
 * `changed`: not eligible until the item gets a new revision. `later`: it can become eligible as it is, so it is
 * read again at the next look.
 */
type Judged = ImplementTarget | 'changed' | 'later';

async function judge(
  d: ImplementLookDeps,
  place: string,
  item: BotItem,
  fromPerson: boolean,
  claimed = false,
  past: readonly string[] = [],
): Promise<Judged> {
  const has = (tag: string) => hasTag(item.tags, tag);
  if (item.closedDate !== null) return 'changed';
  if (DONE_WITH.some((tag) => has(tag) && !past.includes(tag)))
    return 'changed';
  if (!fromPerson) {
    if (!has(BOT_TAGS.done)) return 'changed';
    const size = sizeOf(item.tags);
    const risk = riskOf(item.tags);
    if (!TYPES.includes(item.type.trim().toLowerCase())) return 'changed';
    if (size !== 's' && size !== 'm') return 'changed';
    if (risk !== 'low' && risk !== 'medium') return 'changed';
  }
  if (
    !claimed &&
    has(IMPLEMENTER_TAGS.claim) &&
    d.now() - Date.parse(item.changedDate) <= STALE_CLAIM_MS
  )
    return 'later';
  // A task can go without anything happening to the item.
  if (d.hasTask(item.repo, item.id)) return 'later';

  const key = botItemKey(place, item.repo, item.id);
  const current = await d.tracker.items.forStart(key);
  const { assignedTo } = current;
  const mine = isSameUser(assignedTo, d.me);
  // With nobody known to be signed in it may still be mine.
  if (!fromPerson && assignedTo && !mine)
    return d.me === null ? 'later' : 'changed';
  // Only GitHub numbers items per repository, and there a status on the board is not part of the issue.
  const github = item.repo !== null;
  const states = await d.tracker.items.typeStates(place, current.type);
  if (stateCategoryOf(current.state, states, github) !== 'todo')
    return github ? 'later' : 'changed';
  const prs = await d.tracker.items.pullRequests(place, item.id, item.repo);
  // An open pull request can close without anything happening to the item.
  if (prs.some((p) => !p.merged && p.closedDate === null)) return 'later';

  if (!has(IMPLEMENTER_MARKS.asked))
    return { item, stage: 'new', rounds: 0, fromPerson, assignedTo };
  const comments = await d.tracker.items.comments(key, { strict: true });
  const { rounds, state } = answerState(comments, d.now());
  if (state !== 'answered') {
    if (past.includes(IMPLEMENTER_MARKS.asked))
      return { item, stage: 'new', rounds, fromPerson, assignedTo };
    return state === 'settling' ? 'later' : 'changed';
  }
  return { item, stage: 'answered', rounds, fromPerson, assignedTo };
}

/** One item as the run takes it; null when it is gone or not for the bot. */
export async function readTarget(
  d: ImplementLookDeps,
  o: {
    place: string;
    itemId: number;
    repo: string | null;
    /** A person picked it: triaged or not, any size, risk, type and assignee. */
    asked: boolean;
    /** The run that asks holds the claim on it. */
    claimed?: boolean;
    /** The bot's own marks that do not stand in the way (`CHECK_MARKS`): a person wants it to look again. */
    past?: readonly string[];
  },
): Promise<ImplementTarget | null> {
  const item = await d.tracker.items.forBot(o.place, o.itemId, o.repo);
  if (!item) return null;
  const judged = await judge(d, o.place, item, o.asked, o.claimed, o.past);
  return typeof judged === 'string' ? null : judged;
}

/** Where whoever can see an item is decided: on GitHub its repository, on Azure DevOps its project. */
const homeOf = (place: string, repo: string | null) => ({
  place: repo ?? place,
  name: repo ?? place,
});

/** Null when the tracker does not say, or does not find the repository. */
const publicOf = (
  d: Pick<ImplementLookDeps, 'tracker'>,
  r: { place: string; name: string },
): Promise<boolean | null> =>
  d.tracker.repos.isPublic(r.place, r.name).catch((e: unknown) => {
    // Renamed, gone or not for this sign-in: asking again gives the same answer until a person acts.
    if (e instanceof TrackerError && e.kind === 'not-found') return null;
    throw e;
  });

/**
 * Why the bot does not look at all, as its page says it; null when it may. A run, a try and a post ask too, with the
 * item they are about (`at`): what anyone can write must not reach the agent, nor its questions what anyone can read.
 */
export async function lookBlocked(
  d: ImplementLookDeps,
  at?: { place: string; repo: string | null },
): Promise<string | null> {
  if (!d.brain) return 'The project has no brain yet.';
  const repos = await d.workRepositories();
  const missing = repos.filter((r) => !r.here).map((r) => r.name);
  if (missing.length > 0) {
    const [are, them] = missing.length > 1 ? ['are', 'them'] : ['is', 'it'];
    return `${missing.join(', ')} ${are} not on this computer. Fetch ${them} in the Project view.`;
  }
  if (repos.length === 0) return 'The project has no repository to work in.';
  const home = at && homeOf(at.place, at.repo);
  const isAsked = repos.some(
    (r) => r.place.toLowerCase() === home?.place.toLowerCase(),
  );
  for (const r of home && !isAsked ? [...repos, home] : repos) {
    const isPublic = await publicOf(d, r);
    if (isPublic === true)
      return `${r.name} is public, so anyone could give this bot work. It does not run here.`;
    // Only a known no will do: what follows runs commands on the word of whoever wrote the item.
    if (isPublic !== false)
      return `Shellie cannot tell whether ${r.name} is public, so this bot does not run here.`;
  }
  return null;
}

/**
 * Why no item of the Azure DevOps project is the bot's, wherever the code is; null when nothing stands in the way. On
 * GitHub the items are not all in one place: those of a public repository are passed over, and the look goes on.
 */
async function projectBlocked(
  d: ImplementLookDeps,
  place: string,
): Promise<string | null> {
  if (d.github) return null;
  const isPublic = await publicOf(d, homeOf(place, null));
  if (isPublic === true)
    return 'The project is public, so anyone could give this bot work. It does not run here.';
  return isPublic === false
    ? null
    : 'Shellie cannot tell whether the project is public, so this bot does not run here.';
}

const oldestFirst = (a: BotItem, b: BotItem) =>
  Date.parse(a.createdDate) - Date.parse(b.createdDate);
const bugsFirst = (a: BotItem, b: BotItem) => {
  const bug = (i: BotItem) => (i.type.trim().toLowerCase() === 'bug' ? 0 : 1);
  return bug(a) - bug(b) || oldestFirst(a, b);
};

/**
 * The next items for the bot: answered ones first, then bugs, then the rest. A practising bot takes an answer only
 * to questions this computer posted (`postedHere`), and that run is a real one (`live`).
 */
export async function lookTriaged(
  d: ImplementLookDeps,
  o: {
    place: string;
    bot: BotPage;
    /** Item keys this computer leaves alone for now. */
    skip: string[];
    /** Those it leaves alone as new items only: it practised on them, and an answer to its question may still come. */
    skipNew?: string[];
    postedHere: ReadonlySet<string>;
    /** Keys of the items a person picked on this computer whose questions were posted. */
    pickedHere: ReadonlySet<string>;
    /** Only answers to questions: a practising bot had its runs of the day, and an answer is none of those. */
    onlyAnswers?: boolean;
    /** Item key to the revision at which it was not eligible; kept by the caller from look to look. */
    seen: Map<string, number>;
  },
): Promise<{ found: BotFound[]; note?: string }> {
  const note = (await lookBlocked(d)) ?? (await projectBlocked(d, o.place));
  if (note) return { found: [], note };

  const { since } = o.bot;
  const skipNew = [...o.skip, ...(o.skipNew ?? [])];
  const tagged = (
    all: string[],
    none: string[],
    createdSince: string,
    skip: string[],
  ) =>
    d.tracker.marks.taggedItems(
      o.place,
      {
        all,
        none: [...DONE_WITH, IMPLEMENTER_TAGS.claim, ...none],
        createdSince,
      },
      skip,
    );
  const keyOf = (i: BotItem) => jobKey({ repo: i.repo, itemId: i.id });
  const isAsked = (i: BotItem) => hasTag(i.tags, IMPLEMENTER_MARKS.asked);
  const isPicked = (i: BotItem) => isAsked(i) && o.pickedHere.has(keyOf(i));
  // An item picked here may be older than the bot, so the lists of those start at the beginning and are cut back.
  const askedSince = o.pickedHere.size > 0 ? EVER : since;
  const inReach = (i: BotItem) =>
    isPicked(i) || Date.parse(i.createdDate) >= Date.parse(since);
  // Asked for on their own, so that no number of other items can push an answered one out of the list. Without
  // Triage's tags: a picked item need not have them.
  const asked = await tagged([IMPLEMENTER_MARKS.asked], [], askedSince, o.skip);
  const fresh = o.onlyAnswers
    ? []
    : await tagged(
        [BOT_TAGS.done],
        [IMPLEMENTER_MARKS.asked, ...TOO_MUCH],
        since,
        skipNew,
      );
  // The claimed ones are left out above; those a computer left behind are asked for here.
  const stale = (
    await d.tracker.marks.staleBotClaims(
      o.place,
      askedSince,
      new Date(d.now() - STALE_CLAIM_MS).toISOString(),
      IMPLEMENTER_TAGS,
    )
  ).filter((i) =>
    isAsked(i)
      ? !o.skip.includes(keyOf(i))
      : !o.onlyAnswers && !skipNew.includes(keyOf(i)),
  );
  const items = [
    ...[...asked, ...stale.filter(isAsked)].filter(inReach).sort(oldestFirst),
    ...[...fresh, ...stale.filter((i) => !isAsked(i) && inReach(i))].sort(
      bugsFirst,
    ),
  ];

  /** By home, for this look: one public repository can have many items. */
  const isPrivate = new Map<string, boolean>();
  const found: BotFound[] = [];
  for (const item of items) {
    if (found.length === FOUND_MAX) break;
    const key = keyOf(item);
    if (o.seen.get(key) === item.rev) continue;
    const live = o.bot.shadow === true && isAsked(item);
    if (live && !o.postedHere.has(key)) continue;
    // An item anyone could have written. Not kept in `seen`: its repository can become private.
    const home = homeOf(o.place, item.repo);
    if (!isPrivate.has(home.place))
      isPrivate.set(home.place, (await publicOf(d, home)) === false);
    if (!isPrivate.get(home.place)) continue;
    const judged = await judge(d, o.place, item, isPicked(item));
    if (judged === 'changed') o.seen.set(key, item.rev);
    if (typeof judged === 'string') continue;
    found.push({
      itemId: item.id,
      takeOver: hasTag(item.tags, IMPLEMENTER_TAGS.claim),
      ...withRepo(item.repo),
      ...(live ? { live: true as const } : {}),
    });
  }
  return { found };
}
