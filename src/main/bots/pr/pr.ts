import { linesOf } from '../../../shared/botCustom';
import { randomBytes } from 'node:crypto';
import { blocksOf, type BotPage, type BotRead } from '../../../shared/bots';
import {
  PR_GENRE,
  PR_LIMITS,
  isPrFinding,
  isPrSummary,
  prKey,
  prQuietMs,
  prOfKey,
  renderPrFinding,
  renderPrSummary,
  type PrFinding,
  type PrReport,
} from '../../../shared/botPr';
import type { WorkItemDetails } from '../../../shared/types';
import type { BotPr, BotPrVersion } from '../../services/AdoClient';
import type { Tracker } from '../../trackers/Tracker';
import type { BotRun } from '../BotStore';
import { BotCallFailed } from '../opencodeBot';
import { readReport, reportSaid } from '../report';
import {
  DRAFT_NOT_POSTED,
  end,
  ItemFailure,
  RUN_TIMEOUT_MS,
  SetupFailure,
  setupReason,
  STALE_CLAIM_MS,
  STOPPED,
  WRONG_MODEL,
  type TriageDeps,
  type TriageJob,
  type TriageResult,
} from '../triage';
import {
  claimPr,
  donePr,
  failedPr,
  isFree,
  prState,
  releasePr,
  reviewedVersions,
  type PrWhere,
} from './lock';
import { FetchFailed, NOT_FETCHED, type PrFolder } from './prepare';
import { prPrompt } from './prompt';
import { checkPrReport, isPrReport } from './report';

/**
 * A run of a bot that starts on a pull request: once per pushed version, across computers.
 *
 *   look     the project's open pull requests that are not drafts, in a repository this computer has a clone of,
 *            whose newest version came after the bot's `since` and carries neither the bot's mark nor a claim, and
 *            has been quiet (no newer push) for 10 minutes before the first review, 30 before the second, two
 *            hours before any later one (`PR_LIMITS.quietMs`)
 *   claim    a status on that version (`lock.ts`)
 *   run      a read-only agent in a folder with the change, and what else the bot may read
 *   check    a comment on a line is kept only when the change has that line
 *   post     a thread per line, then the summary; a summary of that version that is already there is not
 *            posted twice. A later review ("Since version N") posts only what this bot has not said on the pull
 *            request, three comments at most, and nothing at all when nothing is new
 *   done     the bot's mark on the version
 *
 * `itemId` in a job, in the line of work and in what this computer leaves alone is the pull request's number
 * under `prKey`, so it never meets a work item's.
 */
export const PRS_LOOKED = 50;

export type PrDeps = Pick<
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
  tracker: Pick<
    Tracker,
    | 'openPullRequests'
    | 'pullRequestVersions'
    | 'pullRequestWorkItems'
    | 'prStatuses'
    | 'addPrStatus'
    | 'deletePrStatus'
    | 'prThreadTexts'
    | 'addPrThread'
    | 'itemDetails'
  >;
  /** The colleague's clone of a repository of the project, by its Azure DevOps name; null when there is none. */
  clone: (repo: string) => Promise<string | null>;
  prepare: (o: {
    pr: BotPr;
    version: BotPrVersion;
    repoPath: string;
    reads: readonly BotRead[];
    items: { id: number; details: WorkItemDetails }[];
    since: { version: number; head: string | null } | null;
    signal: AbortSignal;
  }) => Promise<PrFolder>;
  /** The colleague whose computer this is, as the summary names them. */
  person: string;
};

const iso = (ms: number) => new Date(ms).toISOString();
const staleBefore = (d: Pick<PrDeps, 'now'>) => iso(d.now() - STALE_CLAIM_MS);
const token = (d: Pick<PrDeps, 'claimToken'>) => () =>
  d.claimToken?.() ?? randomBytes(3).toString('hex');

const latest = (versions: BotPrVersion[]): BotPrVersion | null =>
  versions.reduce<BotPrVersion | null>(
    (a, b) => (a === null || b.id > a.id ? b : a),
    null,
  );

