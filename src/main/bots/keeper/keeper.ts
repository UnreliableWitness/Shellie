import fs from 'node:fs/promises';
import path from 'node:path';
import { isTriageComment } from '../../../shared/botComment';
import { keeperPrKey, type KeeperFile } from '../../../shared/botKeeper';
import { KEEPER_OPS } from '../../../shared/botTags';
import type { ItemDetails } from '../../../shared/tracker';
import {
  botItemKey,
  jobKey,
  withRepo,
  type BotFound,
  type BotItem,
  type ItemPullRequest,
} from '../../../shared/botTracker';
import type { ItemsPart, MarksPart } from '../../trackers/Tracker';
import type { BotRun } from '../BotStore';
import type { RunFolder } from '../prepare';
import {
  ItemFailure,
  runBot,
  tryBot,
  type BotJob,
  type BotPath,
  type BotResult,
  type RunDeps,
} from '../run/driver';
import { itemLock, writeTags } from '../run/itemLock';
import { keeperPrompt } from './prompt';
import { discussionOf, qualifies } from './qualify';
import { checkKeeperReport } from './report';
import type { noteRun } from './store';

/**
 * The Brain keeper: when a work item is closed, it reads the item and its merged pull requests against the brain
 * and proposes what the brain should learn. It never changes the brain: a proposal waits for a person.
 *
 *   look     closed items, oldest first; one with no merged pull request left to read and no real discussion is
 *            passed over on this computer and never touched in Azure DevOps
 *   claim    as Triage's, under the keeper's own tags
 *   run      read-only agent in a folder with the item, its pull requests, the brain and the code
 *   check    the page, the passage and every line of evidence must be there
 *   note     the pull requests read, and the proposal or question, go into the brain's keeper file
 *   done     `brain-checked` on the item, whatever the result: one check per item
 */
const RECENT_ITEMS = 200;
export const NOTHING_LEFT =
  'Nothing was left to read: its pull requests were read for another item';

type KeeperTracker = {
  items: Pick<
    ItemsPart,
    'forBot' | 'comments' | 'details' | 'recent' | 'pullRequests'
  >;
  marks: Pick<
    MarksPart,
    'updateItemTags' | 'keeperCandidates' | 'staleKeeperClaims'
  >;
};

export type KeeperDeps = RunDeps & {
  /** Six hex characters no other claim has; random when left out. */
  claimToken?: () => string;
  tracker: KeeperTracker;
  prepare: (o: {
    item: ItemDetails;
    itemId: number;
    recent: BotItem[];
    prs: ItemPullRequest[];
    /** The pull requests are numbered per repository (GitHub). */
    prsByRepo?: boolean;
    signal: AbortSignal;
  }) => Promise<RunFolder>;
  /** The keeper's file in the project's brain. */
  brain: {
    read: () => Promise<KeeperFile>;
    note: (o: Parameters<typeof noteRun>[2]) => ReturnType<typeof noteRun>;
  };
  /** The colleague whose computer this is, as a proposal names them. */
  person: string;
};

const iso = (ms: number) => new Date(ms).toISOString();
const recordedOf = (file: KeeperFile) => new Set(Object.keys(file.prs));

/** Whether the item has something to read, as Azure DevOps and the brain's record have it now. */
async function sift(
  d: {
    tracker: { items: Pick<ItemsPart, 'pullRequests' | 'comments'> };
  },
  place: string,
  item: { id: number; repo: string | null },
  recorded: ReadonlySet<string>,
) {
  const [prs, comments] = await Promise.all([
    d.tracker.items.pullRequests(place, item.id, item.repo),
    // Strict: a read that failed must never pass for "nobody said anything".
    d.tracker.items.comments(botItemKey(place, item.repo, item.id), {
      strict: true,
    }),
  ]);
  // An item with a repository is a GitHub issue: its pull requests are numbered per repository too.
  return {
    found: qualifies(prs, discussionOf(comments), recorded, item.repo !== null),
    comments,
  };
}

const minute = (isoTime: string) => Math.floor(Date.parse(isoTime) / 60_000);

/**
 * The closed items to run, oldest closed first. An item that qualifies on nothing is passed over and remembered on
 * this computer only: nothing is written to it. `mark` moves up over the passed items at the head of the list, so
 * what is remembered stays small; an item that waits for its run (or is left for an hour) holds the mark where it is.
 */
