import { renderComment, triageOfComment } from '../../shared/botComment';
import {
  BOT_TAGS,
  hasTag,
  TRIAGE_OPS,
  withTriage,
  type BotRisk,
  type BotSize,
  type TagOps,
} from '../../shared/botTags';
import type { WorkItemDetails } from '../../shared/types';
import type { BotItem } from '../services/AdoClient';
import type { Tracker } from '../trackers/Tracker';
import type { RunFolder } from './prepare';
import { triagePrompt } from './prompt';
import { checkReport, type CheckedReport } from './report';
import {
  ItemFailure,
  postTried,
  runBot,
  tryBot,
  type BotJob,
  type BotPath,
  type BotResult,
  type RunDeps,
  type Where,
} from './run/driver';
import { itemLock, writeTags, type Claims } from './run/itemLock';

export {
  DRAFT_NOT_POSTED,
  end,
  ItemFailure,
  newRun,
  RUN_TIMEOUT_MS,
  SetupFailure,
  setupReason,
  STOPPED,
  WRONG_MODEL,
} from './run/driver';
export {
  CLAIM_JITTER_MS,
  claimTags as claim,
  ITEM_FAILURES,
  release,
  releaseOwnClaims,
  STALE_CLAIM_MS,
  writeTags,
  type Claims,
} from './run/itemLock';

/**
 * Triage: one comment and a size and risk on each new work item. Its run is the driver's (`run/driver.ts`):
 *
 *   claim    `triaging` behind the item's revision (`run/itemLock.ts`)
 *   run      read-only agent in a folder made for the item; it hands back a report
 *   check    every line of the report must point at something that is there
 *   post     one comment Shellie writes, then `triaged`, size and risk behind the revision as it is then
 *
 * A comment that is already there (a computer was lost between comment and tags) is never repeated: only the tags
 * are finished, from that comment. The second failure of an item on this computer leaves `triage-failed`, and no
 * computer takes it until a person asks.
 */
export const RECENT_ITEMS = 200;

export type TriageDeps = RunDeps & {
  tracker: Pick<
    Tracker,
    | 'itemForBot'
    | 'updateItemTags'
    | 'addItemComment'
    | 'itemComments'
    | 'itemDetails'
    | 'recentItems'
  >;
  /** Makes the run folder for the item (bound to the project's brain and repos). */
  prepare: (o: {
    item: WorkItemDetails;
    itemId: number;
    recent: BotItem[];
    signal: AbortSignal;
  }) => Promise<RunFolder>;
  workItemUrl: (id: number) => string;
  /** Six hex characters no other claim has; random when left out. */
  claimToken?: () => string;
};
export type TriageJob = BotJob;
export type TriageResult = BotResult;

type Made = { report: CheckedReport; comment: string; notes: string[] };

async function existingTriage(
  d: Pick<TriageDeps, 'tracker'>,
  o: Where,
): Promise<{ comment: string; size: BotSize; risk: BotRisk } | null> {
  // Strict: a read that failed must never pass for "no comment yet".
  const comments = await d.tracker.itemComments(o.adoProject, o.itemId, {
    strict: true,
  });
  for (const c of [...comments].reverse()) {
    const found = triageOfComment(c.text);
    if (found) return { comment: c.text, ...found };
  }
  return null;
}

/**
 * The bot's path through the driver. `adoProject` is the project every target is in. Also the shape the other work
 * item bots take their item, its lock and its folder from.
 */
