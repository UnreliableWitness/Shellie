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
} from '../../../shared/botPr';
import type { ItemDetails } from '../../../shared/tracker';
import type { BotPr, BotPrVersion } from '../../services/AdoClient';
import type { ItemsPart, MarksPart, PullsPart } from '../../trackers/Tracker';
import type { BotRun } from '../BotStore';
import {
  ItemFailure,
  postTried,
  runBot,
  SetupFailure,
  tryBot,
  type BotJob,
  type BotPath,
  type BotResult,
  type RunDeps,
} from '../run/driver';
import { STALE_CLAIM_MS } from '../run/itemLock';
import {
  prLock,
  prState,
  reviewedVersions,
  isFree,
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

export type PrDeps = RunDeps & {
  /** Six hex characters no other claim has; random when left out. */
  claimToken?: () => string;
  tracker: {
    pulls: Pick<
      PullsPart,
      'open' | 'versions' | 'workItems' | 'threadTexts' | 'addThread'
    >;
    marks: Pick<MarksPart, 'prStatuses' | 'addPrStatus' | 'deletePrStatus'>;
    items: Pick<ItemsPart, 'details'>;
  };
  /** The colleague's clone of a repository of the project, by its Azure DevOps name; null when there is none. */
  clone: (repo: string) => Promise<string | null>;
  prepare: (o: {
    pr: BotPr;
    version: BotPrVersion;
    repoPath: string;
    reads: readonly BotRead[];
    items: { id: number; details: ItemDetails }[];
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

/** A pull request's newest version as a look found it, by pull request number, for the head it had then. */
export type PrSeen = Map<number, { head: string; version: BotPrVersion }>;

/** The pull requests the bot should run on now, oldest first. */
export async function lookPrs(
  d: Pick<PrDeps, 'tracker' | 'clone' | 'now'>,
  o: {
    adoProject: string;
    bot: Pick<BotPage, 'id' | 'since'>;
    /** Keys (`prKey`) this computer leaves for now. */
    skip: number[];
    /** What earlier looks of this bot found: the versions are asked again only when the head moved. */
    seen?: PrSeen;
  },
): Promise<{ itemId: number; takeOver: boolean }[]> {
  const open = (await d.tracker.pulls.open(o.adoProject))
    .slice(0, PRS_LOOKED)
    .reverse();
  if (o.seen)
    for (const id of o.seen.keys())
      if (!open.some((p) => p.id === id)) o.seen.delete(id);
  const out: { itemId: number; takeOver: boolean }[] = [];
  const clones = new Map<string, string | null>();
  for (const pr of open) {
    if (o.skip.includes(prKey(pr.id))) continue;
    if (!clones.has(pr.repo)) clones.set(pr.repo, await d.clone(pr.repo));
    // Left for a colleague's computer that has the repository.
    if (!clones.get(pr.repo)) continue;
    const known = o.seen?.get(pr.id);
    let version: BotPrVersion | null;
    if (pr.head !== null && known?.head === pr.head) version = known.version;
    else {
      version = latest(
        await d.tracker.pulls.versions(o.adoProject, pr.repoId, pr.id),
      );
      // Kept only when the newest version is that head: a push whose version is not listed yet is asked again.
      if (pr.head !== null && version?.head === pr.head)
        o.seen?.set(pr.id, { head: pr.head, version });
      else o.seen?.delete(pr.id);
    }
    // Opened, or pushed to, after the bot's date.
    if (!version || !(Date.parse(version.createdAt) >= Date.parse(o.bot.since)))
      continue;
    // Too fresh even for a first review is too fresh for any later one: its statuses can wait.
    if (!isQuiet(version, 0, d.now())) continue;
    const statuses = await d.tracker.marks.prStatuses(
      o.adoProject,
      pr.repoId,
      pr.id,
    );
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
    tracker: {
      pulls: Pick<PullsPart, 'open' | 'versions'>;
      marks: Pick<MarksPart, 'prStatuses'>;
    };
  },
  o: Pick<BotJob, 'adoProject' | 'itemId'> & { bot: Pick<BotPage, 'id'> },
): Promise<Found | null> {
  const id = prOfKey(o.itemId);
  const pr = (await d.tracker.pulls.open(o.adoProject)).find(
    (p) => p.id === id,
  );
  if (!pr) return null;
  const versions = await d.tracker.pulls.versions(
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
    await d.tracker.marks.prStatuses(o.adoProject, pr.repoId, pr.id),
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
  summary: string | null;
  findings: PrFinding[];
  pr: NonNullable<BotRun['pr']>;
  notes: string[];
};
type Folder = PrFolder & { followUp: boolean };

/** A thread's text as it compares, however Azure DevOps hands it back. */
const same = (text: string): string => linesOf(text).join('\n');

/** The bot's path through the driver, for the bot as `bot` has it (its name). */
function prPath(
  d: PrDeps,
  bot: Pick<BotPage, 'id' | 'name'>,
): BotPath<Found, Folder, Made> {
  const lock = prLock<Found>({
    tracker: d.tracker,
    token: token(d),
    person: d.person,
    staleBefore: () => staleBefore(d),
  });
  return {
    find: (o) => find(d, { ...o, bot }),
    gone: 'The pull request is not open any more',
    // Pushed to since the look: the new version waits for its own quiet time.
    due: (f) => isQuiet(f.version, f.reviews, d.now()),
    lock,
    about: (f) => ({ title: f.pr.title, record: { pr: prOf(f, []) } }),
    async prepare(f, job) {
      const blocks = blocksOf(job.bot);
      const repoPath = await d.clone(f.pr.repo);
      if (!repoPath)
        throw new SetupFailure(
          `This computer has no clone of ${f.pr.repo}, the pull request’s repository`,
        );
      const items: { id: number; details: ItemDetails }[] = [];
      if (blocks.reads.includes('work-items'))
        for (const id of (
          await d.tracker.pulls.workItems(job.adoProject, f.pr.repoId, f.pr.id)
        ).slice(0, 5)) {
          const details = await d.tracker.items
            .details({ place: job.adoProject, id })
            .catch(() => null);
          if (details) items.push({ id, details });
        }
      try {
        const folder = await d.prepare({
          pr: f.pr,
          version: f.version,
          repoPath,
          reads: blocks.reads,
          items,
          since: f.last && { version: f.last.id, head: f.last.head },
          signal: job.signal,
        });
        return { folder: { ...folder, followUp: f.last !== null } };
      } catch (e) {
        // The branch moved, or the fetch did not get through: this version's fault, not the setup's.
        if (e instanceof Error && e.message === NOT_FETCHED)
          throw new ItemFailure(NOT_FETCHED);
        if (e instanceof FetchFailed) throw new SetupFailure(e.message);
        throw e;
      }
    },
    prompt: (folder, f, job) =>
      prPrompt({
        name: job.bot.name,
        job: job.bot.job,
        reads: blocksOf(job.bot).reads,
        out: folder.out,
        repo: folder.repo,
        items: folder.items,
        cut: folder.cut,
        brain: folder.brain,
        followUp: f.last && {
          version: f.last.id,
          diff: folder.since !== null,
        },
      }),
    isReport: isPrReport,
    async decide(written, folder, f, job) {
      const report = checkPrReport(written, {
        inChange: folder.inChange,
        repo: folder.repo,
      });
      if ('failed' in report)
        throw new ItemFailure(`The bot handed back ${report.failed}`);
      const notes: string[] = [];
      if (!report.nothing && report.dropped > 0)
        notes.push(
          `${report.dropped} ${report.dropped === 1 ? 'comment was' : 'comments were'} left out: on a line the change does not have, or more than a bot may leave`,
        );
      let findings = report.nothing ? [] : report.findings;
      if (folder.followUp && !report.nothing) {
        // A later review says only what is new: what this bot said before on the pull request is left out, then three at most.
        const fresh = newFindings(
          findings,
          await d.tracker.pulls.threadTexts(
            job.adoProject,
            f.pr.repoId,
            f.pr.id,
          ),
          job.bot.name,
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
      const quiet =
        report.nothing || (folder.followUp && findings.length === 0);
      return {
        summary: quiet
          ? null
          : renderPrSummary(
              { summary: report.summary, findings: findings.length },
              {
                name: job.bot.name,
                person: d.person,
                version: f.version.id,
                ...(f.last ? { since: f.last.id } : {}),
              },
            ),
        findings,
        pr: prOf(f, findings),
        notes,
      };
    },
    record: (made) => ({
      comment: made.summary,
      custom: { nothing: made.summary === null, tags: [] },
      pr: made.pr,
    }),
    // The comments on lines, then the summary; the version's mark is the lock's `done`.
    async post(f, made) {
      const mine = await post(d, f, bot, made);
      return {
        notes:
          made.summary !== null && !mine
            ? [
                'A summary of this version signed as this bot was already there; nothing was posted twice',
              ]
            : [],
      };
    },
    tried: {
      made: (run) =>
        run.pr
          ? {
              summary: run.comment,
              findings: run.pr.findings,
              pr: run.pr,
              notes: [],
            }
          : null,
      refuse: (_run, made) =>
        made.summary === null ? 'The bot had nothing to say' : null,
      check: (f, run) =>
        f.version.id !== run.pr?.version
          ? 'The pull request got new commits since this try; try it again'
          : null,
      async lost(f) {
        const state = await d.tracker.marks
          .prStatuses(f.where.adoProject, f.where.repoId, f.where.prId)
          .then((x) => prState(x, f.where, staleBefore(d)))
          .catch(() => null);
        return state && !state.done && !state.claim
          ? 'This version failed three times and is left alone; give it back on its run’s page first'
          : 'This version was checked, or is being checked, by another computer';
      },
    },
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
  const threads = await d.tracker.pulls.threadTexts(adoProject, repoId, prId);
  if (threads.some((t) => isPrSummary(t.text, bot.name, f.version.id)))
    return false;
  // The comments on lines first, the summary last: a post that broke off halfway has no summary yet, and the next
  // run adds only the comments that are missing.
  for (const x of newFindings(made.findings, threads, bot.name)) {
    const content = renderPrFinding(x.says, bot.name);
    await d.tracker.pulls.addThread(adoProject, repoId, prId, {
      content,
      closed: false,
      at: { file: x.file, line: x.line, version: f.version.id },
    });
  }
  await d.tracker.pulls.addThread(adoProject, repoId, prId, {
    content: made.summary,
    closed: true,
  });
  return true;
}

const prOf = (f: Found, findings: PrFinding[]): NonNullable<BotRun['pr']> => ({
  id: f.pr.id,
  repo: f.pr.repo,
  version: f.version.id,
  url: f.pr.url,
  findings,
});

export const prItem = (d: PrDeps, o: BotJob): Promise<BotResult> =>
  runBot(d, prPath(d, o.bot), o);

/** Runs the bot on any open pull request and posts nothing: kept as a run with outcome `tried`. */
export const tryPr = (d: PrDeps, o: BotJob): Promise<BotResult> =>
  tryBot(d, prPath(d, o.bot), o);

/** Takes the bot's `failed` marks off the pull request's newest version, so it is read once more. */
export async function forgivePr(
  d: {
    tracker: {
      pulls: Pick<PullsPart, 'open' | 'versions'>;
      marks: Pick<MarksPart, 'prStatuses' | 'deletePrStatus'>;
    };
  },
  o: { adoProject: string; itemId: number; botId: string },
): Promise<void> {
  const f = await find(d, { ...o, bot: { id: o.botId } });
  if (!f) return;
  const { adoProject, repoId, prId } = f.where;
  for (const s of await d.tracker.marks.prStatuses(adoProject, repoId, prId))
    if (
      s.genre === PR_GENRE &&
      s.name === o.botId &&
      s.version === f.version.id &&
      s.description.startsWith('failed')
    )
      await d.tracker.marks.deletePrStatus(adoProject, repoId, prId, s.id);
}

/** Posts what a try produced, when the pull request still has the version it read. */
export const postPrTry = (
  d: PrDeps,
  o: {
    project: string;
    adoProject: string;
    runId: string;
    bot: Pick<BotPage, 'id' | 'name'>;
  },
) => postTried(d, prPath(d, o.bot), o);
