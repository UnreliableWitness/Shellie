import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BrainOptionsSchema,
  type Brain,
  type BrainJob,
} from '../../../shared/brain';
import {
  PROPOSE_GIVE_UP,
  type OntologyRecord,
} from '../../../shared/brainOntology';
import { GitClient } from '../../services/GitClient';
import {
  LINK_ANSWERED_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINKS_ASKED_MESSAGE,
  LINKS_ENDED_MESSAGE,
  LINKS_NOTED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAY_SET_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
} from '../brainCommits';
import { scaffoldBrain } from '../scaffold';
import { UNSAFE_REASON } from './hooks';
import {
  AGAIN_AFTER,
  APPLY_BATCH,
  createOntologyPass,
  FIRST_AT,
  ONTOLOGY_RETRY_MS,
  pagesChangedByJobs,
  shouldPropose,
  UNTAGGED_REASON,
} from './pass';
import {
  EMPTY_RECORD,
  PROPOSAL_FILE,
  readRecord,
  writeRecord,
} from './proposal';

describe('shouldPropose', () => {
  const base = {
    pages: FIRST_AT,
    changedSince: 0,
    hasOwnModule: false,
    proposalWaiting: false,
    record: null as OntologyRecord | null,
    option: true,
    ready: true,
    keeper: true,
  };
  const proposed: OntologyRecord = {
    ...EMPTY_RECORD,
    lastProposalAt: '2026-12-01T10:00:00.000Z',
  };
  const dismissed: OntologyRecord = {
    ...EMPTY_RECORD,
    dismissedAt: '2026-12-01T10:00:00.000Z',
  };

  it('needs 20 pages for the first proposal', () => {
    expect(FIRST_AT).toBe(20);
    expect(shouldPropose({ ...base, pages: 19 })).toBe(false);
    expect(shouldPropose(base)).toBe(true);
  });
  it('waits while a proposal waits', () => {
    expect(shouldPropose({ ...base, proposalWaiting: true })).toBe(false);
  });
  it('is off with the option off, on old skills, or on a machine that is not the keeper', () => {
    expect(shouldPropose({ ...base, option: false })).toBe(false);
    expect(shouldPropose({ ...base, ready: false })).toBe(false);
    expect(shouldPropose({ ...base, keeper: false })).toBe(false);
  });
  it('with a module, waits for 15 pages changed since the last proposal', () => {
    expect(AGAIN_AFTER).toBe(15);
    const m = { ...base, pages: 60, hasOwnModule: true, record: proposed };
    expect(shouldPropose({ ...m, changedSince: 14 })).toBe(false);
    expect(shouldPropose({ ...m, changedSince: 15 })).toBe(true);
    // A module written by hand, never proposed: the same 15.
    expect(shouldPropose({ ...m, record: null, changedSince: 14 })).toBe(false);
  });
  it('gives up after two failed proposals of its own until a person asks again', () => {
    expect(PROPOSE_GIVE_UP).toBe(2);
    const failing = (proposeFailures: number) => ({
      ...base,
      record: { ...EMPTY_RECORD, proposeFailures },
    });
    expect(shouldPropose(failing(1))).toBe(true);
    expect(shouldPropose(failing(2))).toBe(false);
    expect(
      shouldPropose({
        ...failing(2),
        hasOwnModule: true,
        changedSince: 40,
        record: {
          ...EMPTY_RECORD,
          lastProposalAt: '2026-12-01T10:00:00.000Z',
          proposeFailures: 2,
        },
      }),
    ).toBe(false);
  });
  it('after a dismissal or a proposal that found nothing, waits for the same 15', () => {
    for (const record of [dismissed, proposed]) {
      expect(shouldPropose({ ...base, record, changedSince: 14 })).toBe(false);
      expect(shouldPropose({ ...base, record, changedSince: 15 })).toBe(true);
    }
  });
});

const git = new GitClient();
let dir: string;
let brain: Brain;
let jobs: BrainJob[];
let automatic: boolean;
let now: number;