/** The pull requests the bot should run on now, oldest first. */
export async function lookPrs(
  d: Pick<PrDeps, 'tracker' | 'clone' | 'now'>,
  o: {
    adoProject: string;
    bot: Pick<BotPage, 'id' | 'since'>;
    /** Keys (`prKey`) this computer leaves for now. */
    skip: number[];
  },
): Promise<{ itemId: number; takeOver: boolean }[]> {
  const open = (await d.tracker.openPullRequests(o.adoProject))
    .slice(0, PRS_LOOKED)
    .reverse();
  const out: { itemId: number; takeOver: boolean }[] = [];
  const clones = new Map<string, string | null>();
  for (const pr of open) {
    if (o.skip.includes(prKey(pr.id))) continue;
    if (!clones.has(pr.repo)) clones.set(pr.repo, await d.clone(pr.repo));
    // Left for a colleague's computer that has the repository.
    if (!clones.get(pr.repo)) continue;
    const version = latest(
      await d.tracker.pullRequestVersions(o.adoProject, pr.repoId, pr.id),
    );
    // Opened, or pushed to, after the bot's date.
    if (!version || !(Date.parse(version.createdAt) >= Date.parse(o.bot.since)))
      continue;
    const statuses = await d.tracker.prStatuses(o.adoProject, pr.repoId, pr.id);
    const w = { botId: o.bot.id, version: version.id };
    if (!isQuiet(version, reviewedVersions(statuses, w).length, d.now()))
      continue;
    if (isFree(prState(statuses, w, staleBefore(d))))
      out.push({ itemId: prKey(pr.id), takeOver: false });
  }
  return out;
}

/** Whether the version has been the newest long enough, after `reviews` reviews by this bot, to be read now. */
export const isQuiet = (
  version: Pick<BotPrVersion, 'createdAt'>,
  reviews: number,
  now: number,
): boolean => {
  const at = Date.parse(version.createdAt);
  // A version without a readable time is read: better late than never, and the lock still holds.
  return Number.isNaN(at) || now - at >= prQuietMs(reviews);
};

type Found = {
  pr: BotPr;
  version: BotPrVersion;
  where: PrWhere;
  /** How many earlier versions the bot already reviewed (its marks), and the newest of them. */
  reviews: number;
  last: BotPrVersion | null;
};

async function find(
  d: {
    tracker: Pick<
      PrDeps['tracker'],
      'openPullRequests' | 'pullRequestVersions' | 'prStatuses'
    >;
  },
  o: Pick<TriageJob, 'adoProject' | 'itemId' | 'bot'>,
): Promise<Found | null> {
  const id = prOfKey(o.itemId);
  const pr = (await d.tracker.openPullRequests(o.adoProject)).find(
    (p) => p.id === id,
  );
  if (!pr) return null;
  const versions = await d.tracker.pullRequestVersions(
    o.adoProject,
    pr.repoId,
    pr.id,
  );
  const version = latest(versions);
  if (!version) return null;
  const where = {
    adoProject: o.adoProject,
    repoId: pr.repoId,
    prId: pr.id,
    version: version.id,
    botId: o.bot.id,
  };
  const reviewed = reviewedVersions(
    await d.tracker.prStatuses(o.adoProject, pr.repoId, pr.id),
    where,
  );
  const lastId = reviewed.at(-1);
  return {
    pr,
    version,
    where,
    reviews: reviewed.length,
    last:
      lastId === undefined
        ? null
        : (versions.find((v) => v.id === lastId) ?? {
            id: lastId,
            createdAt: '',
            head: null,
            base: null,
          }),
  };
}

/** A thread of the pull request as the bot compares what it would say with what is there. */
type Thread = { text: string; file: string | null; line: number | null };
const norm = (text: string): string => linesOf(text).join(' ').toLowerCase();
const fileOf = (t: Thread) => (t.file ?? '').replace(/^\/+/, '');

/**
 * The findings this bot has not said on the pull request yet. Said: a thread with the same text on that file, or one
 * of this bot's threads on the same file and line, or on the same file with the same text once spaces and case are
 * set aside.
 */
export function newFindings(
  findings: PrFinding[],
  threads: Thread[],
  name: string,
): PrFinding[] {
  const mine = threads.filter((t) => isPrFinding(t.text, name));
  return findings.filter((x) => {
    const content = renderPrFinding(x.says, name);
    return !(
      threads.some(
        (t) => fileOf(t) === x.file && same(t.text) === same(content),
      ) ||
      mine.some(
        (t) =>
          fileOf(t) === x.file &&
          (t.line === x.line || norm(t.text) === norm(content)),
      )
    );
  });
}

