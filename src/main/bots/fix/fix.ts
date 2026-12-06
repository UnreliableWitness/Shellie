import { blocksOf, type BotPage, type BotRead } from '../../../shared/bots';
import {
  buildKey,
  buildMark,
  buildMarks,
  buildOfKey,
  FIX_LIMITS,
  type FixResult,
  fixText,
} from '../../../shared/botFix';
import type { BotBuild } from '../../services/AdoClient';
import type { Tracker } from '../../trackers/Tracker';
import type { BotRun } from '../BotStore';
import { BotCallFailed } from '../opencodeBot';
import { FetchFailed, NOT_FETCHED } from '../pr/prepare';
import { readReport, reportSaid } from '../report';
import {
  end,
  ItemFailure,
  RUN_TIMEOUT_MS,
  SetupFailure,
  setupReason,
  STOPPED,
  WRONG_MODEL,
  type TriageDeps,
  type TriageJob,
  type TriageResult,
} from '../triage';
import {
  BRANCH_MOVED,
  GIT_TOUCHED,
  ONLY_PIPELINE,
  TOO_LARGE,
  type Collected,
  type FixFolder,
  type FixStep,
} from './prepare';
import { fixPrompt } from './prompt';

/**
 * A run of a bot that starts on a failed build: once per build, across computers.
 *
 *   look     the project's failed builds since the bot's date, of a pull request or of a repository's main branch,
 *            in a repository this computer has a clone of, that are still the newest of their pipeline there and
 *            have no mark of the bot
 *   claim    the mark: a git ref in the build's repository that can be made only once (`buildMark`)
 *   run      an agent in a worktree at the commit the build ran on, with the failed steps' logs; it may edit there
 *   collect  Shellie puts back what a fix may not change and makes one commit of the rest, kept in the clone
 *   wait     the fix waits on this computer for its colleague: push, open a pull request, or discard (`act.ts`)
 *
 * A build is tried once: a mark is never taken back, and a run that failed leaves the build alone.
 */
export const BUILDS_LOOKED = 30;

export type FixDeps = Pick<
  TriageDeps,
  'store' | 'call' | 'usage' | 'wait' | 'random' | 'now' | 'newId' | 'onLine'
> & {
  tracker: Pick<
    Tracker,
    | 'failedBuilds'
    | 'isNewestBuild'
    | 'failedBuildSteps'
    | 'buildLog'
    | 'pipelineFile'
    | 'createRef'
    | 'deleteRef'
    | 'refsUnder'
  >;
  /** The colleague's clone of a repository of the project, by its Azure DevOps name; null when there is none. */
  clone: (repo: string) => Promise<string | null>;
  /** The main branch of a clone. */
  mainBranch: (repoPath: string) => Promise<string>;
  prepare: (o: {
    build: BotBuild;
    steps: FixStep[];
    repoPath: string;
    reads: readonly BotRead[];
    signal: AbortSignal;
  }) => Promise<FixFolder>;
  collect: (o: {
    folder: FixFolder;
    repoPath: string;
    runId: string;
    base: string;
    subject: string;
    body: string;
    pipelineFile: string | null;
  }) => Promise<Collected>;
  /** The colleague whose computer this is. */
  person: string;
};

const DAY_MS = 24 * 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const sameDay = (a: string, ms: number) =>
  a.slice(0, 10) === iso(ms).slice(0, 10);
const refOf = (b: BotBuild) =>
  b.prId === null ? `refs/heads/${b.branch}` : `refs/pull/${b.prId}/merge`;

/** The fixes this computer made today for a branch: what stops a bot from fixing its own fixes in a loop. */
const fixedToday = (
  d: Pick<FixDeps, 'store' | 'now'>,
  project: string,
  b: Pick<BotBuild, 'repo' | 'branch'>,
) =>
  d.store
    .runs(project)
    .filter(
      (r) =>
        r.fix?.commit &&
        r.fix.repo === b.repo &&
        r.fix.branch === b.branch &&
        sameDay(r.startedAt, d.now()),
    );

