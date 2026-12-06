import fs from 'node:fs/promises';
import path from 'node:path';
import { isTriageComment } from '../../../shared/botComment';
import type { KeeperFile } from '../../../shared/botKeeper';
import { KEEPER_OPS } from '../../../shared/botTags';
import type { WorkItemDetails } from '../../../shared/types';
import type { BotItem, ItemPullRequest } from '../../services/AdoClient';
import type { Tracker } from '../../trackers/Tracker';
import type { BotRun } from '../BotStore';
import { BotCallFailed } from '../opencodeBot';
import type { RunFolder } from '../prepare';
import { readReport, reportSaid } from '../report';
import {
  end,
  ITEM_FAILURES,
  ItemFailure,
  newRun,
  release,
  RUN_TIMEOUT_MS,
  SetupFailure,
  setupReason,
  STOPPED,
  takeItem,
  writeTags,
  WRONG_MODEL,
  type TriageDeps,
  type TriageJob,
  type TriageResult,
} from '../triage';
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

type KeeperTracker = Pick<
  Tracker,
  | 'itemForBot'
  | 'updateItemTags'
  | 'itemComments'
  | 'itemDetails'
  | 'recentItems'
  | 'itemPullRequests'
  | 'keeperCandidates'
  | 'staleKeeperClaims'
>;

export type KeeperDeps = Pick<
  TriageDeps,
  | 'store'
  | 'call'
  | 'usage'
  | 'wait'
  | 'random'
  | 'now'
  | 'newId'
  | 'claimToken'
  | 'onLine'