type Made = {
  report: PrReport;
  summary: string | null;
  findings: PrFinding[];
  sessionId: string | null;
  notes: string[];
};

/** The folder, the agent, the report, the texts. Nothing reaches Azure DevOps. */
async function work(
  d: PrDeps,
  o: TriageJob,
  f: Found,
  runId: string,
): Promise<Made> {
  const blocks = blocksOf(o.bot);
  const repoPath = await d.clone(f.pr.repo);
  if (!repoPath)
    throw new SetupFailure(
      `This computer has no clone of ${f.pr.repo}, the pull request’s repository`,
    );
  const items: { id: number; details: WorkItemDetails }[] = [];
  if (blocks.reads.includes('work-items'))
    for (const id of (
      await d.tracker.pullRequestWorkItems(o.adoProject, f.pr.repoId, f.pr.id)
    ).slice(0, 5)) {
      const details = await d.tracker.itemDetails(id).catch(() => null);
      if (details) items.push({ id, details });
    }
  const followUp = f.last !== null;
  let folder: PrFolder;
  try {
    folder = await d.prepare({
      pr: f.pr,
      version: f.version,
      repoPath,
      reads: blocks.reads,
      items,
      since: f.last && { version: f.last.id, head: f.last.head },
      signal: o.signal,
    });
  } catch (e) {
    // The branch moved, or the fetch did not get through: this version's fault, not the setup's.
    if (e instanceof Error && e.message === NOT_FETCHED)
      throw new ItemFailure(NOT_FETCHED);
    if (e instanceof FetchFailed) throw new SetupFailure(e.message);
    throw e;
  }
  let said: unknown = null;
  const called = await d.call({
    runId,
    model: o.model,
    work: folder.work,
    out: folder.out,
    prompt: prPrompt({
      name: o.bot.name,
      job: o.bot.job,
      reads: blocks.reads,
      out: folder.out,
      repo: folder.repo,
      items: folder.items,
      cut: folder.cut,
      followUp: f.last && {
        version: f.last.id,
        diff: folder.since !== null,
      },
    }),
    timeoutMs: RUN_TIMEOUT_MS,
    signal: o.signal,
    onLine: (line: string) => {
      said = reportSaid(line, isPrReport) ?? said;
      d.onLine?.(runId, line);
    },
  });
  await d.store.finish(o.project, runId, { sessionId: called.sessionId });
  if (called.others.length > 0) throw new SetupFailure(WRONG_MODEL);
  const written = await readReport(folder.out);
  const report = checkPrReport(written ?? said, {
    inChange: folder.inChange,
    repo: folder.repo,
  });
  if ('failed' in report)
    throw new ItemFailure(`The bot handed back ${report.failed}`);
  const notes = [...folder.notes];
  if (written === null)
    notes.push('The bot said its report instead of writing the file');
  if (!report.nothing && report.dropped > 0)
    notes.push(
      `${report.dropped} ${report.dropped === 1 ? 'comment was' : 'comments were'} left out: on a line the change does not have, or more than a bot may leave`,
    );
  let findings = report.nothing ? [] : report.findings;
  if (followUp && !report.nothing) {
    // A later review says only what is new: what this bot said before on the pull request is left out, then three at most.
    const fresh = newFindings(
      findings,
      await d.tracker.prThreadTexts(o.adoProject, f.pr.repoId, f.pr.id),
      o.bot.name,
    );
    const kept = fresh.slice(0, PR_LIMITS.followUpFindings);
    const before = findings.length - fresh.length;
    if (before > 0)
      notes.push(
        `${before} ${before === 1 ? 'comment was' : 'comments were'} left out: said before on this pull request`,
      );
    if (fresh.length > kept.length)
      notes.push(
        `${fresh.length - kept.length} more left out: a later review leaves ${PR_LIMITS.followUpFindings} comments at most`,
      );
    findings = kept;
    if (kept.length === 0)
      notes.push(
        `Nothing new since version ${f.last!.id}: nothing was posted, the version was only marked`,
      );
  }
  const quiet = report.nothing || (followUp && findings.length === 0);
  return {
    report,
    summary: quiet
      ? null
      : renderPrSummary(
          { summary: report.summary, findings: findings.length },
          {
            name: o.bot.name,
            person: d.person,
            version: f.version.id,
            ...(f.last ? { since: f.last.id } : {}),
          },
        ),
    findings,
    sessionId: called.sessionId,
    notes,
  };
}

