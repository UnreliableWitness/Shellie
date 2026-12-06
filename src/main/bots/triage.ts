import { randomBytes } from 'node:crypto';
import {
  isTriageComment,
  renderComment,
  triageOfComment,
} from '../../shared/botComment';
import type { BotPage } from '../../shared/bots';
import {
  BOT_TAGS,
  customTags,
  hasTag,
  tagOps,
  withTriage,
  KEEPER_OPS,
  TRIAGE_OPS,
  type TagOps,
  type BotRisk,
  type BotSize,
} from '../../shared/botTags';
import type { WorkItemDetails } from '../../shared/types';
import { AdoError, type BotItem } from '../services/AdoClient';
import type { Tracker } from '../trackers/Tracker';
import type { BotRun, BotStore } from './BotStore';
import { BotCallFailed } from './opencodeBot';
import type { RunFolder } from './prepare';
import { triagePrompt } from './prompt';
import {
  checkReport,
  readReport,
  reportSaid,
  type CheckedReport,
} from './report';

/**
 * One triage of one work item, from claim to tags. Azure DevOps is the only thing the colleagues' computers share,
 * so every step that matters is settled there:
 *
 *   claim    add `triaging` behind the item's revision; a computer that is second is refused and leaves
 *   run      read-only agent in a folder made for the item; it hands back a report
 *   check    every line of the report must point at something that is there
 *   post     one comment Shellie writes, then `triaged`, size and risk behind the revision as it is then
 *
 * A comment that is already there (a computer was lost between comment and tags) is never repeated: only the tags
 * are finished, from that comment. After a failure the claim is taken off again; the second failure of an item on
 * this computer leaves `triage-failed`, and no computer takes it until a person asks.
 */
export const CLAIM_JITTER_MS = 20_000;
export const RUN_TIMEOUT_MS = 10 * 60_000;
/** A claim nobody finished in this long is taken over: its computer went to sleep. */
export const STALE_CLAIM_MS = 30 * 60_000;
/** Failures of one item on this computer after which it is left alone. */
export const ITEM_FAILURES = 2;
export const RECENT_ITEMS = 200;

export type TriageDeps = {
  tracker: Pick<
    Tracker,
    | 'itemForBot'
    | 'updateItemTags'
    | 'addItemComment'
    | 'itemComments'
    | 'itemDetails'
    | 'recentItems'
  >;
  store: BotStore;
  /** Makes the run folder for the item (bound to the project's brain and repos). */
  prepare: (o: {
    item: WorkItemDetails;
    itemId: number;
    recent: BotItem[];
    signal: AbortSignal;
  }) => Promise<RunFolder>;
  /** One agent run in the folder (bound to the platform and the project). */
  call: (o: {
    /** The run this call is of: what it prints is kept under it. */
    runId: string;
    model: string;
    work: string;
    out: string;
    prompt: string;
    timeoutMs: number;
    signal: AbortSignal;
    onLine?: (line: string) => void;
    /** `work` is a worktree the run may change (a fix). */
    edit?: boolean;
  }) => Promise<{ sessionId: string | null; others: string[] }>;
  /** What the project's bot sessions used between two moments. */
  usage: (
    since: number,
    until: number,
  ) => { tokens: number; eur: number | null };
  workItemUrl: (id: number) => string;
  wait: (ms: number) => Promise<void>;
  random: () => number;
  now: () => number;
  newId: () => string;
  /** Six hex characters no other claim has; random when left out. */
  claimToken?: () => string;
  /** Each line the agent prints, for the progress the screens show. */
  onLine?: (runId: string, line: string) => void;
};

export type TriageJob = {
  /** The key runs are kept under: the connection id. */
  project: string;
  /** The Azure DevOps project's name. */
  adoProject: string;
  bot: BotPage;
  itemId: number;
  model: string;
  signal: AbortSignal;
  /** The item carries a claim nobody finished: take it over instead of leaving it. */
  takeOver?: boolean;
  /** The bot's name and job are a draft of this computer, not the team's page: a try only, never posted. */
  draft?: boolean;
};

