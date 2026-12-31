import {
  ontologyReady,
  type Brain,
  type BrainJob,
} from '../../../shared/brain';
import {
  FIRST_AT,
  ONTOLOGY_RETRY_MS,
  proposeGaveUp,
  type OntologyRecord,
} from '../../../shared/brainOntology';
import { isShelliePage, isShellieOwnPath } from '../../../shared/shelliePages';
import { isWayPage } from '../../../shared/ways';
import { readWayPages } from '../ways/store';
import type { GitClient } from '../../services/GitClient';
import {
  AZURE_MESSAGE,
  LINK_ANSWERED_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINKS_ASKED_MESSAGE,
  LINKS_ENDED_MESSAGE,
  LINKS_NOTED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
  LIVE_STEPS_KEPT_MESSAGE,
  LIVE_STEPS_OFF_MESSAGE,
  ONTOLOGY_PREFIX,
  PROJECT_PAGES_MESSAGE,
  SERVICES_ANSWERED_MESSAGE,
  SQUASH_MESSAGE,
  TIDY_TAKEN_BACK_MESSAGE,
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAY_SET_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
} from '../brainCommits';
import { keptAtHead } from '../atHead';
import { anyPending, ENDED, PENDING } from '../bookPass';
import type { BrainJobRunner } from '../jobs';
import {
  applyPages,
  pagesAddedSince,
  saveRecord,
  UNSAFE_REASON,
  unsafePage,
  wikiPages,
} from './hooks';
import { mayRename } from '../newCommits';
import { readPages } from '../pages';
import { hasOwnModule, loadOntology } from './modules';
import { readProposal, readRecord } from './proposal';
import { validateOntology } from './validate';

/** Another proposal after this many pages were created or changed by jobs since the last proposal or dismissal. */
export const AGAIN_AFTER = 15;
/** The pages one `/ontology apply` job is given. */
export const APPLY_BATCH = 15;
/** Why a page whose own apply job failed is not tried again. */
export const UNTAGGED_REASON = 'Shellie could not tag this page';
export { FIRST_AT, ONTOLOGY_RETRY_MS };

/**
 * Whether a failed job failed on its pages: a refusal of its output (the guard) or the agent's own failure on that
 * run. Not when it failed before the agent ran, ran out of time, hit a usage or rate limit, the agent program is
 * missing or not signed in, or its model is not offered: those say nothing about the pages.
 */
function failedOnItsPages(
  job: Pick<BrainJob, 'failedIn' | 'error' | 'reason'>,
) {
  if (job.failedIn === 'output') return true;
  if (job.failedIn !== 'agent') return false;
  // A reason that is not the run's own (signed out, missing, out of usage, a model not offered, out of time).
  if (job.reason && job.reason !== 'other') return false;
  return !/timed out|usage limit|rate limit|limit reached|overloaded|was not found|not recognized as/i.test(
    job.error ?? '',
  );
}

/** Whether an ontology job (of a mode, or any) is queued, running or paused among `jobs`. */
export const ontologyJobPending = (
  jobs: readonly BrainJob[],
  mode?: 'propose' | 'apply',
) =>
  jobs.some(
    (j) =>
      j.kind === 'ontology' &&
      PENDING.has(j.status) &&
      (mode === undefined || (j.target ?? 'propose') === mode),
  );

/** Whether Shellie proposes the brain's own ontology now. */
export function shouldPropose(i: {
  pages: number;
  /** Wiki pages created or changed by jobs since the last proposal or dismissal (all of history without either). */
  changedSince: number;
  hasOwnModule: boolean;
  proposalWaiting: boolean;
  record: OntologyRecord | null;
  /** The brain's `proposeOntology`. */
  option: boolean;
  /** Its skills know `/ontology`. */
  ready: boolean;
  /** This machine runs the brain's automatic work. */
  keeper: boolean;
}): boolean {
  if (!i.option || !i.ready || !i.keeper || i.proposalWaiting) return false;
  if (proposeGaveUp(i.record)) return false;
  if (i.pages < FIRST_AT) return false;
  const stamped = !!(i.record?.lastProposalAt || i.record?.dismissedAt);
  if (!stamped && !i.hasOwnModule) return true;
  return i.changedSince >= AGAIN_AFTER;
}

/** The later of the record's last proposal and dismissal; null when neither was. */
function since(r: OntologyRecord): string | null {
  const at = [r.lastProposalAt, r.dismissedAt].filter((x): x is string => !!x);
  return at.length
    ? at.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b))
    : null;
}