/** The summary, then a thread per line. Whether this computer posted (false: the version's summary was there). */
async function post(
  d: PrDeps,
  f: Found,
  bot: { name: string },
  made: { summary: string | null; findings: PrFinding[] },
): Promise<boolean> {
  if (made.summary === null) return false;
  const { adoProject, repoId, prId } = f.where;
  // Asked here, after the run: a computer that lost its claim may have posted meanwhile.
  const threads = await d.tracker.prThreadTexts(adoProject, repoId, prId);
  if (threads.some((t) => isPrSummary(t.text, bot.name, f.version.id)))
    return false;
  // The comments on lines first, the summary last: a post that broke off halfway has no summary yet, and the next
  // run adds only the comments that are missing.
  for (const x of newFindings(made.findings, threads, bot.name)) {
    const content = renderPrFinding(x.says, bot.name);
    await d.tracker.addPrThread(adoProject, repoId, prId, {
      content,
      closed: false,
      at: { file: x.file, line: x.line, version: f.version.id },
    });
  }
  await d.tracker.addPrThread(adoProject, repoId, prId, {
    content: made.summary,
    closed: true,
  });
  return true;
}

/** A thread's text as it compares, however Azure DevOps hands it back. */
const same = (text: string): string => linesOf(text).join('\n');

/** The mark goes on; once more when Azure DevOps did not take it, so a posted version is not read again. */
const done = (d: PrDeps, f: Found, claimId: number): Promise<void> =>
  donePr(d, f.where, claimId, d.person).catch(() =>
    donePr(d, f.where, claimId, d.person),
  );

const newRun = (
  d: Pick<PrDeps, 'newId' | 'now'>,
  o: Pick<TriageJob, 'bot' | 'model' | 'draft' | 'itemId'>,
  f: Found,
): BotRun => ({
  ...(o.draft ? { draft: true } : {}),
  id: d.newId(),
  botId: o.bot.id,
  kind: o.bot.kind,
  itemId: o.itemId,
  itemTitle: f.pr.title,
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
  pr: {
    id: f.pr.id,
    repo: f.pr.repo,
    version: f.version.id,
    url: f.pr.url,
    findings: [],
  },
});

const resultOf = (f: Found, made: Made) => ({
  comment: made.summary,
  custom: { nothing: made.summary === null, tags: [] },
  pr: {
    id: f.pr.id,
    repo: f.pr.repo,
    version: f.version.id,
    url: f.pr.url,
    findings: made.findings,
  },
  sessionId: made.sessionId,
});

export async function prItem(d: PrDeps, o: TriageJob): Promise<TriageResult> {
  await d.wait(Math.floor(d.random() * 2000));
  if (o.signal.aborted) return { outcome: 'stopped', runId: null };
  const f = await find(d, o);
  if (!f) return { outcome: 'lost-claim', runId: null };
  // Pushed to since the look: the new version waits for its own quiet time.
  if (!isQuiet(f.version, f.reviews, d.now()))
    return { outcome: 'lost-claim', runId: null };
  const claimId = await claimPr(
    { tracker: d.tracker, token: token(d) },
    f.where,
    { person: d.person, staleBefore: staleBefore(d) },
  );
  if (claimId === null) return { outcome: 'lost-claim', runId: null };
  const run = newRun(d, o, f);
  let posted = false;
  try {
    await d.store.start(o.project, run);
    const made = await work(d, o, f, run.id);
    if (o.signal.aborted) throw new BotCallFailed('stopped');
    const mine = await post(d, f, o.bot, made);
    posted = true;
    await done(d, f, claimId);
    await d.store.clearItem(o.project, o.itemId);
    await end(d, o, run, {
      outcome: 'posted',
      posted: true,
      ...resultOf(f, made),
      notes:
        made.summary !== null && !mine
          ? [
              ...made.notes,
              'A summary of this version signed as this bot was already there; nothing was posted twice',
            ]
          : made.notes,
    });
    return { outcome: 'posted', runId: run.id };
  } catch (e) {
    if (
      !posted &&
      (o.signal.aborted ||
        (e instanceof BotCallFailed && e.reason === 'stopped'))
    ) {
      await releasePr(d, f.where, claimId);
      await end(d, o, run, { outcome: 'stopped', reason: STOPPED });
      return { outcome: 'stopped', runId: run.id };
    }
    const setup = setupReason(e);
    if (
      setup !== null ||
      posted ||
      !(e instanceof ItemFailure || e instanceof BotCallFailed)
    ) {
      const reason = setup ?? (e instanceof Error ? e.message : String(e));
      await releasePr(d, f.where, claimId);
      await end(d, o, run, { outcome: 'failed', reason });
      return { outcome: 'failed', kind: 'setup', reason, runId: run.id };
    }
    // The version's own fault: noted on the pull request, so no computer tries it more than three times.
    await d.store.itemFailed(o.project, o.itemId);
    await failedPr(d, f.where, claimId);
    await end(d, o, run, { outcome: 'failed', reason: e.message });
    return {
      outcome: 'failed',
      kind: 'item',
      reason: e.message,
      runId: run.id,
    };
  }
}

