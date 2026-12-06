import { blocksOf, type BotBlocks, type BotRead } from '../../../shared/bots';
import {
  isCustomComment,
  renderCustomComment,
  tagsOfCustomComment,
  type CustomReport,
  type CustomResult,
} from '../../../shared/botCustom';
import {
  customTags,
  hasTag,
  tagOps,
  type TagOps,
} from '../../../shared/botTags';
import type { WorkItemDetails } from '../../../shared/types';
import type { BotItem, ItemPullRequest } from '../../services/AdoClient';
import type { Tracker } from '../../trackers/Tracker';
import type { BotRun } from '../BotStore';
import { BotCallFailed } from '../opencodeBot';
import type { RunFolder } from '../prepare';
import { readReport, reportSaid } from '../report';
import {
  claim,
  end,
  ITEM_FAILURES,
  ItemFailure,
  newRun,
  RECENT_ITEMS,
  release,
  RUN_TIMEOUT_MS,
  SetupFailure,
  setupReason,
  STOPPED,
  takeItem,
  writeTags,
  WRONG_MODEL,
  DRAFT_NOT_POSTED,
  type TriageDeps,
  type TriageJob,
  type TriageResult,
} from '../triage';
import { customPrompt } from './prompt';
import { checkCustomReport, isCustomReport } from './report';

/**
 * A run of a bot made of blocks on one work item. It is Triage's run with the bot's own parts in it: its own tags
 * for the claim, a folder with only what it may read, a report with only what it may write. A bot that has nothing
 * to say still marks the item as checked, so no computer looks at it again.
 */
export type CustomDeps = Omit<TriageDeps, 'tracker' | 'prepare'> & {
  tracker: TriageDeps['tracker'] & Pick<Tracker, 'itemPullRequests'>;
  /** The run folder, holding what the bot may read and no more. */
  prepare: (o: {
    item: WorkItemDetails;
    itemId: number;
    recent: BotItem[];
    reads: readonly BotRead[];
    prs: ItemPullRequest[];
    signal: AbortSignal;
  }) => Promise<RunFolder>;
  /** The colleague whose computer this is, as the comment names them. */
  person: string;
};

type Made = {
  report: CustomReport;
  /** The comment as it would be posted; null when there is none to post. */
  comment: string | null;
  tags: string[];
  sessionId: string | null;
  notes: string[];
};
type Target = { adoProject: string; itemId: number };

export const customOps = (botId: string): TagOps => tagOps(customTags(botId));

const resultOf = (made: Pick<Made, 'report' | 'tags'>): CustomResult => ({
  nothing: made.report.nothing,
  tags: made.tags,
});

/** The folder, the agent, the report, the comment's text. Nothing reaches Azure DevOps. */
async function work(
  d: CustomDeps,
  o: TriageJob,
  blocks: BotBlocks,
  runId: string,
): Promise<Made> {
  const [item, recent, prs] = await Promise.all([
    d.tracker.itemDetails(o.itemId),
    d.tracker.recentItems(o.adoProject, RECENT_ITEMS),
    blocks.reads.includes('pull-requests')
      ? d.tracker
          .itemPullRequests(o.adoProject, o.itemId)
          .then((all) => all.filter((p) => p.merged))
      : [],
  ]);
  const folder = await d.prepare({
    item,
    itemId: o.itemId,
    recent,
    reads: blocks.reads,
    prs,
    signal: o.signal,
  });
  /** The last report the agent said instead of wrote; only used when it wrote no file. */
  let said: unknown = null;
  const called = await d.call({
    runId,
    model: o.model,
    work: folder.work,
    out: folder.out,
    prompt: customPrompt({
      name: o.bot.name,
      job: o.bot.job,
      blocks,
      out: folder.out,
      repos: folder.repos,
      prs: folder.prs,
    }),
    timeoutMs: RUN_TIMEOUT_MS,
    signal: o.signal,
    onLine: (line: string) => {
      said = reportSaid(line, isCustomReport) ?? said;
      d.onLine?.(runId, line);
    },
  });
  await d.store.finish(o.project, runId, { sessionId: called.sessionId });
  if (called.others.length > 0) throw new SetupFailure(WRONG_MODEL);
  const written = await readReport(folder.out);
  const report = checkCustomReport(written ?? said, {
    itemId: o.itemId,
    hasPage: folder.hasPage,
    fileLines: folder.fileLines,
    hasItem: folder.hasItem,
    blocks,
  });
  if ('failed' in report)
    throw new ItemFailure(`The bot handed back ${report.failed}`);
  const notes = [...folder.notes];
  if (written === null)
    notes.push('The bot said its report instead of writing the file');
  if (!report.nothing && report.dropped > 0)
    notes.push(
      `${report.dropped} ${report.dropped === 1 ? 'part was' : 'parts were'} left out: a point at something that is not there, or a tag that is not the bot’s`,
    );
  const tags = report.nothing ? [] : report.tags;
  return {
    report,
    comment:
      report.nothing || report.comment === null
        ? null
        : renderCustomComment(
            { comment: report.comment, points: report.points, tags },
            {
              name: o.bot.name,
              person: d.person,
              workItemUrl: d.workItemUrl,
              pageTitle: folder.pageTitle,
            },
          ),
    tags,
    sessionId: called.sessionId,
    notes,
  };
}