/**
 * The wiki pages the tagging may be given: not Shellie's own pages (by their `type:`, or at Shellie's page paths,
 * which the agents are denied) nor the ways of working (denied too), which count as tagged.
 */
async function taggablePages(dir: string): Promise<string[]> {
  return (await readPages(dir))
    .filter(
      (p) => p.path !== 'wiki/index.md' && !isShelliePage(p) && !isWayPage(p),
    )
    .map((p) => p.path);
}

/**
 * Commits that start with `Brain:` but are no job's work on a page: the fold of changes, a tidy taken back, a
 * person's save of the project and repository pages, connecting pages to the parts (one front matter line), and the ways
 * of working.
 */
const NOT_A_JOB: ReadonlySet<string> = new Set([
  AZURE_MESSAGE,
  SERVICES_ANSWERED_MESSAGE,
  SQUASH_MESSAGE,
  TIDY_TAKEN_BACK_MESSAGE,
  PROJECT_PAGES_MESSAGE,
  LINKS_ASKED_MESSAGE,
  LINKS_ENDED_MESSAGE,
  LINKS_NOTED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
  LIVE_STEPS_KEPT_MESSAGE,
  LIVE_STEPS_OFF_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINK_ANSWERED_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
  WAY_SET_MESSAGE,
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
]);

/** The pages of `pagesChangedByJobs` per brain folder, by the HEAD and time they were found for. */
const keptChanged = keptAtHead<ReadonlySet<string>>();

/**
 * Wiki pages that commits of jobs (`Brain: …`, the ontology's own left out) created or changed since `at`. The
 * scheduler asks on every check: after the first one only the new commits are read.
 */
export async function pagesChangedByJobs(
  git: Pick<GitClient, 'run'>,
  dir: string,
  at: string | null,
): Promise<number> {
  // In seconds since the epoch: no time zone or date format for git to read wrong.
  const from = at ? Math.floor(Date.parse(at) / 1000) : NaN;
  const pages = await keptChanged.get(
    git,
    dir,
    String(from),
    (rev) => readChangedByJobs(git, dir, from, rev),
    (had, commits) => {
      const jobs = commits.filter(
        (c) =>
          isJobCommit(c.subject) &&
          (!Number.isFinite(from) || c.committedSecs >= from),
      );
      return jobs.some((c) => mayRename(c))
        ? undefined
        : new Set([
            ...had,
            ...jobs.flatMap((c) =>
              c.files.map((f) => f.path).filter(isJobPage),
            ),
          ]);
    },
  );
  return pages.size;
}

const isJobCommit = (subject: string) =>
  subject.startsWith('Brain:') &&
  !subject.startsWith(ONTOLOGY_PREFIX) &&
  !NOT_A_JOB.has(subject);
const isJobPage = (f: string) => f.startsWith('wiki/') && f.endsWith('.md');

async function readChangedByJobs(
  git: Pick<GitClient, 'run'>,
  dir: string,
  from: number,
  rev: string,
): Promise<Set<string>> {
  const out = await git.run(dir, [
    '-c',
    'core.quotePath=false',
    'log',
    '--format=%x00%s',
    '--name-only',
    ...(Number.isFinite(from) ? [`--since=@${from}`] : []),
    rev,
    '--',
    'wiki',
  ]);
  const pages = new Set<string>();
  for (const chunk of out.split('\0')) {
    const [subject = '', ...files] = chunk.split('\n');
    if (!isJobCommit(subject)) continue;
    for (const f of files) if (isJobPage(f)) pages.add(f);
  }
  return pages;
}

/**
 * The ontology's background work, its state in `brain/ontology.json` so it survives a restart and syncs to the
 * keeper. `ontologyPass` is the scheduler's: the next back-fill batch while `backfill` is set, else a proposal when
 * `shouldPropose` says so; nothing for a day after a failed or stopped job (`failedAt`). `queueBackfill` sets
 * `backfill` on any machine and queues the first batch where this machine runs the brain's automatic work. A done
 * batch does not queue the next: the scheduler's next look does, up to 15 minutes later, so the cost ledger holds the
 * done batch's tokens and the runner's daily cap is checked against them. A batch that failed is offered again one page per job; a page that
 * failed twice, the last time alone, is left unsure. A person who stops an apply ends the back-fill. `runner` is read late: the runner is built with these hooks.
 */