/** Runs the bot on any open pull request and posts nothing: kept as a run with outcome `tried`. */
export async function tryPr(d: PrDeps, o: TriageJob): Promise<TriageResult> {
  const f = await find(d, o);
  if (!f)
    return {
      outcome: 'failed',
      reason: 'The pull request is not open any more',
      runId: null,
    };
  const run = newRun(d, o, f);
  await d.store.start(o.project, run);
  try {
    const made = await work(d, o, f, run.id);
    await end(d, o, run, {
      outcome: 'tried',
      ...resultOf(f, made),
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

/** Takes the bot's `failed` marks off the pull request's newest version, so it is read once more. */
export async function forgivePr(
  d: {
    tracker: Pick<
      PrDeps['tracker'],
      | 'openPullRequests'
      | 'pullRequestVersions'
      | 'prStatuses'
      | 'deletePrStatus'
    >;
  },
  o: { adoProject: string; itemId: number; botId: string },
): Promise<void> {
  const f = await find(d, { ...o, bot: { id: o.botId } as BotPage });
  if (!f) return;
  const { adoProject, repoId, prId } = f.where;
  for (const s of await d.tracker.prStatuses(adoProject, repoId, prId))
    if (
      s.genre === PR_GENRE &&
      s.name === o.botId &&
      s.version === f.version.id &&
      s.description.startsWith('failed')
    )
      await d.tracker.deletePrStatus(adoProject, repoId, prId, s.id);
}

/** Posts what a try produced, when the pull request still has the version it read. */
export async function postPrTry(
  d: PrDeps,
  o: {
    project: string;
    adoProject: string;
    runId: string;
    bot: Pick<BotPage, 'id' | 'name'>;
  },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const run = d.store.run(o.project, o.runId);
  if (!run || run.outcome !== 'tried' || !run.pr)
    return { ok: false, reason: 'There is nothing to post' };
  if (run.draft) return { ok: false, reason: DRAFT_NOT_POSTED };
  if (run.comment === null)
    return { ok: false, reason: 'The bot had nothing to say' };
  const f = await find(d, {
    adoProject: o.adoProject,
    itemId: run.itemId,
    bot: o.bot as BotPage,
  });
  if (!f) return { ok: false, reason: 'The pull request is not open any more' };
  if (f.version.id !== run.pr.version)
    return {
      ok: false,
      reason: 'The pull request got new commits since this try; try it again',
    };
  const claimId = await claimPr(
    { tracker: d.tracker, token: token(d) },
    f.where,
    { person: d.person, staleBefore: staleBefore(d) },
  );
  if (claimId === null) {
    const state = await d.tracker
      .prStatuses(f.where.adoProject, f.where.repoId, f.where.prId)
      .then((x) => prState(x, f.where, staleBefore(d)))
      .catch(() => null);
    return {
      ok: false,
      reason:
        state && !state.done && !state.claim
          ? 'This version failed three times and is left alone; give it back on its run’s page first'
          : 'This version was checked, or is being checked, by another computer',
    };
  }
  try {
    await post(d, f, o.bot, {
      summary: run.comment,
      findings: run.pr.findings,
    });
    await done(d, f, claimId);
    await d.store.finish(o.project, run.id, {
      outcome: 'posted',
      posted: true,
    });
    return { ok: true };
  } catch (e) {
    await releasePr(d, f.where, claimId);
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