function triagePath(
  d: TriageDeps,
  adoProject: string,
): BotPath<BotItem, RunFolder, Made> {
  const at = (item: BotItem) => ({ adoProject, itemId: item.id });
  return {
    find: (o) => d.tracker.itemForBot(o.adoProject, o.itemId),
    gone: 'The work item is gone',
    lock: itemLock(d, adoProject, TRIAGE_OPS),
    about: (item) => ({ title: item.title }),
    async already(item) {
      const there = await existingTriage(d, at(item));
      if (!there) return null;
      await writeTags(d, at(item), (tags) => withTriage(tags, there));
      return {
        comment: there.comment,
        notes: ['The comment was already there; only the tags were finished'],
      };
    },
    async prepare(item, job) {
      const [details, recent] = await Promise.all([
        d.tracker.itemDetails(item.id),
        d.tracker.recentItems(adoProject, RECENT_ITEMS),
      ]);
      return {
        folder: await d.prepare({
          item: details,
          itemId: item.id,
          recent,
          signal: job.signal,
        }),
      };
    },
    prompt: (folder, _item, job) =>
      triagePrompt({ job: job.bot.job, out: folder.out, repos: folder.repos }),
    async decide(written, folder, item) {
      const report = checkReport(written, {
        itemId: item.id,
        hasPage: folder.hasPage,
        fileLines: folder.fileLines,
        hasItem: folder.hasItem,
      });
      if ('failed' in report)
        throw new ItemFailure(`The bot handed back ${report.failed}`);
      return {
        report,
        comment: renderComment(report, {
          workItemUrl: d.workItemUrl,
          pageTitle: folder.pageTitle,
        }),
        notes:
          report.dropped > 0
            ? [
                `${report.dropped} ${report.dropped === 1 ? 'line was' : 'lines were'} left out: they pointed at something that is not there`,
              ]
            : [],
      };
    },
    record: (made) => ({ report: made.report, comment: made.comment }),
    // The comment (unless one is there), then the tags.
    async post(item, made, wrote) {
      // Asked again here: the run took minutes, and a computer that lost its claim may have posted meanwhile.
      const there = await existingTriage(d, at(item));
      if (!there) {
        await d.tracker.addItemComment(adoProject, item.id, made.comment);
        wrote();
      }
      const rating = there ?? made.report;
      await writeTags(d, at(item), (tags) => withTriage(tags, rating));
      return { record: { comment: there?.comment ?? made.comment } };
    },
    tried: {
      made: (run) =>
        run.report && run.comment
          ? { report: run.report, comment: run.comment, notes: [] }
          : null,
      check: (item) =>
        hasTag(item.tags, BOT_TAGS.done)
          ? 'The item was triaged in the meantime'
          : hasTag(item.tags, BOT_TAGS.claim)
            ? 'Another computer is triaging the item now'
            : null,
      lost: async () => 'The item changed just now; try again',
    },
  };
}

export const triageItem = (d: TriageDeps, o: TriageJob): Promise<BotResult> =>
  runBot(d, triagePath(d, o.adoProject), o);

/** Runs the bot on any item and posts nothing: what it would say, kept as a run with outcome `tried`. */
export const tryItem = (d: TriageDeps, o: TriageJob): Promise<BotResult> =>
  tryBot(d, triagePath(d, o.adoProject), o);

/** Posts what a try produced: it then counts as the item's triage. Fails plainly when the item was triaged meanwhile. */
export const postTry = (
  d: TriageDeps,
  o: { project: string; adoProject: string; runId: string },
) => postTried(d, triagePath(d, o.adoProject), o);

/** Until the keeper and the bots made of blocks run on the driver: their claim, as before. */
export async function takeItem(
  d: Claims & Pick<TriageDeps, 'wait' | 'random' | 'now' | 'claimToken'>,
  o: Pick<TriageJob, 'adoProject' | 'itemId' | 'signal' | 'takeOver'>,
  ops: TagOps,
): Promise<{ item: BotItem; ownRev: number } | 'stopped' | null> {
  const lock = itemLock(d, o.adoProject, ops);
  await d.wait(Math.floor(d.random() * lock.jitterMs));
  if (o.signal.aborted) return 'stopped';
  const item = await d.tracker.itemForBot(o.adoProject, o.itemId);
  if (!item) return null;
  const held = await lock.claim(item, {
    takeOver: o.takeOver ?? false,
    posting: false,
  });
  return held?.record?.claimRev === undefined
    ? null
    : { item, ownRev: held.record.claimRev };
}