const write = async (rel: string, text: string) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const commitAll = async (message: string) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
const pageName = (i: number) => `wiki/p${String(i).padStart(2, '0')}.md`;
const pages = async (from: number, to: number, message: string) => {
  for (let i = from; i < to; i++)
    await write(pageName(i), `---\ntitle: P${i}\n---\n# P${i}\n`);
  await commitAll(message);
};
const ownModule = () =>
  write(
    'ontology/acme.yaml',
    'module: acme\nversion: 1\ntypes:\n  meeting: { kind: page, description: A meeting. }\n',
  );

const make = () =>
  createOntologyPass({
    brains: { get: (id) => (id === brain.id ? brain : undefined) },
    runner: () => ({
      jobs: () => jobs,
      enqueue: (brainId, kind, _source, o) => {
        const j = {
          id: `j${jobs.length + 1}`,
          brainId,
          kind,
          status: 'queued',
          background: o?.background ?? false,
          target: o?.target,
          input: o?.input,
          byHand: o?.byHand,
        } as BrainJob;
        jobs.unshift(j);
        return j;
      },
    }),
    git,
    automatic: () => automatic,
    now: () => now,
  });

/** The job ends as the runner ends it; a done apply's record is changed as its commit changes it. */
async function end(
  p: ReturnType<typeof make>,
  j: BrainJob,
  status: BrainJob['status'],
  /** How a failed job failed: by default its output was refused (the guard). */
  how: Pick<BrainJob, 'failedIn' | 'error' | 'reason'> = {
    failedIn: 'output',
    error: 'The ontology run changed the text of wiki/x.md; nothing was kept.',
  },
) {
  j.status = status;
  j.endedAt = new Date(now).toISOString();
  if (status === 'failed') Object.assign(j, how);
  if (status === 'done' && j.target === 'apply') {
    const listed = JSON.parse(j.input ?? '[]') as string[];
    const r = await readRecord(dir);
    await writeRecord(dir, {
      ...r,
      offered: [...r.offered, ...listed],
      failed: r.failed.filter((x) => !listed.includes(x)),
      failedAt: null,
    });
  }
  await p.afterJob(j);
}
const inputOf = (j: BrainJob) => JSON.parse(j.input ?? '[]') as string[];