export type TriageResult = {
  outcome: BotRun['outcome'];
  /** Whose fault a failure is: the item's (counted against it) or the setup's (model, sign-in, Azure DevOps). */
  kind?: 'item' | 'setup';
  reason?: string;
  runId: string | null;
};

/** A failure that is not the item's: nothing about it is counted against the item. */
export class SetupFailure extends Error {}
export class ItemFailure extends Error {}

export const WRONG_MODEL = 'Another model answered than the one you chose';
export const STOPPED = 'Stopped';

export function setupReason(e: unknown): string | null {
  if (e instanceof SetupFailure) return e.message;
  if (
    e instanceof AdoError &&
    (e.kind === 'unauthorized' || e.kind === 'unreachable')
  )
    return e.message;
  if (e instanceof BotCallFailed && !e.reason.startsWith('timed out'))
    return e.reason;
  return null;
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The tracker calls a claim needs. */
export type Claims = {
  tracker: Pick<Tracker, 'itemForBot' | 'updateItemTags'>;
};

export function newRun(
  d: Pick<TriageDeps, 'newId' | 'now'>,
  o: Pick<TriageJob, 'bot' | 'model' | 'draft'>,
  item: BotItem,
): BotRun {
  return {
    ...(o.draft ? { draft: true } : {}),
    id: d.newId(),
    botId: o.bot.id,
    kind: o.bot.kind,
    itemId: item.id,
    itemTitle: item.title,
    startedAt: iso(d.now()),
    endedAt: null,
    outcome: 'running',
    reason: null,
    sessionId: null,
    model: o.model,
    tokens: null,
    eur: null,
    report: null,
    comment: null,
    notes: [],
    read: [],
    posted: false,
    feedback: null,
  };
}

const sameTags = (a: string[], b: string[]) =>
  a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * Writes `change(tags)` behind the item's revision as it is now; read again and once more when someone changed the
 * item in between. A write that threw may still have landed (a timeout), so the item is read before giving up.
 */
export async function writeTags(
  d: Claims,
  o: { adoProject: string; itemId: number },
  change: (tags: string[]) => string[],
): Promise<'ok' | 'gone'> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const item = await d.tracker.itemForBot(o.adoProject, o.itemId);
    if (!item) return 'gone';
    const next = change(item.tags);
    if (sameTags(next, item.tags)) return 'ok';
    let result: 'ok' | 'moved' | 'gone';
    try {
      result = await d.tracker.updateItemTags(item.id, item.rev, next);
    } catch (e) {
      const after = await d.tracker
        .itemForBot(o.adoProject, o.itemId)
        .catch(() => null);
      if (after && sameTags(change(after.tags), after.tags)) return 'ok';
      throw e;
    }
    if (result !== 'moved') return result;
  }
  throw new Error('The work item kept changing');
}

/**
 * Takes the claim off again, and after a second failure leaves `triage-failed`. Never throws.
 *
 * With `ownRev` (the item's revision right after this computer's claim) the claim comes off only while the item
 * still is on that revision: after a sleep or a crash another computer may have taken the item over, and its claim
 * is not this computer's to remove. A person who changed the item meanwhile leaves the claim on too; it is taken
 * over like any stale one. Without `ownRev` (this computer just posted on the item) the claim always comes off.
 */
export async function release(
  d: Claims,
  o: { adoProject: string; itemId: number },
  failed: boolean,
  ownRev: number | null,
  ops: TagOps = TRIAGE_OPS,
): Promise<void> {
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const item = await d.tracker.itemForBot(o.adoProject, o.itemId);
      if (!item || !hasTag(item.tags, ops.tags.claim)) return;
      if (ownRev !== null && item.rev !== ownRev) return;
      const result = await d.tracker.updateItemTags(
        item.id,
        item.rev,
        failed ? ops.withFailed(item.tags) : ops.withoutClaim(item.tags),
      );
      if (result !== 'moved' || ownRev !== null) return;
    }
  } catch {
    /* the claim is taken over when it is old enough */
  }
}