> & {
  tracker: KeeperTracker;
  prepare: (o: {
    item: WorkItemDetails;
    itemId: number;
    recent: BotItem[];
    prs: ItemPullRequest[];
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
const recordedOf = (file: KeeperFile) =>
  new Set(Object.keys(file.prs).map(Number));

/** Whether the item has something to read, as Azure DevOps and the brain's record have it now. */
async function sift(
  d: { tracker: Pick<Tracker, 'itemPullRequests' | 'itemComments'> },
  adoProject: string,
  itemId: number,
  recorded: ReadonlySet<number>,
) {
  const [prs, comments] = await Promise.all([
    d.tracker.itemPullRequests(adoProject, itemId),
    // Strict: a read that failed must never pass for "nobody said anything".
    d.tracker.itemComments(adoProject, itemId, { strict: true }),
  ]);
  return { found: qualifies(prs, discussionOf(comments), recorded), comments };
}

const minute = (isoTime: string) => Math.floor(Date.parse(isoTime) / 60_000);

/**
 * The closed items to run, oldest closed first. An item that qualifies on nothing is passed over and remembered on
 * this computer only: nothing is written to it. `mark` moves up over the passed items at the head of the list, so
 * what is remembered stays small; an item that waits for its run (or is left for an hour) holds the mark where it is.
 */
export async function lookClosed(
  d: {
    tracker: Pick<
      Tracker,
      | 'keeperCandidates'
      | 'staleKeeperClaims'
      | 'itemPullRequests'
      | 'itemComments'
    >;
    store: Pick<TriageDeps['store'], 'keeperPassed' | 'setKeeperPassed'>;
    brain: Pick<KeeperDeps['brain'], 'read'>;
  },
  o: {
    project: string;
    adoProject: string;
    /** The bot's `since`. */
    since: string;
    /** Items this computer leaves for now. */
    skip: number[];
    staleBefore: string;
  },
): Promise<{ itemId: number; takeOver: boolean }[]> {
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
  const fresh = await d.tracker.keeperCandidates(
    o.adoProject,
    since,
    Object.keys(kept.passed).map(Number),
  );
  const recorded = recordedOf(await d.brain.read());
  const passed = { ...kept.passed };
  let mark = kept.mark;
  let held = false;
  const queue: { itemId: number; takeOver: boolean }[] = [];
  for (const item of fresh) {
    if (o.skip.includes(item.id)) {
      held = true;
      continue;
    }
    const { found } = await sift(d, o.adoProject, item.id, recorded);
    if (found) {
      held = true;
      queue.push({ itemId: item.id, takeOver: false });
    } else if (item.closedDate) {
      passed[String(item.id)] = item.closedDate;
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
  const stale = await d.tracker.staleKeeperClaims(
    o.adoProject,
    o.since,
    o.staleBefore,
  );
  return [
    ...queue,
    ...stale
      .filter((i) => !o.skip.includes(i.id))
      .map((i) => ({ itemId: i.id, takeOver: true })),
  ];
}

type Made = {
  keeper: NonNullable<BotRun['keeper']>;
  sessionId: string | null;
  notes: string[];
};

/** Everything between the claim and the done tag. Nothing here writes to Azure DevOps. */
async function work(
  d: KeeperDeps,
  o: TriageJob,
  run: { id: string; itemTitle: string },
): Promise<Made> {
  const { found, comments } = await sift(
    d,
    o.adoProject,
    o.itemId,
    recordedOf(await d.brain.read()),
  );
  // Another item's run read its pull requests since the look: no model runs for nothing.
  if (!found)
    return {
      keeper: { result: 'skipped', ref: null },
      sessionId: null,
      notes: [NOTHING_LEFT],
    };
  const [item, recent] = await Promise.all([
    d.tracker.itemDetails(o.itemId),
    d.tracker.recentItems(o.adoProject, RECENT_ITEMS),
  ]);
  const folder = await d.prepare({
    item,
    itemId: o.itemId,
    recent,
    prs: found.prs,
    signal: o.signal,
  });
  // Read before the agent starts: what it could do to the folder never becomes evidence.
  const asRead = await fs
    .readFile(path.join(folder.work, 'item.md'), 'utf8')
    .catch(() => '');
  let said: unknown = null;
  const called = await d.call({
    runId: run.id,
    model: o.model,
    work: folder.work,
    out: folder.out,
    prompt: keeperPrompt({
      job: o.bot.job,
      out: folder.out,
      repos: folder.repos,
      prs: folder.prs,
    }),
    timeoutMs: RUN_TIMEOUT_MS,
    signal: o.signal,
    onLine: (line: string) => {
      said = reportSaid(line, (r) => 'result' in r) ?? said;
      d.onLine?.(run.id, line);
    },
  });
  await d.store.finish(o.project, run.id, { sessionId: called.sessionId });
  if (called.others.length > 0) throw new SetupFailure(WRONG_MODEL);
  const written = await readReport(folder.out);
  const report = checkKeeperReport(written ?? said, {
    page: folder.pageText,
    prs: folder.prs,
    fileLines: folder.fileLines,
    // A quote is looked for in the comments first, so it can carry who said it, then in the item as the agent read it.
    item: [
      // A bot's comment is posted in a person's name: its words are not that person's.
      ...comments
        .filter((c) => !isTriageComment(c.text))
        .map((c) => ({ by: c.author, text: c.text })),
      { by: null, text: asRead },
    ],
  });
  if ('failed' in report)
    throw new ItemFailure(`The bot handed back ${report.failed}`);
  // Stop, sleep or quit: nothing of this run goes into the brain.
  if (o.signal.aborted) throw new BotCallFailed('stopped');
  const notes = [...folder.notes];
  if (written === null)
    notes.push('The bot said its report instead of writing the file');
  const at = iso(d.now());
  const mine = {
    id: d.newId(),
    itemId: o.itemId,
    itemTitle: run.itemTitle,
    by: d.person,
    at,
  };
  const noted = { itemId: o.itemId, prs: folder.prs, at };
  if (report.result === 'nothing') {
    await d.brain.note({ ...noted, proposal: null });
    return {
      keeper: { result: 'nothing', ref: null },
      sessionId: called.sessionId,
      notes,
    };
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
    return {
      keeper: { result: 'question', ref: mine.id },
      sessionId: called.sessionId,
      notes,
    };
  }
  if (report.dropped > 0)
    notes.push(
      `${report.dropped} ${report.dropped === 1 ? 'line of evidence was' : 'lines of evidence were'} left out: they pointed at something that is not there`,
    );
  const stored = await d.brain.note({
    ...noted,
    proposal: {
      ...mine,
      prs: folder.prs,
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
  if (stored === 'duplicate')
    notes.push('Its proposal was already waiting, from another run');
  return {
    keeper:
      stored === 'duplicate'
        ? { result: 'duplicate', ref: null }
        : { result: 'proposal', ref: mine.id },
    sessionId: called.sessionId,
    notes,
  };
}

export async function keeperItem(
  d: KeeperDeps,
  o: TriageJob,
): Promise<TriageResult> {
  const taken = await takeItem(d, o, KEEPER_OPS);
  if (taken === 'stopped') return { outcome: 'stopped', runId: null };
  if (taken === null) return { outcome: 'lost-claim', runId: null };
  const { item, ownRev } = taken;
  const target = { adoProject: o.adoProject, itemId: o.itemId };
  const run: BotRun = { ...newRun(d, o, item), claimRev: ownRev };
  await d.store.start(o.project, run);
  /** Once the brain has the run's result, the item is finished whatever happens next. */
  let noted = false;
  try {
    const made = await work(d, o, run);
    noted = true;
    await writeTags(d, target, KEEPER_OPS.withDone);
    await end(d, o, run, {
      outcome: 'posted',
      posted: true,
      keeper: made.keeper,
      sessionId: made.sessionId,
      notes: made.notes,
    });
    await d.store.clearItem(o.project, o.itemId);
    return { outcome: 'posted', runId: run.id };
  } catch (e) {
    if (
      !noted &&
      (o.signal.aborted ||
        (e instanceof BotCallFailed && e.reason === 'stopped'))
    ) {
      await release(d, target, false, ownRev, KEEPER_OPS);
      await end(d, o, run, { outcome: 'stopped', reason: STOPPED });
      return { outcome: 'stopped', runId: run.id };
    }
    const setup = setupReason(e);
    if (
      setup !== null ||
      noted ||
      !(e instanceof ItemFailure || e instanceof BotCallFailed)
    ) {
      const reason = setup ?? (e instanceof Error ? e.message : String(e));
      await release(d, target, false, ownRev, KEEPER_OPS);
      await end(d, o, run, { outcome: 'failed', reason });
      return { outcome: 'failed', kind: 'setup', reason, runId: run.id };
    }
    const reason = e.message;
    const count = await d.store.itemFailed(o.project, o.itemId);
    await release(d, target, count >= ITEM_FAILURES, ownRev, KEEPER_OPS);
    await end(d, o, run, { outcome: 'failed', reason });
    return { outcome: 'failed', kind: 'item', reason, runId: run.id };
  }
}