export async function lookClosed(
  d: {
    tracker: {
      marks: Pick<MarksPart, 'keeperCandidates' | 'staleKeeperClaims'>;
      items: Pick<ItemsPart, 'pullRequests' | 'comments'>;
    };
    store: Pick<RunDeps['store'], 'keeperPassed' | 'setKeeperPassed'>;
    brain: Pick<KeeperDeps['brain'], 'read'>;
  },
  o: {
    project: string;
    place: string;
    /** The bot's `since`. */
    since: string;
    /** Items (`jobKey`) this computer leaves for now. */
    skip: string[];
    staleBefore: string;
  },
): Promise<BotFound[]> {
  const stored = d.store.keeperPassed(o.project);
  // The team moved the bot's date back: what was passed under the later date says nothing about the earlier items.
  const kept: { mark: string | null; passed: Record<string, string> } =
    stored.since !== undefined && Date.parse(o.since) < Date.parse(stored.since)
      ? { mark: null, passed: {} }
      : stored;
  const since =
    kept.mark !== null && Date.parse(kept.mark) > Date.parse(o.since)
      ? kept.mark
      : o.since;
  const fresh = await d.tracker.marks.keeperCandidates(
    o.place,
    since,
    Object.keys(kept.passed),
  );
  const recorded = recordedOf(await d.brain.read());
  const passed = { ...kept.passed };
  let mark = kept.mark;
  let held = false;
  const queue: BotFound[] = [];
  for (const item of fresh) {
    const key = jobKey({ repo: item.repo, itemId: item.id });
    if (o.skip.includes(key)) {
      held = true;
      continue;
    }
    const { found } = await sift(d, o.place, item, recorded);
    if (found) {
      held = true;
      queue.push({ itemId: item.id, takeOver: false, ...withRepo(item.repo) });
    } else if (item.closedDate) {
      passed[key] = item.closedDate;
      if (!held) mark = item.closedDate;
    }
  }
  // Azure DevOps answers a look to the minute: what was passed in the mark's own minute is asked for again.
  const from = mark === null ? null : minute(mark);
  const left = Object.fromEntries(
    Object.entries(passed).filter(
      ([, closed]) => from === null || minute(closed) >= from,
    ),
  );
  if (
    mark !== stored.mark ||
    stored.since !== o.since ||
    Object.keys(left).length !== Object.keys(stored.passed).length
  )
    await d.store.setKeeperPassed(o.project, {
      mark,
      passed: left,
      since: o.since,
    });
  const stale = await d.tracker.marks.staleKeeperClaims(
    o.place,
    o.since,
    o.staleBefore,
  );
  return [
    ...queue,
    ...stale
      .filter((i) => !o.skip.includes(jobKey({ repo: i.repo, itemId: i.id })))
      .map((i) => ({ itemId: i.id, takeOver: true, ...withRepo(i.repo) })),
  ];
}

type Folder = RunFolder & {
  /** The item as the agent was given it, read before the agent starts. */
  asRead: string;
  /** The keys the brain's record keeps the pull requests read under (`keeperPrKey`). */
  prKeys: string[];
  comments: Awaited<ReturnType<ItemsPart['comments']>>;
};
type Made = {
  /** Null: nothing was left to read, and no model ran. */
  report: Extract<
    ReturnType<typeof checkKeeperReport>,
    { result: string }
  > | null;
  prs: number[];
  /** The keys the brain's record keeps them under (`keeperPrKey`). */
  prKeys: string[];
  notes: string[];
};

/** What a keeper in shadow would have proposed or asked, for the person who reads its run. Never in the brain. */
export function shadowWords(report: NonNullable<Made['report']>): string {
  if (report.result === 'nothing')
    return 'The brain already says what this work item decided. Nothing to propose.';
  if (report.result === 'question')
    return `**A question for a person**\n\n${report.question}`;
  return [
    `**A change to ${report.page}${report.section ? `, ${report.section}` : ''}**`,
    report.after,
    `Why: ${report.why}`,
  ].join('\n\n');
}

