import { createHash } from 'node:crypto';
import { answerState, isAnyBotComment } from '../../../shared/botImplement';
import {
  BOT_TAGS,
  hasTag,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_OPS,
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
import type { ItemDetails } from '../../../shared/tracker';
import type { Repo, Task } from '../../../shared/types';
import { isSameUser, stateCategoryOf } from '../../../shared/workItemStart';
import { activeWorkspaces } from '../../../shared/workspaces';
import type { ItemsPart, MarksPart, ReposPart } from '../../trackers/Tracker';
import { TrackerError } from '../../trackers/TrackerError';
import type { BotRun } from '../BotStore';
import { STALE_CLAIM_MS } from '../run/itemLock';
import type { OwnBuild } from './item';

/**
 * Which items the Implementer takes: a triaged bug, task or issue of size S or M and no high risk that nobody
 * started, and one it asked about once a person answered. Everything here only reads.
 */
export type ImplementTarget = {
  item: BotItem;
  assignedTo: string | null;
};

/** A repository to work in: `here` when it is on this computer, `place` as `repos.isPublic` takes it. */
export type WorkRepository = {
  name: string;
  here: boolean;
  place: string;
  path: string;
};

export type ImplementLookDeps = {
  tracker: {
    items: Pick<
      ItemsPart,
      | 'forBot'
      | 'forStart'
      | 'typeStates'
      | 'pullRequests'
      | 'comments'
      | 'details'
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
  hasTask: (repo: string | null, itemId: number, own?: OwnBuild) => boolean;
  /** Left out while nothing builds: a clear item then waits. */
  cleared?: {
    /** Whether a build of a live bot can start on this computer now. */
    free: (bot: BotPage) => boolean;
    /** The last check of the item on this computer, when it came to clear. */
    run: (key: string) => Pick<BotRun, 'id' | 'implement'> | null;
    /** Whether nothing is built in this repository now, as its setup failed (`setupFails.ts`). */
    rests?: (repository: string) => Promise<boolean>;
  };
  /**
   * Whether the setup commands of this repository wait for the person's yes on this computer. With the bot that looks:
   * only when it may build here, as a check runs no setup.
   */
  setupWaits?: (r: WorkRepository, bot?: BotPage) => Promise<boolean>;
  /** The project's repositories with role `work`. */
  workRepositories: () => Promise<WorkRepository[]>;
  now: () => number;
};

/** The most items one look hands on. */
const FOUND_MAX = 5;
const TYPES = ['bug', 'task', 'issue'];
/** The tags that end the look at an item. A claim does not, for it goes stale. */
export const DONE_WITH = [
  IMPLEMENTER_MARKS.clear,
  IMPLEMENTER_MARKS.working,
  IMPLEMENTER_TAGS.done,
  IMPLEMENTER_TAGS.failed,
];
/** Left out by the tracker's query too, so that large and risky items do not fill what it hands back. */
const TOO_MUCH = ['size-l', 'risk-high'];
/** Before any item: for the look at picked items, which may be older than the bot. */
const EVER = '1970-01-01T00:00:00Z';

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
  statesOf: ItemsPart['typeStates'] = (at, type) =>
    d.tracker.items.typeStates(at, type),
  own?: OwnBuild,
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
  if (d.hasTask(item.repo, item.id, own)) return 'later';

  const key = botItemKey(place, item.repo, item.id);
  const current = await d.tracker.items.forStart(key);
  const { assignedTo } = current;
  const mine = isSameUser(assignedTo, d.me);
  // With nobody known to be signed in it may still be mine.
  if (!fromPerson && assignedTo && !mine)
    return d.me === null ? 'later' : 'changed';
  // Only GitHub numbers items per repository, and there a status on the board is not part of the issue.
  const github = item.repo !== null;
  const states = await statesOf(place, current.type);
  if (stateCategoryOf(current.state, states, github) !== 'todo')
    return github ? 'later' : 'changed';
  const prs = await d.tracker.items.pullRequests(place, item.id, item.repo);
  // An open pull request can close without anything happening to the item.
  if (prs.some((p) => !p.merged && p.closedDate === null)) return 'later';

  if (has(IMPLEMENTER_MARKS.asked)) {
    const comments = await d.tracker.items.comments(key, { strict: true });
    const { state } = answerState(comments, d.now());
    if (state !== 'answered' && !past.includes(IMPLEMENTER_MARKS.asked))
      return state === 'settling' ? 'later' : 'changed';
  }
  return { item, assignedTo };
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
    /** The marks of this computer's own claims (`ownClaims`): one of those is no other computer at work. */
    mine?: readonly string[];
    /** The bot's own marks that do not stand in the way (`CHECK_MARKS`): a person wants it to look again. */
    past?: readonly string[];
    /** The build that asks: the task it made is no reason to leave the item. */
    own?: OwnBuild;
  },
): Promise<ImplementTarget | null> {
  const item = await d.tracker.items.forBot(o.place, o.itemId, o.repo);
  if (!item) return null;
  const judged = await judge(
    d,
    o.place,
    item,
    o.asked,
    o.claimed ||
      o.mine?.some((token) => IMPLEMENTER_OPS.claimIs(item.tags, token)),
    o.past,
    undefined,
    o.own,
  );
  return typeof judged === 'string' ? null : judged;
}