/** The builds the bot should run on now, oldest first. */
export async function lookBuilds(
  d: Pick<FixDeps, 'tracker' | 'clone' | 'mainBranch' | 'store' | 'now'>,
  o: {
    project: string;
    adoProject: string;
    bot: Pick<BotPage, 'id' | 'since'>;
    /** Keys (`buildKey`) this computer leaves for now. */
    skip: number[];
  },
): Promise<{ itemId: number; takeOver: boolean }[]> {
  const failed = (await d.tracker.failedBuilds(o.adoProject, o.bot.since))
    .slice(0, BUILDS_LOOKED)
    .reverse();
  const out: { itemId: number; takeOver: boolean }[] = [];
  const clones = new Map<string, { path: string; main: string } | null>();
  const marks = new Map<string, Set<string>>();
  for (const b of failed) {
    if (o.skip.includes(buildKey(b.id))) continue;
    if (!clones.has(b.repo)) {
      const path = await d.clone(b.repo);
      clones.set(
        b.repo,
        path ? { path, main: await d.mainBranch(path) } : null,
      );
    }
    const clone = clones.get(b.repo);
    // Left for a colleague's computer that has the repository.
    if (!clone) continue;
    // A pull request's build, or the main branch's: no other branch has someone waiting for a fix.
    if (b.prId === null && b.branch !== clone.main) continue;
    if (fixedToday(d, o.project, b).length >= FIX_LIMITS.perBranchPerDay)
      continue;
    if (!marks.has(b.repoId))
      marks.set(
        b.repoId,
        new Set(
          await d.tracker.refsUnder(
            o.adoProject,
            b.repoId,
            buildMarks(o.bot.id),
          ),
        ),
      );
    if (
      marks.get(b.repoId)?.has(buildMark(o.bot.id, b.id).replace(/^refs\//, ''))
    )
      continue;
    // A newer build of the pipeline there says more than this one.
    if (
      !(await d.tracker.isNewestBuild(o.adoProject, {
        pipelineId: b.pipelineId,
        ref: refOf(b),
        buildId: b.id,
      }))
    )
      continue;
    out.push({ itemId: buildKey(b.id), takeOver: false });
  }
  return out;
}

/** A build by its key. A try may be on one from before the bot was added: the window is the try list's. */
const find = async (
  d: Pick<FixDeps, 'tracker' | 'now'>,
  o: Pick<TriageJob, 'adoProject' | 'itemId' | 'bot'>,
): Promise<BotBuild | null> =>
  (
    await d.tracker.failedBuilds(
      o.adoProject,
      iso(
        Math.min(
          Date.parse(o.bot.since),
          d.now() - FIX_LIMITS.tryDays * DAY_MS,
        ),
      ),
    )
  ).find((b) => b.id === buildOfKey(o.itemId)) ?? null;

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
/** Whether an object a model said is a fix's report. */
export const isFixReport = (r: Record<string, unknown>): boolean =>
  typeof r.why === 'string' || r.nothing === true;

const fixOf = (b: BotBuild, more: Partial<FixResult> = {}): FixResult => ({
  buildId: b.id,
  buildNumber: b.number,
  pipeline: b.pipeline,
  repo: b.repo,
  repoId: b.repoId,
  branch: b.branch,
  prId: b.prId,
  url: b.url,
  step: '',
  why: '',
  base: b.commit,
  commit: null,
  files: [],
  left: [],
  diff: '',
  state: null,
  ...more,
});

type Made = { fix: FixResult; sessionId: string | null; notes: string[] };

/** The logs, the worktree, the agent, the commit. Nothing reaches Azure DevOps. */
async function work(
  d: FixDeps,
  o: TriageJob,
  b: BotBuild,
  runId: string,
): Promise<Made> {
  const blocks = blocksOf(o.bot);
  const repoPath = await d.clone(b.repo);
  if (!repoPath)
    throw new SetupFailure(
      `This computer has no clone of ${b.repo}, the build’s repository`,
    );
  const failed = await d.tracker.failedBuildSteps(o.adoProject, b.id);
  if (failed.length === 0)
    throw new ItemFailure('The build names no step that failed');
  const steps: FixStep[] = [];
  for (const s of failed.slice(0, 3))
    steps.push({
      name: s.name,
      issues: s.issues,
      lines:
        s.logId === null
          ? []
          : await d.tracker.buildLog(o.adoProject, b.id, s.logId),
    });
  // The same step failing again on a branch this computer already fixed today is not fixed twice.
  const again = fixedToday(d, o.project, b).find(
    (r) => r.fix?.step === steps[0].name,
  );
  if (again)
    return {
      fix: fixOf(b, {
        step: steps[0].name,
        why: `${steps[0].name} failed again after today’s fix for this branch; it is left for a person.`,
      }),
      sessionId: null,
      notes: [],
    };
  let folder: FixFolder;
  try {
    folder = await d.prepare({
      build: b,
      steps,
      repoPath,
      reads: blocks.reads,
      signal: o.signal,
    });
  } catch (e) {
    if (e instanceof FetchFailed) throw new SetupFailure(e.message);
    if (e instanceof Error && e.message === NOT_FETCHED)
      throw new ItemFailure(NOT_FETCHED);
    if (e instanceof Error && e.message === BRANCH_MOVED)
      return {
        fix: fixOf(b, { step: steps[0].name, why: `${BRANCH_MOVED}.` }),
        sessionId: null,
        notes: [],
      };
    throw e;
  }
  let said: unknown = null;
  const called = await d.call({
    runId,
    model: o.model,
    work: folder.work,
    out: folder.out,
    edit: true,
    prompt: fixPrompt({
      name: o.bot.name,
      job: o.bot.job,
      reads: blocks.reads,
      out: folder.out,
      logs: folder.logs,
      merge: b.prId !== null,
      cut: folder.cut,
    }),
    timeoutMs: RUN_TIMEOUT_MS,
    signal: o.signal,
    onLine: (line: string) => {
      said = reportSaid(line, isFixReport) ?? said;
      d.onLine?.(runId, line);
    },
  });
  await d.store.finish(o.project, runId, { sessionId: called.sessionId });
  if (called.others.length > 0) throw new SetupFailure(WRONG_MODEL);
  const written = await readReport(folder.out);
  const report = obj(written ?? said);
  const why =
    report && typeof report.why === 'string'
      ? fixText(report.why, FIX_LIMITS.why)
      : '';
  if (!report || why === '')
    throw new ItemFailure('The bot handed back no report');
  const named = typeof report.step === 'string' ? report.step.trim() : '';
  const step = fixText(
    steps.find((s) => s.name === named)?.name ?? steps[0].name,
    FIX_LIMITS.step,
  );
  // Without it Shellie cannot tell whether the fix edits the check itself.
  const pipelineFile = await d.tracker
    .pipelineFile(o.adoProject, b.pipelineId)
    .catch(() => {
      throw new ItemFailure('The pipeline’s own file could not be looked up');
    });
  let got: Collected;
  try {
    got = await d.collect({
      folder,
      repoPath,
      runId,
      base: b.commit,
      subject: `Fix build ${b.number}: ${step}`,
      body: `${why}\n\nMade by ${fixText(o.bot.name, 80)}, a Shellie bot, from the log of build ${b.number}. Shellie did not build or test this fix; the next build will.`,
      pipelineFile,
    });
  } catch (e) {
    if (
      e instanceof Error &&
      (e.message === GIT_TOUCHED ||
        e.message === ONLY_PIPELINE ||
        e.message === TOO_LARGE)
    )
      throw new ItemFailure(e.message);
    throw e;
  }
  return {
    fix: fixOf(b, {
      step,
      why,
      commit: got.commit,
      files: got.files,
      left: got.left,
      diff: got.diff,
      state: got.commit === null ? null : 'waiting',
    }),
    sessionId: called.sessionId,
    notes: [
      ...(written === null
        ? ['The bot said its report instead of writing the file']
        : []),
      ...(got.left.length > 0
        ? [
            `Left as they were: ${got.left.join(', ')} (a fix may not change the pipeline, hooks or an agent’s settings)`,
          ]
        : []),
    ],
  };
}

const newRun = (
  d: Pick<FixDeps, 'newId' | 'now'>,
  o: Pick<TriageJob, 'bot' | 'model' | 'draft' | 'itemId'>,
  b: BotBuild,
): BotRun => ({
  ...(o.draft ? { draft: true } : {}),
  id: d.newId(),
  botId: o.bot.id,
  kind: o.bot.kind,
  itemId: o.itemId,
  itemTitle: `${b.pipeline} ${b.number} on ${b.branch}`,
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
  fix: fixOf(b),
});

const failure = async (
  d: FixDeps,
  o: TriageJob,
  run: BotRun,
  e: unknown,
): Promise<TriageResult> => {
  if (
    o.signal.aborted ||
    (e instanceof BotCallFailed && e.reason === 'stopped')
  ) {
    await end(d, o, run, { outcome: 'stopped', reason: STOPPED });
    return { outcome: 'stopped', runId: run.id };
  }
  const setup = setupReason(e);
  const reason = setup ?? (e instanceof Error ? e.message : String(e));
  await end(d, o, run, { outcome: 'failed', reason });
  return setup !== null ||
    !(e instanceof ItemFailure || e instanceof BotCallFailed)
    ? { outcome: 'failed', kind: 'setup', reason, runId: run.id }
    : { outcome: 'failed', kind: 'item', reason, runId: run.id };
};

export async function fixItem(d: FixDeps, o: TriageJob): Promise<TriageResult> {
  await d.wait(Math.floor(d.random() * 2000));
  if (o.signal.aborted) return { outcome: 'stopped', runId: null };
  const b = await find(d, o);
  if (!b) return { outcome: 'lost-claim', runId: null };
  // The mark is the claim: of the computers that try, one makes it.
  if (
    !(await d.tracker.createRef(
      o.adoProject,
      b.repoId,
      buildMark(o.bot.id, b.id),
      b.commit,
    ))
  )
    return { outcome: 'lost-claim', runId: null };
  const run = newRun(d, o, b);
  try {
    await d.store.start(o.project, run);
    const made = await work(d, o, b, run.id);
    await end(d, o, run, {
      outcome: 'posted',
      posted: true,
      fix: made.fix,
      custom: { nothing: made.fix.commit === null, tags: [] },
      sessionId: made.sessionId,
      notes: made.notes,
    });
    return { outcome: 'posted', runId: run.id };
  } catch (e) {
    const r = await failure(d, o, run, e);
    if (r.outcome === 'failed' && r.kind === 'item')
      await d.store.itemFailed(o.project, o.itemId);
    // Stopped, asleep, the limit, no clone, no agent: this computer's reasons, not the build's. The mark goes back
    // (only while it still holds what this computer wrote) so a computer, this one later or another, can fix it.
    else
      await d.tracker
        .deleteRef(o.adoProject, b.repoId, buildMark(o.bot.id, b.id), b.commit)
        .catch(() => false);
    return r;
  }
}

/** Runs the bot on any failed build without the mark: the fix it makes waits like any other. */
export async function tryFix(d: FixDeps, o: TriageJob): Promise<TriageResult> {
  const b = await find(d, o);
  if (!b)
    return {
      outcome: 'failed',
      reason: 'That failed build is not among the newest any more',
      runId: null,
    };
  const run = newRun(d, o, b);
  try {
    await d.store.start(o.project, run);
    const made = await work(d, o, b, run.id);
    await end(d, o, run, {
      outcome: 'tried',
      fix: made.fix,
      custom: { nothing: made.fix.commit === null, tags: [] },
      sessionId: made.sessionId,
      notes: made.notes,
    });
    return { outcome: 'tried', runId: run.id };
  } catch (e) {
    const r = await failure(d, o, run, e);
    return r.outcome === 'failed'
      ? { outcome: 'failed', reason: r.reason, runId: run.id }
      : r;
  }
}