export function createOntologyPass(d: {
  brains: { get: (id: string) => Brain | undefined };
  runner: () => Pick<BrainJobRunner, 'enqueue' | 'jobs'>;
  git: Pick<GitClient, 'run'>;
  /** Whether this machine runs the brain's automatic work: a local brain, or a shared one it keeps. */
  automatic: (brainId: string) => boolean;
  now?: () => number;
}) {
  const now = d.now ?? (() => Date.now());
  // Brain ids with a pass in flight: one at a time per brain.
  const checking = new Set<string>();

  const ontologyPending = (id: string) =>
    ontologyJobPending(d.runner().jobs(id));
  const waits = (r: OntologyRecord) =>
    r.failedAt !== null && now() - Date.parse(r.failedAt) < ONTOLOGY_RETRY_MS;
  const runsHere = (b: Brain | undefined): b is Brain =>
    !!b && !b.archived && ontologyReady(b) && d.automatic(b.id);

  /** Queues the back-fill's next job, or ends the back-fill when no page is left; settles once queued or skipped. */
  const next = async (b: Brain, byHand: boolean): Promise<void> => {
    if (ontologyPending(b.id)) return;
    const record = await readRecord(b.path);
    if (!record.backfill || waits(record)) return;
    if (!(await hasOwnModule(b.path))) {
      await saveRecord(d.git, b.path, (r) => ({ ...r, backfill: false }));
      return;
    }
    const offered = new Set(record.offered);
    // A page written after the accept followed the module already: it is not the back-fill's.
    const added = await pagesAddedSince(d.git, b.path, record.acceptedAt);
    const left = (await taggablePages(b.path)).filter(
      (p) => !offered.has(p) && !added.has(p),
    );
    const unsafe = left.filter(unsafePage);
    const safe = left.filter((p) => !unsafePage(p));
    // A page of a failed batch goes alone; otherwise the next batch.
    const retry = record.failed.find((p) => safe.includes(p));
    const batch = retry ? [retry] : safe.slice(0, APPLY_BATCH);
    if (unsafe.length || !batch.length)
      await saveRecord(d.git, b.path, (r) => ({
        ...r,
        offered: [...new Set([...r.offered, ...unsafe])],
        unsure: [
          ...r.unsure.filter((u) => !unsafe.includes(u.page)),
          ...unsafe.map((page) => ({ page, reason: UNSAFE_REASON })),
        ],
        ...(batch.length ? {} : { backfill: false, failed: [] }),
      }));
    // Judged after the reads and queued in the same turn, so nothing queues in between.
    if (!batch.length || ontologyPending(b.id)) return;
    d.runner().enqueue(b.id, 'ontology', null, {
      background: true,
      target: 'apply',
      input: JSON.stringify(batch),
      ...(byHand ? { byHand: true } : {}),
    });
  };

  /** A person asked for the back-fill that is under way: its next batch waits for no budget either. */
  const lastApplyByHand = (id: string): boolean =>
    d
      .runner()
      .jobs(id)
      .filter((j) => j.kind === 'ontology' && j.target === 'apply' && j.endedAt)
      .sort((x, y) => y.endedAt!.localeCompare(x.endedAt!))[0]?.byHand === true;

  /** Starts the back-fill of the brain's own module (after an accept); settles once recorded and, here, queued. */
  const queueBackfill = async (id: string): Promise<void> => {
    const b = d.brains.get(id);
    if (!b || b.archived || !(await hasOwnModule(b.path))) return;
    if (!(await readRecord(b.path)).backfill)
      await saveRecord(d.git, b.path, (r) => ({ ...r, backfill: true }));
    if (runsHere(b)) await next(b, true);
  };

  /**
   * Tagging a person asked for after editing the ontology: `all` offers every page again, `unfit` only the pages the
   * check has a finding on (every other page is marked offered, so the back-fill's own selection leaves it out).
   * Gives how many pages that is; with none, nothing is recorded or queued.
   */
  const queueTagging = async (
    id: string,
    which: 'unfit' | 'all',
  ): Promise<number> => {
    const b = d.brains.get(id);
    if (!b || b.archived || !(await hasOwnModule(b.path))) return 0;
    const all = await taggablePages(b.path);
    let offered: string[] = [];
    if (which === 'unfit') {
      const { ontology, problems } = await loadOntology(b.path);
      const pages = await readPages(b.path);
      const bad = new Set(
        validateOntology(ontology, problems, pages).issues.map((i) => i.page),
      );
      offered = all.filter((p) => !bad.has(p));
    }
    // As the back-fill selects: a page written after the ontology last changed followed it already.
    const record = await readRecord(b.path);
    const added = await pagesAddedSince(d.git, b.path, record.acceptedAt);
    const given = new Set(offered);
    const left = all.filter((p) => !given.has(p) && !added.has(p)).length;
    if (left === 0) return 0;
    await saveRecord(d.git, b.path, (r) => ({
      ...r,
      offered,
      unsure: [],
      failed: [],
      failedAt: null,
      backfill: true,
    }));
    if (runsHere(b)) await next(b, true);
    return left;
  };

  /**
   * What a failed or stopped job leaves in the record. A stopped apply ends the back-fill (a person stopped it), with
   * no wait; a stopped proposal counts as a dismissal (`dismissedAt`), with no wait either. Any other ends in the
   * one-day wait. A proposal Shellie started by itself whose agent ran counts towards `PROPOSE_GIVE_UP`. A failed
   * apply's pages are tried again alone, and a page that already failed once (in a batch or alone) and fails alone is
   * left unsure; only when it failed on its pages (`failedOnItsPages`): otherwise no page changes state.
   */
  const failed = (job: BrainJob): Promise<unknown> => {
    const b = d.brains.get(job.brainId);
    if (!b) return Promise.resolve();
    const at = new Date(now()).toISOString();
    if (job.status === 'stopped')
      return saveRecord(d.git, b.path, (r) =>
        job.target === 'apply'
          ? { ...r, backfill: false }
          : { ...r, dismissedAt: at },
      );
    if (job.target !== 'apply') {
      const counts = !job.byHand && job.failedIn !== 'start';
      return saveRecord(d.git, b.path, (r) => ({
        ...r,
        failedAt: at,
        ...(counts ? { proposeFailures: r.proposeFailures + 1 } : {}),
      }));
    }
    let pages: string[] = [];
    if (failedOnItsPages(job))
      try {
        pages = applyPages(job);
      } catch {
        pages = [];
      }
    return saveRecord(d.git, b.path, (r) => {
      const page = pages.length === 1 ? pages[0] : null;
      if (page === null || !r.failed.includes(page))
        return {
          ...r,
          failedAt: at,
          failed: [...new Set([...r.failed, ...pages])],
        };
      return {
        ...r,
        failedAt: at,
        failed: r.failed.filter((p) => p !== page),
        offered: [...new Set([...r.offered, page])],
        unsure: [
          ...r.unsure.filter((u) => u.page !== page),
          { page, reason: UNTAGGED_REASON },
        ],
      };
    });
  };

  const propose = async (
    b: Brain,
    record: OntologyRecord,
  ): Promise<boolean> => {
    // The cheap reads first: most ticks end here.
    if (!b.options.proposeOntology) return false;
    // Shellie's own pages and the ways of working are not the brain's knowledge: saving them never brings a proposal
    // nearer.
    const ways = new Set((await readWayPages(b.path)).map((w) => w.page));
    const pages = (await wikiPages(b.path)).filter(
      (p) => !isShellieOwnPath(p) && !ways.has(p),
    ).length;
    if (pages < FIRST_AT) return false;
    return shouldPropose({
      pages,
      changedSince: await pagesChangedByJobs(d.git, b.path, since(record)),
      hasOwnModule: await hasOwnModule(b.path),
      proposalWaiting: (await readProposal(b.path)).status !== 'none',
      record,
      option: b.options.proposeOntology,
      ready: ontologyReady(b),
      keeper: d.automatic(b.id),
    });
  };

  return {
    queueBackfill,
    queueTagging,

    /** Queues the back-fill's next batch or the brain's proposal when one is due; settles once queued or skipped. */
    ontologyPass: async (id: string): Promise<void> => {
      if (checking.has(id)) return;
      checking.add(id);
      try {
        const b = d.brains.get(id);
        if (!runsHere(b) || anyPending(d.runner(), id)) return;
        const record = await readRecord(b.path);
        if (waits(record)) return;
        if (record.backfill) {
          await next(b, lastApplyByHand(id));
          return;
        }
        if (!(await propose(b, record)) || anyPending(d.runner(), id)) return;
        d.runner().enqueue(id, 'ontology', null, {
          background: true,
          target: 'propose',
        });
      } finally {
        checking.delete(id);
      }
    },

    /** Whether an ontology job of the brain is queued, running or paused. */
    passRunning: ontologyPending,

    /**
     * After an ontology job: a failed or stopped one is recorded (the wait, a failed batch's pages); settles once
     * recorded. A done apply queues nothing: the scheduler's next `ontologyPass` queues the next batch.
     */
    afterJob: (job: BrainJob): Promise<unknown> =>
      job.kind === 'ontology' && ENDED.has(job.status) && job.status !== 'done'
        ? failed(job)
        : Promise.resolve(),
  };
}