/**
 * Puts this computer's claim on the item, behind its revision: the item's revision right after, or null when
 * another computer (or a person) was first. The claim carries a mark of its own and is read back: an answer of
 * "done" alone does not prove the claim is this computer's (see `withClaim`).
 */
export async function claim(
  d: Claims & Pick<TriageDeps, 'claimToken'>,
  o: { adoProject: string; itemId: number },
  item: BotItem,
  ops: TagOps,
): Promise<number | null> {
  const token = d.claimToken?.() ?? randomBytes(3).toString('hex');
  const claimed = await d.tracker.updateItemTags(
    item.id,
    item.rev,
    ops.withClaim(item.tags, token),
  );
  if (claimed !== 'ok') return null;
  const mine = await d.tracker
    .itemForBot(o.adoProject, o.itemId)
    .catch(() => null);
  // The read failed: the write was accepted, and that is all there is to go on.
  if (!mine) return item.rev + 1;
  return ops.claimIs(mine.tags, token) ? mine.rev : null;
}

async function existingTriage(
  d: TriageDeps,
  o: { adoProject: string; itemId: number },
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

/** Steps 4 to 7: the folder, the agent, the report, the comment's text. Nothing reaches Azure DevOps. */
async function work(
  d: TriageDeps,
  o: TriageJob,
  runId: string,
): Promise<{
  report: CheckedReport;
  comment: string;
  sessionId: string | null;
  notes: string[];
}> {
  const [item, recent] = await Promise.all([
    d.tracker.itemDetails(o.itemId),
    d.tracker.recentItems(o.adoProject, RECENT_ITEMS),
  ]);
  const folder = await d.prepare({
    item,
    itemId: o.itemId,
    recent,
    signal: o.signal,
  });
  /** The last report the agent said instead of wrote; only used when it wrote no file. */
  let said: unknown = null;
  const called = await d.call({
    runId,
    model: o.model,
    work: folder.work,
    out: folder.out,
    prompt: triagePrompt({
      job: o.bot.job,
      out: folder.out,
      repos: folder.repos,
    }),
    timeoutMs: RUN_TIMEOUT_MS,
    signal: o.signal,
    onLine: (line: string) => {
      said = reportSaid(line) ?? said;
      d.onLine?.(runId, line);
    },
  });
  await d.store.finish(o.project, runId, { sessionId: called.sessionId });
  if (called.others.length > 0) throw new SetupFailure(WRONG_MODEL);
  const written = await readReport(folder.out);
  const report = checkReport(written ?? said, {
    itemId: o.itemId,
    hasPage: folder.hasPage,
    fileLines: folder.fileLines,
    hasItem: folder.hasItem,
  });
  if ('failed' in report)
    throw new ItemFailure(`The bot handed back ${report.failed}`);
  const notes = [...folder.notes];
  if (written === null)
    notes.push('The bot said its report instead of writing the file');
  if (report.dropped > 0)
    notes.push(
      `${report.dropped} ${report.dropped === 1 ? 'line was' : 'lines were'} left out: they pointed at something that is not there`,
    );
  return {
    report,
    comment: renderComment(report, {
      workItemUrl: d.workItemUrl,
      pageTitle: folder.pageTitle,
    }),
    sessionId: called.sessionId,
    notes,
  };
}

/** The comment (unless one is there), then the tags. */
async function post(
  d: TriageDeps,
  o: { adoProject: string; itemId: number },
  made: { report: { size: BotSize; risk: BotRisk }; comment: string },
  /** Told once this computer's comment is on the item. */
  commented: () => void = () => undefined,
): Promise<{ comment: string }> {
  // Asked again here: the run took minutes, and a computer that lost its claim may have posted meanwhile.
  const there = await existingTriage(d, o);
  if (!there) {
    await d.tracker.addItemComment(o.adoProject, o.itemId, made.comment);
    commented();
  }
  const rating = there ?? made.report;
  await writeTags(d, o, (tags) => withTriage(tags, rating));
  return { comment: there?.comment ?? made.comment };
}

export async function end(
  d: Pick<TriageDeps, 'now' | 'usage' | 'store'>,
  o: { project: string },
  run: BotRun,
  patch: Partial<BotRun>,
): Promise<void> {
  const ended = d.now();
  // What the run cost is nice to know; a usage read that fails must not undo how the run ended.
  let used: { tokens: number | null; eur: number | null };
  try {
    used = d.usage(Date.parse(run.startedAt), ended + 1);
  } catch {
    used = { tokens: null, eur: null };
  }
  await d.store.finish(o.project, run.id, {
    endedAt: iso(ended),
    tokens: used.tokens,
    eur: used.eur,
    ...patch,
  });
}

/**
 * The first steps of any bot's run on an item: wait a moment, read the item, and put this computer's claim on it.
 * Null when the item is not this computer's to take: gone, done or failed already, or claimed by another.
 */
export async function takeItem(
  d: Claims & Pick<TriageDeps, 'wait' | 'random' | 'now' | 'claimToken'>,
  o: Pick<TriageJob, 'adoProject' | 'itemId' | 'signal' | 'takeOver'>,
  ops: TagOps,
): Promise<{ item: BotItem; ownRev: number } | 'stopped' | null> {
  // Not all computers look at the same second, but those that do should not all claim in the same one.
  await d.wait(Math.floor(d.random() * CLAIM_JITTER_MS));
  // Sleep or quit came during the wait: claim nothing that would then be left behind.
  if (o.signal.aborted) return 'stopped';
  const target = { adoProject: o.adoProject, itemId: o.itemId };
  let item = await d.tracker.itemForBot(o.adoProject, o.itemId);
  if (!item) return null;
  if (hasTag(item.tags, ops.tags.done) || hasTag(item.tags, ops.tags.failed))
    return null;
  if (hasTag(item.tags, ops.tags.claim)) {
    if (!o.takeOver) return null;
    // The list this came from can be minutes old: another computer may have taken the item over since. Only a
    // claim that is old on this very read is taken.
    const changed = Date.parse(item.changedDate);
    if (!(changed <= d.now() - STALE_CLAIM_MS)) return null;
    // Taking over is a change of its own: of two computers that try, the revision lets one through.
    const freed = await d.tracker.updateItemTags(
      item.id,
      item.rev,
      ops.withoutClaim(item.tags),
    );
    if (freed !== 'ok') return null;
    item = await d.tracker.itemForBot(o.adoProject, o.itemId);
    if (!item || hasTag(item.tags, ops.tags.claim)) return null;
  }
  const ownRev = await claim(d, target, item, ops);
  return ownRev === null ? null : { item, ownRev };
}

export async function triageItem(
  d: TriageDeps,
  o: TriageJob,
): Promise<TriageResult> {
  const taken = await takeItem(d, o, TRIAGE_OPS);
  if (taken === 'stopped') return { outcome: 'stopped', runId: null };
  if (taken === null) return { outcome: 'lost-claim', runId: null };
  const { item, ownRev } = taken;
  const target = { adoProject: o.adoProject, itemId: o.itemId };

  const run: BotRun = { ...newRun(d, o, item), claimRev: ownRev };
  await d.store.start(o.project, run);
  let commented = false;
  try {
    const there = await existingTriage(d, target);
    if (there) {
      await writeTags(d, target, (tags) => withTriage(tags, there));
      await end(d, o, run, {
        outcome: 'posted',
        posted: true,
        comment: there.comment,
        notes: ['The comment was already there; only the tags were finished'],
      });
      await d.store.clearItem(o.project, o.itemId);
      return { outcome: 'posted', runId: run.id };
    }
    const made = await work(d, o, run.id);
    if (o.signal.aborted) throw new BotCallFailed('stopped');
    const posted = await post(d, target, made, () => {
      commented = true;
    });
    await end(d, o, run, {
      outcome: 'posted',
      posted: true,
      report: made.report,
      comment: posted.comment,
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
      await release(d, target, false, commented ? null : ownRev);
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
      await release(d, target, false, commented ? null : ownRev);
      await end(d, o, run, { outcome: 'failed', reason });
      return { outcome: 'failed', kind: 'setup', reason, runId: run.id };
    }
    const reason = e.message;
    const count = await d.store.itemFailed(o.project, o.itemId);
    await release(d, target, count >= ITEM_FAILURES, ownRev);
    await end(d, o, run, { outcome: 'failed', reason });
    return { outcome: 'failed', kind: 'item', reason, runId: run.id };
  }
}

/** Runs the bot on any item and posts nothing: what it would say, kept as a run with outcome `tried`. */
export async function tryItem(
  d: TriageDeps,
  o: TriageJob,
): Promise<TriageResult> {
  const item = await d.tracker.itemForBot(o.adoProject, o.itemId);
  if (!item)
    return { outcome: 'failed', reason: 'The work item is gone', runId: null };
  const run = newRun(d, o, item);
  await d.store.start(o.project, run);
  try {
    const made = await work(d, o, run.id);
    await end(d, o, run, {
      outcome: 'tried',
      report: made.report,
      comment: made.comment,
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

export const DRAFT_NOT_POSTED =
  'A try of a draft cannot be posted. Save the draft for the team first.';

/** Posts what a try produced: it then counts as the item's triage. Fails plainly when the item was triaged meanwhile. */
export async function postTry(
  d: TriageDeps,
  o: { project: string; adoProject: string; runId: string },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const run = d.store.run(o.project, o.runId);
  if (!run || run.outcome !== 'tried' || !run.report || !run.comment)
    return { ok: false, reason: 'There is nothing to post' };
  // What a draft said is not what the team's bot would say.
  if (run.draft) return { ok: false, reason: DRAFT_NOT_POSTED };
  const target = { adoProject: o.adoProject, itemId: run.itemId };
  const item = await d.tracker.itemForBot(o.adoProject, run.itemId);
  if (!item) return { ok: false, reason: 'The work item is gone' };
  if (hasTag(item.tags, BOT_TAGS.done))
    return { ok: false, reason: 'The item was triaged in the meantime' };
  if (hasTag(item.tags, BOT_TAGS.claim))
    return { ok: false, reason: 'Another computer is triaging the item now' };
  if ((await claim(d, target, item, TRIAGE_OPS)) === null)
    return { ok: false, reason: 'The item changed just now; try again' };
  try {
    const posted = await post(d, target, {
      report: run.report,
      comment: run.comment,
    });
    await d.store.finish(o.project, run.id, {
      outcome: 'posted',
      posted: true,
      comment: posted.comment,
    });
    await d.store.clearItem(o.project, run.itemId);
    return { ok: true };
  } catch (e) {
    await release(d, target, false, null);
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** After a quit or a crash: the claims of runs still marked running come off, and the runs are closed. */
export async function releaseOwnClaims(
  d: Claims & Pick<TriageDeps, 'store' | 'now'>,
  o: { project: string; adoProject: string },
): Promise<void> {
  for (const { project, run } of d.store.unfinished()) {
    if (project !== o.project) continue;
    // A run from before claims carried their revision is left to be taken over.
    if (run.claimRev !== undefined)
      await release(
        d,
        { adoProject: o.adoProject, itemId: run.itemId },
        false,
        run.claimRev,
        run.kind === 'keeper'
          ? KEEPER_OPS
          : run.kind === 'custom'
            ? tagOps(customTags(run.botId))
            : TRIAGE_OPS,
      );
    await d.store.finish(project, run.id, {
      outcome: 'stopped',
      reason: 'Shellie was closed during the run',
      endedAt: iso(d.now()),
    });
  }
}

export { isTriageComment };