beforeEach(async () => {
  dir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-ontology-pass-')),
  );
  await scaffoldBrain(git, dir, 'Acme');
  brain = {
    id: 'b1',
    path: dir,
    archived: false,
    templatesVersion: 18,
    options: BrainOptionsSchema.parse({}),
  } as Brain;
  jobs = [];
  automatic = true;
  now = Date.parse('2026-12-14T12:00:00Z');
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('pagesChangedByJobs', () => {
  it('counts wiki pages from job commits, not hand edits or the ontology’s own', async () => {
    await pages(0, 3, 'Brain: capture sources/a.md');
    await pages(3, 5, 'Edited outside a capture');
    await write(pageName(0), '---\ntitle: P0\ntype: meeting\n---\n# P0\n');
    await commitAll('Brain: ontology apply (1 pages)');
    await write(pageName(1), '---\ntitle: P1\n---\n# P1 again\n');
    await commitAll('Brain: sync');
    // Neither the fold of changes nor a tidy taken back is a job's work.
    await write(pageName(3), '---\ntitle: P3\n---\n# P3 folded\n');
    await commitAll('Brain: changes since the last send');
    await write(pageName(4), '---\ntitle: P4\n---\n# P4 back\n');
    await commitAll('Brain: tidy taken back');
    // Connecting pages to the parts writes one front matter line: no job's work on what a page says.
    for (const [i, m] of [
      LINKS_NOTED_MESSAGE,
      LINKS_TAKEN_BACK_MESSAGE,
      LINK_REMOVED_MESSAGE,
      LINK_ANSWERED_MESSAGE,
      LINKS_ASKED_MESSAGE,
      LINKS_ENDED_MESSAGE,
      WAYS_LEARNED_MESSAGE,
      WAYS_USED_MESSAGE,
      WAY_SET_MESSAGE,
      WAY_ADDED_MESSAGE,
      WAY_CHANGED_MESSAGE,
    ].entries()) {
      await write(
        pageName(i + 5),
        `---\ntitle: L${i}\nlivesInRepository: [wiki/r.md]\n---\n`,
      );
      await commitAll(m);
    }
    expect(await pagesChangedByJobs(git, dir, null)).toBe(3);
    const later = new Date(Date.now() + 3600_000).toISOString();
    expect(await pagesChangedByJobs(git, dir, later)).toBe(0);
    const earlier = new Date(Date.now() - 3600_000).toISOString();
    expect(await pagesChangedByJobs(git, dir, earlier)).toBe(3);
  });
});

describe('the ontology pass', () => {
  it('queues a proposal at 20 pages, once, and not under 20', async () => {
    await pages(0, FIRST_AT - 1, 'Brain: capture sources/a.md');
    const p = make();
    await p.ontologyPass('b1');
    expect(jobs).toEqual([]);
    await pages(FIRST_AT - 1, FIRST_AT, 'Brain: capture sources/b.md');
    await p.ontologyPass('b1');
    expect(jobs).toMatchObject([
      { kind: 'ontology', target: 'propose', background: true },
    ]);
    expect(p.passRunning('b1')).toBe(true);
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(1);
  });

  it("starts no proposal for a save of Shellie's project and repository pages, or for ways learned", async () => {
    await pages(0, FIRST_AT - 1, 'Brain: capture sources/a.md');
    await write('wiki/shellie-project.md', '---\ntype: shellieProject\n---\n');
    await write(
      'wiki/shellie-repo-api.md',
      '---\ntype: shellieRepository\n---\n',
    );
    await commitAll('Brain: project pages');
    await write('wiki/way-ask.md', '---\ntype: shellieWay\n---\n');
    await commitAll(WAYS_LEARNED_MESSAGE);
    expect(await pagesChangedByJobs(git, dir, null)).toBe(FIRST_AT - 1);
    const p = make();
    await p.ontologyPass('b1');
    expect(jobs).toEqual([]);
  });

  it('does not propose with the option off, a proposal waiting, or on a machine that is not the keeper', async () => {
    await pages(0, FIRST_AT, 'Brain: capture sources/a.md');
    const p = make();
    brain.options = { ...brain.options, proposeOntology: false };
    await p.ontologyPass('b1');
    brain.options = { ...brain.options, proposeOntology: true };
    automatic = false;
    await p.ontologyPass('b1');
    automatic = true;
    await write(PROPOSAL_FILE, '{}');
    await p.ontologyPass('b1');
    expect(jobs).toEqual([]);
  });

  it('after a failed proposal waits a day before the next', async () => {
    await pages(0, FIRST_AT, 'Brain: capture sources/a.md');
    const p = make();
    await p.ontologyPass('b1');
    await end(p, jobs[0], 'failed');
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(1);
    // The wait is in the record: a restart does not try again at once.
    await make().ontologyPass('b1');
    expect(jobs).toHaveLength(1);
    now += ONTOLOGY_RETRY_MS;
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(2);
  });

  it('a proposal a person stopped counts as a dismissal: no wait, back only after 15 changed pages', async () => {
    await pages(0, FIRST_AT, 'Brain: capture sources/a.md');
    // The pages' commits are before the dismissal: only pages changed after it count.
    now = Date.now() + 1000;
    const p = make();
    await p.ontologyPass('b1');
    await end(p, jobs[0], 'stopped');
    const r = await readRecord(dir);
    expect(r.failedAt).toBeNull();
    expect(r.proposeFailures).toBe(0);
    expect(r.dismissedAt).toBe(new Date(now).toISOString());
    now += ONTOLOGY_RETRY_MS * 3;
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(1);
  });

  it('after two failed proposals of its own proposes nothing by itself until a person asks', async () => {
    await pages(0, FIRST_AT, 'Brain: capture sources/a.md');
    const p = make();
    const agentFailed = {
      failedIn: 'agent' as const,
      error: 'Claude Code stopped (error_during_execution)',
    };
    await p.ontologyPass('b1');
    await end(p, jobs[0], 'failed', agentFailed);
    expect((await readRecord(dir)).proposeFailures).toBe(1);
    now += ONTOLOGY_RETRY_MS;
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(2);
    await end(p, jobs[0], 'failed', agentFailed);
    expect((await readRecord(dir)).proposeFailures).toBe(2);
    now += ONTOLOGY_RETRY_MS * 5;
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(2);
  });

  it('a failed proposal a person asked for, or one that failed before its agent ran, does not count', async () => {
    await pages(0, FIRST_AT, 'Brain: capture sources/a.md');
    const p = make();
    await p.ontologyPass('b1');
    await end(p, jobs[0], 'failed', {
      failedIn: 'start',
      error: 'The pull failed',
    });
    jobs[0].byHand = true;
    const byHand = { ...jobs[0], id: 'hand', byHand: true } as BrainJob;
    await end(p, byHand, 'failed', { failedIn: 'agent', error: 'it broke' });
    const r = await readRecord(dir);
    expect(r.proposeFailures).toBe(0);
    expect(r.failedAt).not.toBeNull();
  });
});

describe('the back-fill', () => {
  it('queues the pages not offered in batches of 15 until none is left', async () => {
    expect(APPLY_BATCH).toBe(15);
    await pages(0, 32, 'Brain: capture sources/a.md');
    await write('wiki/`odd`.md', '# Odd\n');
    await ownModule();
    await commitAll('Brain: ontology accept');
    await writeRecord(dir, { ...EMPTY_RECORD, offered: [pageName(0)] });
    // The option gates the proposal only.
    brain.options = { ...brain.options, proposeOntology: false };
    const p = make();
    await p.queueBackfill('b1');
    const batches: string[][] = [];
    for (let i = 0; i < 5 && jobs[0]?.status === 'queued'; i++) {
      const j = jobs[0];
      // A person asked for all of it, so no batch waits for a budget.
      expect(j).toMatchObject({
        kind: 'ontology',
        target: 'apply',
        byHand: true,
      });
      batches.push(inputOf(j));
      await end(p, j, 'done');
      // The scheduler's next look queues the next batch.
      expect(jobs[0]).toBe(j);
      await p.ontologyPass('b1');
    }
    expect(batches.map((b) => b.length)).toEqual([15, 15, 1]);
    expect(batches.flat()).not.toContain(pageName(0));
    expect(new Set(batches.flat()).size).toBe(31);
    const record = await readRecord(dir);
    expect(record.unsure).toEqual([
      { page: 'wiki/`odd`.md', reason: UNSAFE_REASON },
    ]);
    expect(record.offered).toContain('wiki/`odd`.md');
    // The unsafe page's record was committed on its own.
    expect((await git.run(dir, ['log', '--format=%s'])).split('\n')).toContain(
      'Brain: ontology record',
    );
    // Every page offered: the flag is cleared.
    expect(record.backfill).toBe(false);
  });

  it('a done batch queues nothing itself: the scheduler’s next look queues the next, once the cost ledger has the last one', async () => {
    // In the app a batch used 671,872 tokens against a cap of 500,000, and the next one started at once.
    await pages(0, 20, 'Brain: capture sources/a.md');
    await ownModule();
    const p = make();
    await p.queueBackfill('b1');
    expect(jobs).toHaveLength(1);
    await end(p, jobs[0], 'done');
    expect(jobs).toHaveLength(1);
    expect((await readRecord(dir)).backfill).toBe(true);
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ status: 'queued', target: 'apply' });
    expect(inputOf(jobs[0])).toEqual([15, 16, 17, 18, 19].map(pageName));
  });

  it('a page first written after the accept is not queued; one written before is', async () => {
    const commitAt = async (message: string, when: string) => {
      await git.run(dir, ['add', '-A']);
      await git.run(dir, ['commit', '-q', `--date=${when}`, '-m', message]);
    };
    for (let i = 0; i < 3; i++)
      await write(pageName(i), `---\ntitle: P${i}\n---\n# P${i}\n`);
    await commitAt('Brain: capture sources/a.md', '2026-12-01T10:00:00Z');
    await ownModule();
    await commitAt('Brain: ontology accepted', '2026-12-10T10:00:00Z');
    await write(pageName(3), `---\ntitle: P3\n---\n# P3\n`);
    await commitAt('Brain: capture sources/b.md', '2026-12-12T10:00:00Z');
    await writeRecord(dir, {
      ...EMPTY_RECORD,
      acceptedAt: '2026-12-10T10:00:00.000Z',
      offered: [pageName(0)],
    });
    const p = make();
    await p.queueBackfill('b1');
    expect(jobs).toHaveLength(1);
    expect(inputOf(jobs[0])).toEqual([pageName(1), pageName(2)]);
    await end(p, jobs[0], 'done');
    await p.ontologyPass('b1');
    // Nothing is left: the page written after the accept is never offered, and the back-fill ends.
    expect(jobs[0].status).toBe('done');
    expect((await readRecord(dir)).backfill).toBe(false);
  });

  it('does nothing without a module of the brain’s own', async () => {
    await pages(0, 5, 'Brain: capture sources/a.md');
    const p = make();
    await p.queueBackfill('b1');
    expect(jobs).toEqual([]);
    expect((await readRecord(dir)).backfill).toBe(false);
  });

  it('on a machine that is not the keeper sets the flag and queues nothing; the keeper’s pass picks it up', async () => {
    await pages(0, 5, 'Brain: capture sources/a.md');
    await ownModule();
    await commitAll('Brain: ontology accept');
    automatic = false;
    await make().queueBackfill('b1');
    expect(jobs).toEqual([]);
    expect((await readRecord(dir)).backfill).toBe(true);
    expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: ontology record',
    );
    automatic = true;
    await make().ontologyPass('b1');
    expect(jobs).toMatchObject([{ target: 'apply' }]);
    expect(inputOf(jobs[0])).toHaveLength(5);
  });

  it('a person who stops an apply ends the back-fill, with no wait; queueBackfill picks up from there', async () => {
    await pages(0, 20, 'Brain: capture sources/a.md');
    await ownModule();
    const p = make();
    await p.queueBackfill('b1');
    await end(p, jobs[0], 'done');
    await p.ontologyPass('b1');
    expect(inputOf(jobs[0])).toEqual([15, 16, 17, 18, 19].map(pageName));
    await end(p, jobs[0], 'stopped');
    const r = await readRecord(dir);
    expect(r.backfill).toBe(false);
    expect(r.failedAt).toBeNull();
    expect(r.failed).toEqual([]);
    // Not picked up again by the pass (the option off keeps a proposal out of this test).
    brain.options = { ...brain.options, proposeOntology: false };
    await p.ontologyPass('b1');
    expect(jobs.filter((j) => j.status === 'queued')).toEqual([]);
    await p.queueBackfill('b1');
    expect(jobs[0]).toMatchObject({ status: 'queued', target: 'apply' });
    expect(inputOf(jobs[0])).toEqual([15, 16, 17, 18, 19].map(pageName));
  });

  it('a page that is a batch of its own from the start gets one retry before it is left unsure', async () => {
    await pages(0, 1, 'Brain: capture sources/a.md');
    await ownModule();
    const p = make();
    await p.queueBackfill('b1');
    expect(inputOf(jobs[0])).toEqual([pageName(0)]);
    await end(p, jobs[0], 'failed');
    let r = await readRecord(dir);
    expect(r.unsure).toEqual([]);
    expect(r.failed).toEqual([pageName(0)]);
    now += ONTOLOGY_RETRY_MS;
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(2);
    expect(inputOf(jobs[0])).toEqual([pageName(0)]);
    await end(p, jobs[0], 'failed');
    r = await readRecord(dir);
    expect(r.unsure).toEqual([{ page: pageName(0), reason: UNTAGGED_REASON }]);
    expect(r.offered).toEqual([pageName(0)]);
    expect(r.failed).toEqual([]);
  });

  it('survives a restart: a new pass with the flag in the record queues the next batch', async () => {
    await pages(0, 20, 'Brain: capture sources/a.md');
    await ownModule();
    await writeRecord(dir, {
      ...EMPTY_RECORD,
      backfill: true,
      offered: Array.from({ length: 15 }, (_, i) => pageName(i)),
    });
    await make().ontologyPass('b1');
    expect(inputOf(jobs[0])).toEqual([15, 16, 17, 18, 19].map(pageName));
  });

  it.each([
    [
      'before its agent ran',
      { failedIn: 'start' as const, error: 'The pull failed' },
    ],
    [
      'when its agent timed out',
      { failedIn: 'agent' as const, error: 'timed out after 600 s' },
    ],
    [
      'at the usage limit',
      {
        failedIn: 'agent' as const,
        error: 'Claude AI usage limit reached|1765800000',
      },
    ],
    [
      'with the agent missing',
      {
        failedIn: 'agent' as const,
        error: 'Claude Code (claude) was not found',
      },
    ],
    [
      'with the agent not signed in',
      {
        failedIn: 'agent' as const,
        error:
          'Claude Code stopped (success): Not logged in · Please run /login',
        reason: 'not-signed-in' as const,
      },
    ],
  ])(
    'a batch that failed %s only waits a day: no page changes state',
    async (_, how) => {
      await pages(0, 20, 'Brain: capture sources/a.md');
      await ownModule();
      const p = make();
      await p.queueBackfill('b1');
      const batch = inputOf(jobs[0]);
      await end(p, jobs[0], 'failed', how);
      const r = await readRecord(dir);
      expect(r.failed).toEqual([]);
      expect(r.unsure).toEqual([]);
      expect(r.offered).toEqual([]);
      expect(r.failedAt).toBe(new Date(now).toISOString());
      expect(r.backfill).toBe(true);
      now += ONTOLOGY_RETRY_MS;
      await p.ontologyPass('b1');
      // The same batch again, whole.
      expect(inputOf(jobs[0])).toEqual(batch);
    },
  );

  it('a batch the agent itself failed on is split like a refused one', async () => {
    await pages(0, 20, 'Brain: capture sources/a.md');
    await ownModule();
    const p = make();
    await p.queueBackfill('b1');
    const batch = inputOf(jobs[0]);
    await end(p, jobs[0], 'failed', {
      failedIn: 'agent',
      error: 'Claude Code stopped (error_max_turns)',
    });
    expect((await readRecord(dir)).failed).toEqual(batch);
  });

  it('a failed batch is offered again one page per job; a page that fails alone is left unsure, and the next batch moves on', async () => {
    await pages(0, 20, 'Brain: capture sources/a.md');
    await ownModule();
    const p = make();
    await p.queueBackfill('b1');
    const batch = inputOf(jobs[0]);
    expect(batch).toHaveLength(15);
    await end(p, jobs[0], 'failed');
    expect((await readRecord(dir)).failed).toEqual(batch);
    // A day later, from a new pass (a restart): the first page alone.
    now += ONTOLOGY_RETRY_MS;
    const q = make();
    await q.ontologyPass('b1');
    expect(inputOf(jobs[0])).toEqual([batch[0]]);
    // It is tagged: the next page of the failed batch follows at the scheduler's next look, alone.
    await end(q, jobs[0], 'done');
    await q.ontologyPass('b1');
    expect(inputOf(jobs[0])).toEqual([batch[1]]);
    // That one fails alone: unsure and offered, never tried again.
    await end(q, jobs[0], 'failed');
    const r = await readRecord(dir);
    expect(r.unsure).toEqual([{ page: batch[1], reason: UNTAGGED_REASON }]);
    expect(r.offered).toContain(batch[1]);
    expect(r.failed).toEqual(batch.slice(2));
    now += ONTOLOGY_RETRY_MS;
    await q.ontologyPass('b1');
    expect(inputOf(jobs[0])).toEqual([batch[2]]);
    // The rest of the failed batch, one by one, then the pages never tried, as a batch.
    for (const page of batch.slice(3)) {
      await end(q, jobs[0], 'done');
      await q.ontologyPass('b1');
      expect(inputOf(jobs[0])).toEqual([page]);
    }
    await end(q, jobs[0], 'done');
    await q.ontologyPass('b1');
    expect(inputOf(jobs[0])).toEqual([15, 16, 17, 18, 19].map(pageName));
    // Every page offered: the back-fill ends.
    await end(q, jobs[0], 'done');
    await q.ontologyPass('b1');
    expect(jobs[0].status).toBe('done');
    const last = await readRecord(dir);
    expect(last.backfill).toBe(false);
    expect(last.failed).toEqual([]);
    await q.ontologyPass('b1');
    expect(
      jobs.filter((j) => j.status === 'queued' && j.target === 'apply'),
    ).toEqual([]);
  });
});