/**
 * The people's comments as one short text. Another one, one that was rewritten and one that was taken away each make
 * it another text; what bots write does not.
 */
export const heardOf = (
  comments: { createdDate: string; text: string }[],
): string =>
  createHash('sha256')
    .update(
      JSON.stringify(
        comments
          .filter((c) => !isAnyBotComment(c.text))
          .map((c) => [c.createdDate, c.text]),
      ),
    )
    .digest('hex')
    .slice(0, 16);

/** Fields that move with the item's state, its place on a board or any write, and so with what the bot does itself. */
const MOVES =
  /^(?!Custom\.).*(?:Changed(?:Date|By)|StateChangeDate|Activated(?:Date|By)|Reason|BoardColumn\w*|BoardLane|Rank|Priority\w*Order|BacklogPriority)$/;

/**
 * What a person can change of an item, as one short text: its title, its texts, its fields and the tags that are not
 * the Implementer's. Its state and who has it are for `readTarget` to judge, its comments for `heardOf`.
 */
export const contentOf = (
  item: Pick<ItemDetails, 'title' | 'headline' | 'texts' | 'other'>,
): string => {
  const tags = (value: string) =>
    value
      .split(/[;,]/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t !== '' && !t.startsWith('implementer-'))
      .sort();
  return createHash('sha256')
    .update(
      JSON.stringify([
        item.title,
        item.texts.map((t) => [t.label, t.text]),
        item.headline.flatMap(({ label, value }) =>
          ['Title', 'State', 'Assigned to'].includes(label)
            ? []
            : label === 'Tags' || label === 'Labels'
              ? tags(value).map((t) => ['tag', t])
              : [[label, value]],
        ),
        item.other.flatMap(({ name, value }) =>
          MOVES.test(name) ? [] : [[name, value]],
        ),
      ]),
    )
    .digest('hex')
    .slice(0, 16);
};

/**
 * Whether the item is as a check that came to clear left it. At the same revision nobody touched it; at another one it
 * is what a person can change of it that counts, for the bot's own tags move an item too. And people said the same.
 */
export async function isAsChecked(
  d: Pick<ImplementLookDeps, 'tracker'>,
  place: string,
  item: BotItem,
  run: Pick<BotRun, 'implement'>,
): Promise<boolean> {
  const given = run.implement?.given;
  if (given?.rev === undefined) return false;
  const key = botItemKey(place, item.repo, item.id);
  if (
    given.rev !== item.rev &&
    (given.content === undefined ||
      contentOf(await d.tracker.items.details(key)) !== given.content)
  )
    return false;
  // An edited comment need not move the item.
  const comments = await d.tracker.items.comments(key, { strict: true });
  return heardOf(comments) === given.comments;
}

/**
 * Whether anyone can see it. For an item GitHub decides that by its repository, Azure DevOps by its project (`place`).
 * Null when the tracker does not say, or does not find it.
 */
const publicOf = (
  d: Pick<ImplementLookDeps, 'tracker'>,
  place: string,
  name = place,
): Promise<boolean | null> =>
  d.tracker.repos.isPublic(place, name).catch((e: unknown) => {
    // Renamed, gone or not for this sign-in: asking again gives the same answer until a person acts.
    if (e instanceof TrackerError && e.kind === 'not-found') return null;
    throw e;
  });

/**
 * Why the bot does not look at all, as its page says it; null when it may. A run, a try and a post ask too, with the
 * item they are about (`at`): what anyone can write must not reach the agent, nor its questions what anyone can read.
 *
 * `builds`: a build may follow, or begins now. Then the setup commands need a yes too: without one no task can be set
 * up, so the check would be paid for nothing.
 */
