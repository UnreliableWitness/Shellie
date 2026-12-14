import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrainOptionsSchema,
  type Brain,
  type BrainJob,
} from '../../../shared/brain';
import type { OntologyRecord } from '../../../shared/brainOntology';
import { GitClient } from '../../services/GitClient';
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
        } as BrainJob;
        jobs.unshift(j);
        return j;
      },
    }),
    git,
    automatic: () => automatic,
    now: () => now,
  });

/** The job ends as the runner ends it; a done apply's pages are offered, as its commit records them. */
async function end(
  p: ReturnType<typeof make>,
  j: BrainJob,
  status: BrainJob['status'],
) {
  j.status = status;
  if (status === 'done' && j.target === 'apply') {
    const r = await readRecord(dir);
    await writeRecord(dir, {
      ...r,
      offered: [...r.offered, ...(JSON.parse(j.input ?? '[]') as string[])],
    });
  }
  p.afterJob(j);
}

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
    now += ONTOLOGY_RETRY_MS;
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(2);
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
      expect(j).toMatchObject({ kind: 'ontology', target: 'apply' });
      batches.push(JSON.parse(j.input ?? '[]') as string[]);
      await end(p, j, 'done');
      // The next batch is queued once the record is read again, while any page is left.
      if (batches.flat().length < 31)
        await vi.waitFor(() => expect(jobs[0]).not.toBe(j));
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
  });

  it('does nothing without a module of the brain’s own, or on a machine that is not the keeper', async () => {
    await pages(0, 5, 'Brain: capture sources/a.md');
    const p = make();
    await p.queueBackfill('b1');
    expect(jobs).toEqual([]);
    await ownModule();
    automatic = false;
    await p.queueBackfill('b1');
    expect(jobs).toEqual([]);
  });

  it('after a failed batch, the pass picks it up again a day later; a stopped one ends it', async () => {
    await pages(0, 5, 'Brain: capture sources/a.md');
    await ownModule();
    const p = make();
    await p.queueBackfill('b1');
    await end(p, jobs[0], 'failed');
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(1);
    now += ONTOLOGY_RETRY_MS;
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ target: 'apply' });
    await end(p, jobs[0], 'stopped');
    await p.ontologyPass('b1');
    expect(jobs).toHaveLength(2);
  });
});
