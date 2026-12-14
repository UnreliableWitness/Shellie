import {
  ontologyReady,
  type Brain,
  type BrainJob,
} from '../../../shared/brain';
import type { OntologyRecord } from '../../../shared/brainOntology';
import type { GitClient } from '../../services/GitClient';
import { ONTOLOGY_PREFIX } from '../brainCommits';
import { PENDING } from '../bookPass';
import type { BrainJobRunner } from '../jobs';
import { saveRecord, UNSAFE_REASON, unsafePage, wikiPages } from './hooks';
import { loadOntology } from './modules';
import { readProposal, readRecord } from './proposal';

/** A brain gets its first proposal from this many wiki pages. */
export const FIRST_AT = 20;
/** Another proposal after this many pages were created or changed by jobs since the last proposal or dismissal. */
export const AGAIN_AFTER = 15;
/** The pages one `/ontology apply` job is given. */
export const APPLY_BATCH = 15;
/** After a failed ontology job, none starts by itself for this long. */
export const ONTOLOGY_RETRY_MS = 24 * 3600 * 1000;

const ENDED: ReadonlySet<BrainJob['status']> = new Set([
  'done',
  'failed',
  'stopped',
]);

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

/** Wiki pages that commits of jobs (`Brain: …`, the ontology's own left out) created or changed since `at`. */
export async function pagesChangedByJobs(
  git: Pick<GitClient, 'run'>,
  dir: string,
  at: string | null,
): Promise<number> {
  // In seconds since the epoch: no time zone or date format for git to read wrong.
  const from = at ? Math.floor(Date.parse(at) / 1000) : NaN;
  const out = await git.run(dir, [
    '-c',
    'core.quotePath=false',
    'log',
    '--format=%x00%s',
    '--name-only',
    ...(Number.isFinite(from) ? [`--since=@${from}`] : []),
    '--',
    'wiki',
  ]);
  const pages = new Set<string>();
  for (const chunk of out.split('\0')) {
    const [subject = '', ...files] = chunk.split('\n');
    if (!subject.startsWith('Brain:') || subject.startsWith(ONTOLOGY_PREFIX))
      continue;
    for (const f of files)
      if (f.startsWith('wiki/') && f.endsWith('.md')) pages.add(f);
  }
  return pages.size;
}

const hasOwnModule = async (dir: string) =>
  (await loadOntology(dir)).ontology.modules.some((m) => m.name !== 'core');

/**
 * The ontology's background work. `ontologyPass` is the scheduler's: a proposal when `shouldPropose` says so, and a
 * back-fill of this session that stopped on a failure picked up again (at most once a day after a failed job).
 * `queueBackfill` queues `/ontology apply` for the wiki pages not offered yet, one batch at a time: `afterJob`
 * queues the next when one is done. `runner` is read late: the runner is built with these hooks.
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
  // brain id -> when its last ontology job failed.
  const failedAt = new Map<string, number>();
  // Brains whose back-fill runs: the next batch follows each one done.
  const backfilling = new Set<string>();
  // Brain ids with a pass in flight: one at a time per brain.
  const checking = new Set<string>();

  const anyPending = (id: string) =>
    d
      .runner()
      .jobs(id)
      .some((j) => PENDING.has(j.status));
  const ontologyPending = (id: string) =>
    d
      .runner()
      .jobs(id)
      .some((j) => j.kind === 'ontology' && PENDING.has(j.status));
  const retryWaits = (id: string) => {
    const failed = failedAt.get(id);
    return failed !== undefined && now() - failed < ONTOLOGY_RETRY_MS;
  };

  /** Queues the next apply batch of the brain's back-fill; settles once queued or skipped. */
  const queueBackfill = async (id: string): Promise<void> => {
    const b = d.brains.get(id);
    if (!b || b.archived || !ontologyReady(b) || !d.automatic(id)) return;
    if (!(await hasOwnModule(b.path))) return;
    backfilling.add(id);
    // The one queued or running queues the next when it is done.
    if (ontologyPending(id)) return;
    const record = await readRecord(b.path);
    const offered = new Set(record.offered);
    const left = (await wikiPages(b.path)).filter((p) => !offered.has(p));
    const unsafe = left.filter(unsafePage);
    if (unsafe.length)
      await saveRecord(d.git, b.path, (r) => ({
        ...r,
        offered: [...new Set([...r.offered, ...unsafe])],
        unsure: [
          ...r.unsure.filter((u) => !unsafe.includes(u.page)),
          ...unsafe.map((page) => ({ page, reason: UNSAFE_REASON })),
        ],
      }));
    const batch = left.filter((p) => !unsafePage(p)).slice(0, APPLY_BATCH);
    if (!batch.length) {
      backfilling.delete(id);
      return;
    }
    // Judged after the reads and queued in the same turn, so nothing queues in between.
    if (ontologyPending(id)) return;
    d.runner().enqueue(id, 'ontology', null, {
      background: true,
      target: 'apply',
      input: JSON.stringify(batch),
    });
  };

  const propose = async (b: Brain): Promise<boolean> => {
    // The cheap reads first: most ticks end here.
    if (!b.options.proposeOntology || !ontologyReady(b)) return false;
    const pages = (await wikiPages(b.path)).length;
    if (pages < FIRST_AT) return false;
    const record = await readRecord(b.path);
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

    /** Queues the brain's proposal, or picks its back-fill up again, when one is due; settles once queued or skipped. */
    ontologyPass: async (id: string): Promise<void> => {
      if (checking.has(id)) return;
      checking.add(id);
      try {
        const b = d.brains.get(id);
        if (!b || b.archived || !d.automatic(id)) return;
        if (retryWaits(id) || anyPending(id)) return;
        if (backfilling.has(id)) {
          await queueBackfill(id);
          return;
        }
        if (!(await propose(b)) || anyPending(id)) return;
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

    afterJob: (job: BrainJob): void => {
      if (job.kind !== 'ontology' || !ENDED.has(job.status)) return;
      if (job.status === 'failed') failedAt.set(job.brainId, now());
      else failedAt.delete(job.brainId);
      // A person who stopped it ends the back-fill; a failed one is picked up by the pass a day later.
      if (job.status === 'stopped') backfilling.delete(job.brainId);
      if (job.status === 'done' && backfilling.has(job.brainId))
        void queueBackfill(job.brainId).catch((e: unknown) =>
          console.error('[brain] ontology back-fill', e),
        );
    },
  };
}