export async function lookBlocked(
  d: ImplementLookDeps,
  at?: { place: string; repo: string | null },
  builds?: { bot?: BotPage },
): Promise<string | null> {
  if (!d.brain) return 'The project has no brain yet.';
  const repos = await d.workRepositories();
  const missing = repos.filter((r) => !r.here).map((r) => r.name);
  if (missing.length > 0) {
    const [are, them] = missing.length > 1 ? ['are', 'them'] : ['is', 'it'];
    return `${missing.join(', ')} ${are} not on this computer. Fetch ${them} in the Project view.`;
  }
  if (repos.length === 0) return 'The project has no repository to work in.';
  const home = at && (at.repo ?? at.place);
  const isAsked = repos.some(
    (r) => r.place.toLowerCase() === home?.toLowerCase(),
  );
  const all =
    home && !isAsked ? [...repos, { place: home, name: home }] : repos;
  return (
    (await publicBlocked(d, all)) ??
    (builds ? await setupBlocked(d, repos, builds.bot) : null)
  );
}

/** That the setup commands of a repository wait for a yes on this computer, and where it is given; null when none do. */
async function setupBlocked(
  d: Pick<ImplementLookDeps, 'setupWaits'>,
  repos: WorkRepository[],
  bot?: BotPage,
): Promise<string | null> {
  for (const r of repos)
    if (await d.setupWaits?.(r, bot))
      return `The setup commands of ${r.name} wait for your yes on this computer. Read and accept them in the settings of ${r.name}.`;
  return null;
}

/** Why a bot may not work with these repositories, by the first that is public or may be; null when it may. */
async function publicBlocked(
  d: Pick<ImplementLookDeps, 'tracker'>,
  repos: { name: string; place: string }[],
): Promise<string | null> {
  for (const r of repos) {
    const isPublic = await publicOf(d, r.place, r.name);
    if (isPublic === true)
      return `${r.name} is public, so anyone could give this bot work. It does not run here.`;
    // Only a known no will do: what follows runs commands on the word of whoever wrote the item.
    if (isPublic !== false)
      return `Shellie cannot tell whether ${r.name} is public, so this bot does not run here.`;
  }
  return null;
}

/** Where repositories on this computer are in the tracker, `place` as in `WorkRepository`. */
export type RepositoryPlaces = {
  placesOf: (
    repos: Pick<Repo, 'name' | 'path'>[],
  ) => Promise<RepositoryPlace[]>;
};
/** `identity`: the `remoteIdentity` of the repository's `origin`; null when it could not be read. */
export type RepositoryPlace = {
  name: string;
  place: string;
  identity: string | null;
  /** `unusualPort` of that address: another port can be another server. */
  port?: string | null;
};

/**
 * Why a bot may not work in this task, or push it: by all its repositories, also those that joined after the item was
 * checked. Null when each is known to be private.
 */
export async function taskBlocked(
  d: Pick<ImplementLookDeps, 'tracker'> & RepositoryPlaces,
  known: Repo[],
  task: Task,
): Promise<string | null> {
  return (await taskAsked(d, known, task)).blocked;
}