/** This bot's own comment on the item, when one is there. */
async function existingComment(
  d: CustomDeps,
  o: Target,
  name: string,
): Promise<string | null> {
  // Strict: a read that failed must never pass for "no comment yet".
  const comments = await d.tracker.itemComments(o.adoProject, o.itemId, {
    strict: true,
  });
  return (
    [...comments].reverse().find((c) => isCustomComment(c.text, name))?.text ??
    null
  );
}

/** The item is checked: the claim comes off, the bot's mark and the tags it chose go on. */
const withChecked = (ops: TagOps, tags: string[], own: string[]) => [
  ...ops.withDone(tags),
  ...own.filter((t) => !hasTag(tags, t)),
];

/** The comment (unless the bot's is there), then the tags in one write. */
async function post(
  d: CustomDeps,
  o: Target,
  bot: { name: string; ops: TagOps; allowed: readonly string[] },
  made: { comment: string | null; tags: string[] },
  /** Told once this computer's comment is on the item. */
  commented: () => void = () => undefined,
): Promise<{ comment: string | null; tags: string[] }> {
  // Asked again here: the run took minutes, and a computer that lost its claim may have posted meanwhile.
  const there =
    made.comment === null ? null : await existingComment(d, o, bot.name);
  if (made.comment !== null && there === null) {
    await d.tracker.addItemComment(o.adoProject, o.itemId, made.comment);
    commented();
  }
  // The tags follow the comment that is on the item, whoever's it is.
  const tags =
    there === null ? made.tags : tagsOfCustomComment(there, bot.allowed);
  await writeTags(d, o, (now) => withChecked(bot.ops, now, tags));
  return { comment: there ?? made.comment, tags };
}

export async function customItem(
  d: CustomDeps,
  o: TriageJob,
): Promise<TriageResult> {
  const blocks = blocksOf(o.bot);
  const ops = customOps(o.bot.id);
  const posting = { name: o.bot.name, ops, allowed: blocks.tags };
  const taken = await takeItem(d, o, ops);
  if (taken === 'stopped') return { outcome: 'stopped', runId: null };
  if (taken === null) return { outcome: 'lost-claim', runId: null };
  const { item, ownRev } = taken;
  const target = { adoProject: o.adoProject, itemId: o.itemId };

  const run: BotRun = { ...newRun(d, o, item), claimRev: ownRev };
  await d.store.start(o.project, run);
  let commented = false;
  try {
    const there = blocks.writes.includes('comment')
      ? await existingComment(d, target, o.bot.name)
      : null;
    if (there !== null) {
      const tags = tagsOfCustomComment(there, blocks.tags);
      await writeTags(d, target, (now) => withChecked(ops, now, tags));
      await end(d, o, run, {
        outcome: 'posted',
        posted: true,
        comment: there,
        custom: { nothing: false, tags },
        notes: ['The comment was already there; only the tags were finished'],
      });
      await d.store.clearItem(o.project, o.itemId);
      return { outcome: 'posted', runId: run.id };
    }
    const made = await work(d, o, blocks, run.id);
    if (o.signal.aborted) throw new BotCallFailed('stopped');
    const posted = await post(d, target, posting, made, () => {
      commented = true;
    });
    await end(d, o, run, {
      outcome: 'posted',
      posted: true,
      comment: posted.comment,
      custom: { nothing: made.report.nothing, tags: posted.tags },
      sessionId: made.sessionId,
      notes: made.notes,
    });
    await d.store.clearItem(o.project, o.itemId);
    return { outcome: 'posted', runId: run.id };
  } catch (e) {
    if (
      o.signal.aborted ||
      (e instanceof BotCallFailed && e.reason === 'stopped')
    ) {
      await release(d, target, false, commented ? null : ownRev, ops);
      await end(d, o, run, { outcome: 'stopped', reason: STOPPED });
      return { outcome: 'stopped', runId: run.id };
    }
    const setup = setupReason(e);
    // After the comment went up, what failed is the tag write: not the item's fault, and the next computer that
    // takes the item finds the comment and only finishes the tags.
    if (
      setup !== null ||
      commented ||
      !(e instanceof ItemFailure || e instanceof BotCallFailed)
    ) {
      const reason = setup ?? (e instanceof Error ? e.message : String(e));
      await release(d, target, false, commented ? null : ownRev, ops);
      await end(d, o, run, { outcome: 'failed', reason });
      return { outcome: 'failed', kind: 'setup', reason, runId: run.id };
    }
    const reason = e.message;
    const count = await d.store.itemFailed(o.project, o.itemId);
    await release(d, target, count >= ITEM_FAILURES, ownRev, ops);
    await end(d, o, run, { outcome: 'failed', reason });
    return { outcome: 'failed', kind: 'item', reason, runId: run.id };
  }
}