describe('tagging a person asked for', () => {
  const requireOwner = () =>
    write(
      'ontology/acme.yaml',
      'module: acme\nversion: 1\ntypes:\n  note: { kind: page, description: "A note.", file: "p*", fields: { owner: { required: true } } }\n',
    );

  it('offers only the pages that do not fit', async () => {
    await pages(0, 4, 'Brain: capture sources/a.md');
    await write(pageName(1), '---\ntitle: P1\nowner: me\n---\n# P1\n');
    await requireOwner();
    await commitAll('Brain: ontology edited');
    const p = make();
    await p.queueTagging('b1', 'unfit');
    expect(jobs).toHaveLength(1);
    expect(inputOf(jobs[0]).sort()).toEqual(
      [pageName(0), pageName(2), pageName(3)].sort(),
    );
    expect((await readRecord(dir)).backfill).toBe(true);
  });

  it('queues nothing when every page fits, and offers every page for all', async () => {
    await pages(0, 2, 'Brain: capture sources/a.md');
    await write(
      'ontology/acme.yaml',
      'module: acme\nversion: 1\ntypes:\n  note: { kind: page, description: "A note.", file: "p*" }\n',
    );
    await commitAll('Brain: ontology edited');
    await writeRecord(dir, { ...EMPTY_RECORD, offered: [pageName(0)] });
    const p = make();
    // It says how many pages it will tag, so the page can say when that is none.
    expect(await p.queueTagging('b1', 'unfit')).toBe(0);
    expect(jobs).toEqual([]);
    expect(await p.queueTagging('b1', 'all')).toBe(2);
    expect(inputOf(jobs[0])).toContain(pageName(0));
    expect(inputOf(jobs[0])).toContain(pageName(1));
  });
});