/** `taskBlocked`, with the repositories as they were asked about, by their id in Shellie. */
export async function taskAsked(
  d: Pick<ImplementLookDeps, 'tracker'> & RepositoryPlaces,
  known: Repo[],
  task: Task,
): Promise<{ blocked: string | null; asked: Map<string, RepositoryPlace> }> {
  const ids = [...new Set(activeWorkspaces(task).map((w) => w.repoId))];
  const repos = known.filter((r) => ids.includes(r.id));
  if (repos.length < ids.length)
    return {
      blocked:
        'A repository of the task is gone from Shellie, so Shellie cannot tell who can see it.',
      asked: new Map(),
    };
  const places = await d.placesOf(repos);
  return {
    blocked: await publicBlocked(d, places),
    asked: new Map(repos.map((r, n) => [r.id, places[n]])),
  };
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
  const isPublic = await publicOf(d, place);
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
  const note =
    (await lookBlocked(d, undefined, { bot: o.bot })) ??
    (await projectBlocked(d, o.place));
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
  const isClear = (i: BotItem) => hasTag(i.tags, IMPLEMENTER_MARKS.clear);
  // An item picked here may be older than the bot, so the lists of those start at the beginning and are cut back.
  const askedSince = o.pickedHere.size > 0 ? EVER : since;
  const inReach = (i: BotItem) =>
    isPicked(i) || Date.parse(i.createdDate) >= Date.parse(since);
  // Asked for on their own, so that no number of other items can push an answered one out of the list. Without
  // Triage's tags: a picked item need not have them.
  const asked =
    // A practising bot takes only answers to what was posted here.
    o.bot.shadow && o.postedHere.size === 0
      ? []
      : await tagged([IMPLEMENTER_MARKS.asked], [], askedSince, o.skip);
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
    // One that was being checked again before its build is among the clear ones (`lookCleared`).
    d.cleared && isClear(i)
      ? false
      : isAsked(i)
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
  /** By type, for this look: a request each on Azure DevOps, and the same for every item of a type. */
  const states = new Map<string, ReturnType<ItemsPart['typeStates']>>();
  const statesOf: ItemsPart['typeStates'] = (place, type) => {
    const known = states.get(type) ?? d.tracker.items.typeStates(place, type);
    states.set(type, known);
    return known;
  };
  const isHomePrivate = async (item: BotItem): Promise<boolean> => {
    const home = item.repo ?? o.place;
    const known = isPrivate.get(home) ?? (await publicOf(d, home)) === false;
    isPrivate.set(home, known);
    return known;
  };
  const found: BotFound[] = [];
  // An answer goes first, and before new items the one clear item a build can begin with now.
  let cleared =
    d.cleared && !o.bot.shadow && d.cleared.free(o.bot) ? d.cleared : null;
  for (const item of items) {
    if (cleared && !isAsked(item)) {
      found.push(
        ...(await lookCleared(d, o, cleared, isHomePrivate, statesOf)),
      );
      cleared = null;
    }
    if (found.length === FOUND_MAX) break;
    const key = keyOf(item);
    if (o.seen.get(key) === item.rev) continue;
    const live = o.bot.shadow === true && isAsked(item);
    if (live && !o.postedHere.has(key)) continue;
    // An item anyone could have written. Not kept in `seen`: its repository can become private.
    if (!(await isHomePrivate(item))) continue;
    const judged = await judge(
      d,
      o.place,
      item,
      isPicked(item),
      false,
      [],
      statesOf,
    );
    if (judged === 'changed') o.seen.set(key, item.rev);
    if (typeof judged === 'string') continue;
    found.push({
      itemId: item.id,
      takeOver: hasTag(item.tags, IMPLEMENTER_TAGS.claim),
      ...withRepo(item.repo),
      ...(live ? { live: true as const } : {}),
    });
  }
  if (cleared && found.length < FOUND_MAX)
    found.push(...(await lookCleared(d, o, cleared, isHomePrivate, statesOf)));
  return { found };
}

/**
 * The first item that was found clear before and is still the bot's to take: bugs first, then the oldest. It is built
 * from its check when that was done here and the item is as it was then; else it is checked again first.
 */
async function lookCleared(
  d: ImplementLookDeps,
  o: Pick<Parameters<typeof lookTriaged>[1], 'place' | 'bot' | 'skip' | 'seen'>,
  cleared: NonNullable<ImplementLookDeps['cleared']>,
  isHomePrivate: (item: BotItem) => Promise<boolean>,
  statesOf: ItemsPart['typeStates'],
): Promise<BotFound[]> {
  const { clear } = IMPLEMENTER_MARKS;
  const tagged = await d.tracker.marks.taggedItems(
    o.place,
    {
      all: [clear],
      none: DONE_WITH.filter((t) => t !== clear),
      createdSince: EVER,
    },
    o.skip,
  );
  for (const item of tagged.sort(bugsFirst)) {
    const key = jobKey({ repo: item.repo, itemId: item.id });
    const run = cleared.run(key);
    // What a person gave it here may be older than the bot, and of any size.
    const picked = run?.implement?.picked === true;
    if (!picked && Date.parse(item.createdDate) < Date.parse(o.bot.since))
      continue;
    if (o.seen.get(key) === item.rev || !(await isHomePrivate(item))) continue;
    const judged = await judge(
      d,
      o.place,
      item,
      picked,
      false,
      [clear],
      statesOf,
    );
    if (judged === 'changed') o.seen.set(key, item.rev);
    if (typeof judged === 'string') continue;
    const takeOver = hasTag(item.tags, IMPLEMENTER_TAGS.claim);
    const holds =
      run && !takeOver && (await isAsChecked(d, o.place, item, run));
    // It would stand before the items of other repositories at every look. One that somebody changed is checked again.
    const home = run?.implement?.repositories[0];
    if (holds && home !== undefined && (await cleared.rests?.(home))) continue;
    return [
      {
        itemId: item.id,
        takeOver,
        ...withRepo(item.repo),
        cleared: { run: holds ? run.id : null },
      },
    ];
  }
  return [];
}