/** Runs the bot on any item and posts nothing: what it would say and tag, kept as a run with outcome `tried`. */
export async function tryCustom(
  d: CustomDeps,
  o: TriageJob,
): Promise<TriageResult> {
  const item = await d.tracker.itemForBot(o.adoProject, o.itemId);
  if (!item)
    return { outcome: 'failed', reason: 'The work item is gone', runId: null };
  const run = newRun(d, o, item);
  await d.store.start(o.project, run);
  try {
    const made = await work(d, o, blocksOf(o.bot), run.id);
    await end(d, o, run, {
      outcome: 'tried',
      comment: made.comment,
      custom: resultOf(made),
      sessionId: made.sessionId,
      notes: made.notes,
    });
    return { outcome: 'tried', runId: run.id };
  } catch (e) {
    const stopped =
      o.signal.aborted ||
      (e instanceof BotCallFailed && e.reason === 'stopped');
    const reason = stopped
      ? STOPPED
      : (setupReason(e) ?? (e instanceof Error ? e.message : String(e)));
    await end(d, o, run, { outcome: stopped ? 'stopped' : 'failed', reason });
    return { outcome: stopped ? 'stopped' : 'failed', reason, runId: run.id };
  }
}

/** Posts what a try produced: it then counts as the bot's check of the item. */
export async function postCustomTry(
  d: CustomDeps,
  o: {
    project: string;
    adoProject: string;
    runId: string;
    /** The bot as its page has it now: the name its comment is known by, the tags it may still set. */
    bot: { id: string; name: string; blocks: BotBlocks };
  },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const run = d.store.run(o.project, o.runId);
  if (!run || run.outcome !== 'tried' || !run.custom)
    return { ok: false, reason: 'There is nothing to post' };
  // What a draft said is not what the team's bot would say.
  if (run.draft) return { ok: false, reason: DRAFT_NOT_POSTED };
  const ops = customOps(o.bot.id);
  const target = { adoProject: o.adoProject, itemId: run.itemId };
  const item = await d.tracker.itemForBot(o.adoProject, run.itemId);
  if (!item) return { ok: false, reason: 'The work item is gone' };
  if (hasTag(item.tags, ops.tags.done))
    return { ok: false, reason: 'The item was checked in the meantime' };
  if (hasTag(item.tags, ops.tags.claim))
    return { ok: false, reason: 'Another computer is checking the item now' };
  if ((await claim(d, target, item, ops)) === null)
    return { ok: false, reason: 'The item changed just now; try again' };
  try {
    const posted = await post(
      d,
      target,
      { name: o.bot.name, ops, allowed: o.bot.blocks.tags },
      {
        comment: run.comment,
        // The page may have lost a tag since the try.
        tags: run.custom.tags.filter((t) => o.bot.blocks.tags.includes(t)),
      },
    );
    await d.store.finish(o.project, run.id, {
      outcome: 'posted',
      posted: true,
      comment: posted.comment,
      custom: { nothing: run.custom.nothing, tags: posted.tags },
    });
    await d.store.clearItem(o.project, run.itemId);
    return { ok: true };
  } catch (e) {
    await release(d, target, false, null, ops);
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