describe("Shellie's own pages in the tagging", () => {
  const repo = (name: string) =>
    `---\ntitle: ${name}\ntype: shellieRepository\naddress: https://github.com/acme/${name}.git\n---\n# ${name}\n`;

  it('a tagging batch on a brain with repository pages neither lists them nor fails on them', async () => {
    await pages(0, 3, 'Brain: capture sources/a.md');
    await write('wiki/shellie-repo-api.md', repo('api'));
    await write(
      'wiki/shellie-project.md',
      `---\ntitle: Acme\ntype: shellieProject\n---\n# Acme\n`,
    );
    // Shellie's kind by its type, whatever the file name.
    await write('wiki/component-web.md', repo('web'));
    // At Shellie's page path without the type: left out too (the agents are denied it).
    await write('wiki/shellie-repo-old.md', '---\ntitle: Old\n---\n# Old\n');
    // A way of working is Shellie's to write.
    await write(
      'wiki/way-ask.md',
      '---\ntitle: Ask\ntype: shellieWay\n---\nAsk.\n',
    );
    // A brain's own page may have the name of one.
    await write('wiki/way-out.md', '---\ntitle: Way out\n---\nOut.\n');
    // A brain's own page named repo-something is an ordinary page: tagged like any.
    await write('wiki/repo-legacy.md', '---\ntitle: Legacy\n---\n# Legacy\n');
    await ownModule();
    await commitAll('Brain: ontology edited');
    const p = make();
    expect(await p.queueTagging('b1', 'all')).toBe(5);
    expect(inputOf(jobs[0]).sort()).toEqual(
      [
        pageName(0),
        pageName(1),
        pageName(2),
        'wiki/repo-legacy.md',
        'wiki/way-out.md',
      ].sort(),
    );
    // The batch is done: nothing is left, and the back-fill ends instead of offering Shellie's pages.
    await end(p, jobs[0], 'done');
    await p.ontologyPass('b1');
    expect(jobs.filter((j) => j.status === 'queued')).toEqual([]);
    expect((await readRecord(dir)).backfill).toBe(false);
  });
});