function keeperPath(
  d: KeeperDeps,
  place: string,
  /** A shadow run keeps what it would have proposed on the run; a real one keeps it in the brain. */
  shadow = false,
): BotPath<BotItem, Folder, Made> {
  const at = (item: BotItem) => ({ place, itemId: item.id, repo: item.repo });
  return {
    find: (o) => d.tracker.items.forBot(o.place, o.itemId, o.repo),
    gone: 'The work item is gone',
    lock: itemLock(d, place, KEEPER_OPS),
    about: (item) => ({ title: item.title }),
    async prepare(item, job) {
      const { found, comments } = await sift(
        d,
        place,
        item,
        recordedOf(await d.brain.read()),
      );
      // Another item's run read its pull requests since the look: no model runs for nothing.
      if (!found)
        return {
          made: { report: null, prs: [], prKeys: [], notes: [NOTHING_LEFT] },
        };
      const [details, recent] = await Promise.all([
        d.tracker.items.details(botItemKey(place, item.repo, item.id)),
        d.tracker.items.recent(place, RECENT_ITEMS),
      ]);
      const folder = await d.prepare({
        item: details,
        itemId: item.id,
        recent,
        prs: found.prs,
        ...(item.repo !== null ? { prsByRepo: true } : {}),
        signal: job.signal,
      });
      // Read before the agent starts: what it could do to the folder never becomes evidence.
      const asRead = await fs
        .readFile(path.join(folder.work, 'item.md'), 'utf8')
        .catch(() => '');
      const prKeys = found.prs.map((p) => keeperPrKey(p, item.repo !== null));
      return { folder: { ...folder, asRead, comments, prKeys } };
    },
    prompt: (folder, _item, job) =>
      keeperPrompt({
        job: job.bot.job,
        out: folder.out,
        repos: folder.repos,
        prFiles: folder.prFiles,
        brain: folder.brain,
      }),
    isReport: (r) => 'result' in r,
    async decide(written, folder) {
      const report = checkKeeperReport(written, {
        page: folder.pageText,
        prs: folder.prs,
        fileLines: folder.fileLines,
        // A quote is looked for in the comments first, so it can carry who said it, then in the item as the agent read it.
        item: [
          // A bot's comment is posted in a person's name: its words are not that person's.
          ...folder.comments
            .filter((c) => !isTriageComment(c.text))
            .map((c) => ({ by: c.author, text: c.text })),
          { by: null, text: folder.asRead },
        ],
      });
      if ('failed' in report)
        throw new ItemFailure(`The bot handed back ${report.failed}`);
      return {
        report,
        prs: folder.prs,
        prKeys: folder.prKeys,
        notes:
          report.result === 'proposal' && report.dropped > 0
            ? [
                `${report.dropped} ${report.dropped === 1 ? 'line of evidence was' : 'lines of evidence were'} left out: they pointed at something that is not there`,
              ]
            : [],
      };
    },
    // What it came to, before the post says where it went (a duplicate, the proposal's id).
    record: (made) => ({
      keeper: { result: made.report?.result ?? 'skipped', ref: null },
      ...(shadow && made.report ? { comment: shadowWords(made.report) } : {}),
    }),
    // The pull requests read and the proposal or question go into the brain's keeper file, then `brain-checked` on
    // the item, whatever the result: one check per item.
    async post(item, made, wrote) {
      const keeper = await note(d, item, made);
      // Once the brain has the run's result, the item is finished whatever happens next.
      wrote();
      await writeTags(d, at(item), KEEPER_OPS.withDone);
      return {
        record: { keeper: keeper.keeper },
        notes: keeper.duplicate
          ? ['Its proposal was already waiting, from another run']
          : [],
      };
    },
  };
}

/** What the brain's keeper file gets from a run. Never written on an item. */
async function note(
  d: KeeperDeps,
  item: BotItem,
  made: Made,
): Promise<{ keeper: NonNullable<BotRun['keeper']>; duplicate?: boolean }> {
  const { report } = made;
  if (report === null) return { keeper: { result: 'skipped', ref: null } };
  const at = iso(d.now());
  const mine = {
    id: d.newId(),
    itemId: item.id,
    ...withRepo(item.repo),
    itemTitle: item.title,
    by: d.person,
    at,
  };
  const noted = {
    itemId: item.id,
    prs: made.prs,
    // Azure DevOps keys stay the numbers they were.
    ...(item.repo !== null ? { prKeys: made.prKeys } : {}),
    at,
  };
  if (report.result === 'nothing') {
    await d.brain.note({ ...noted, proposal: null });
    return { keeper: { result: 'nothing', ref: null } };
  }
  if (report.result === 'question') {
    await d.brain.note({
      ...noted,
      proposal: null,
      question: {
        ...mine,
        question: report.question,
        state: 'open',
        answered: null,
      },
    });
    return { keeper: { result: 'question', ref: mine.id } };
  }
  const stored = await d.brain.note({
    ...noted,
    proposal: {
      ...mine,
      prs: made.prs,
      page: report.page,
      section: report.section,
      before: report.before,
      after: report.after,
      why: report.why,
      evidence: report.evidence,
      state: 'open',
      answered: null,
    },
  });
  return stored === 'duplicate'
    ? { keeper: { result: 'duplicate', ref: null }, duplicate: true }
    : { keeper: { result: 'proposal', ref: mine.id } };
}

export const keeperItem = (d: KeeperDeps, o: BotJob): Promise<BotResult> =>
  runBot(d, keeperPath(d, o.place), o);

/** A keeper in shadow: it reads the closed item as a run would and proposes nothing to the brain. */
export const shadowKeeper = (d: KeeperDeps, o: BotJob): Promise<BotResult> =>
  tryBot(d, keeperPath(d, o.place, true), { ...o, shadow: true });
