import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BrainOptionsSchema,
  findingKey,
  type Brain,
  type BrainFinding,
  type BrainJob,
} from '../../shared/brain';
import type { JobPrompt } from './jobs';
import { readTidy } from './tidy';
import { createTidyHooks, TIDY_RETRY_MS } from './tidyHooks';

const finding = (n: number): BrainFinding => ({
  kind: 'frontmatter',
  page: `wiki/p${String(n).padStart(2, '0')}.md`,
  detail: 'no frontmatter',
  at: '2026-12-10T10:00:00.000Z',
});

let dir: string;
let brain: Brain;
let found: BrainFinding[];
let jobs: BrainJob[];
let now: number;
let changed: string[];

const make = () =>
  createTidyHooks({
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
        } as BrainJob;
        jobs.unshift(j);
        return j;
      },
    }),
    findings: async () => found,
    changed: (id) => changed.push(id),
    now: () => now,
  });

const input = (prompt: JobPrompt): BrainFinding[] =>
  JSON.parse(
    (typeof prompt === 'string' ? prompt : '').replace(/^\/tidy /, ''),
  ) as BrainFinding[];
const end = (j: BrainJob, status: BrainJob['status']): BrainJob => ({
  ...j,
  status,
});
const tidyJob = (id: string) =>
  ({ id, brainId: 'b1', kind: 'tidy', status: 'running' }) as BrainJob;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-tidyhooks-'));
  await fs.mkdir(path.join(dir, 'brain'));
  brain = {
    id: 'b1',
    path: dir,
    archived: false,
    templatesVersion: 11,
    options: BrainOptionsSchema.parse({}),
  } as Brain;
  found = [finding(1), finding(2)];
  jobs = [];
  now = Date.parse('2026-12-10T10:00:00Z');
  changed = [];
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('the tidy job', () => {
  it('is not asked about other jobs', async () => {
    const h = make();
    expect(
      await h.promptFor({ ...tidyJob('x'), kind: 'lint' } as BrainJob),
    ).toBeUndefined();
  });

  it('gets the fixable findings as its input: kind, page and detail, nothing else', async () => {
    found = [
      finding(1),
      { ...finding(2), kind: 'uncaptured' },
      { ...finding(3), kind: 'broken-link', detail: 'x.md does not exist' },
    ];
    const got = input(await make().promptFor(tidyJob('j1')));
    expect(got).toEqual([
      { kind: 'frontmatter', page: 'wiki/p01.md', detail: 'no frontmatter' },
      {
        kind: 'broken-link',
        page: 'wiki/p03.md',
        detail: 'x.md does not exist',
      },
    ]);
  });

  it('takes at most 25 findings; the next run takes the rest', async () => {
    found = Array.from({ length: 30 }, (_, i) => finding(i + 1));
    const h = make();
    const first = input(await h.promptFor(tidyJob('j1')));
    expect(first).toHaveLength(25);
    // The run fixed what it was given.
    found = found.slice(25);
    await h.afterJob(end(tidyJob('j1'), 'done'));
    expect(input(await h.promptFor(tidyJob('j2'))).map((f) => f.page)).toEqual(
      found.map((f) => f.page),
    );
  });

  it('has nothing to do when nothing is fixable', async () => {
    found = [];
    expect(await make().promptFor(tidyJob('j1'))).toEqual({
      skip: 'Nothing to tidy',
    });
  });

  it('a finding two runs left standing is set aside: the third run does not get it', async () => {
    const h = make();
    for (const id of ['j1', 'j2']) {
      await h.promptFor(tidyJob(id));
      // Page 1 is fixed by the first run, page 2 never.
      found = [finding(2)];
      await h.afterJob(end(tidyJob(id), 'done'));
    }
    expect((await readTidy(dir)).findings).toEqual({
      [findingKey(finding(2))]: { attempts: 2 },
    });
    expect(await h.promptFor(tidyJob('j3'))).toEqual({
      skip: 'Nothing to tidy',
    });
    expect((await h.sorted(brain, found)).setAside).toEqual([finding(2)]);
    expect(changed).toEqual(['b1', 'b1']);
  });

  it.each(['failed', 'stopped'] as const)(
    'a run that %s counts for every finding in its input',
    async (status) => {
      const h = make();
      await h.promptFor(tidyJob('j1'));
      await h.afterJob(end(tidyJob('j1'), status));
      expect((await readTidy(dir)).findings).toEqual({
        [findingKey(finding(1))]: { attempts: 1 },
        [findingKey(finding(2))]: { attempts: 1 },
      });
    },
  );

  it('a run whose input is not known (it never got that far) counts nothing', async () => {
    const h = make();
    await h.afterJob(end(tidyJob('lost'), 'failed'));
    expect((await readTidy(dir)).findings).toEqual({});
  });

  it('forgets a set-aside finding once the finding itself is gone', async () => {
    const h = make();
    for (const id of ['j1', 'j2']) {
      await h.promptFor(tidyJob(id));
      await h.afterJob(end(tidyJob(id), 'done'));
    }
    expect(Object.keys((await readTidy(dir)).findings)).toHaveLength(2);
    // Someone fixed page 1 by hand; a later run on a new finding ends.
    found = [finding(2), finding(3)];
    await h.promptFor(tidyJob('j3'));
    found = [finding(2)];
    await h.afterJob(end(tidyJob('j3'), 'done'));
    expect(Object.keys((await readTidy(dir)).findings)).toEqual([
      findingKey(finding(2)),
    ]);
  });
});

describe("findings on Shellie's own pages", () => {
  it("are never handed to a tidy: set aside, by the type of the page or Shellie's page paths; a brain's own repo- page is not", async () => {
    await fs.mkdir(path.join(dir, 'wiki'));
    await fs.writeFile(
      path.join(dir, 'wiki', 'p01.md'),
      '---\ntitle: A\ntype: shellieRepository\n---\nText.\n',
    );
    found = [
      finding(1),
      finding(2),
      { ...finding(3), page: 'wiki/repo-legacy.md' },
      { ...finding(4), page: 'wiki/shellie-project.md' },
    ];
    const h = make();
    expect(input(await h.promptFor(tidyJob('j1')))).toEqual([
      { kind: 'frontmatter', page: 'wiki/p02.md', detail: 'no frontmatter' },
      {
        kind: 'frontmatter',
        page: 'wiki/repo-legacy.md',
        detail: 'no frontmatter',
      },
    ]);
    const { setAside } = await h.sorted(brain, found);
    expect(setAside.map((f) => f.page).sort()).toEqual([
      'wiki/p01.md',
      'wiki/shellie-project.md',
    ]);
  });

  it('a way of working is set aside too', async () => {
    const page = async (name: string, type: string) => {
      await fs.mkdir(path.join(dir, 'wiki'), { recursive: true });
      await fs.writeFile(
        path.join(dir, 'wiki', name),
        `---\ntype: ${type}\n---\nx\n`,
      );
    };
    await page('way-ask-the-api.md', 'shellieWay');
    await page('way-of-working.md', 'subject');
    found = [
      finding(1),
      { ...finding(2), page: 'wiki/way-ask-the-api.md' },
      { ...finding(3), page: 'wiki/way-of-working.md' },
    ];
    const { fixable, setAside } = await make().sorted(brain, found);
    expect(fixable.map((f) => f.page)).toEqual([
      'wiki/p01.md',
      'wiki/way-of-working.md',
    ]);
    expect(setAside.map((f) => f.page)).toEqual(['wiki/way-ask-the-api.md']);
  });

  it('alone leave nothing to tidy, and no tidy is queued by itself', async () => {
    found = [{ ...finding(1), page: 'wiki/shellie-repo-api.md' }];
    const h = make();
    expect(await h.promptFor(tidyJob('j1'))).toEqual({
      skip: expect.any(String),
    });
    brain.options.tidyByItself = true;
    await h.tidyPass('b1');
    expect(jobs).toEqual([]);
  });
});

describe('the tidy pass', () => {
  it('queues one background tidy when something is fixable', async () => {
    const h = make();
    await h.tidyPass('b1');
    expect(jobs.map((j) => [j.kind, j.background])).toEqual([['tidy', true]]);
    expect(h.passRunning('b1')).toBe(true);
    await h.tidyPass('b1');
    expect(jobs).toHaveLength(1);
  });

  it.each([
    [
      'skills older than v11',
      () => (brain = { ...brain, templatesVersion: 10 }),
    ],
    [
      'the option off',
      () =>
        (brain = {
          ...brain,
          options: { ...brain.options, tidyByItself: false },
        }),
    ],
    ['an archived brain', () => (brain = { ...brain, archived: true })],
    ['nothing fixable', () => (found = [])],
    [
      'another job pending',
      () => jobs.push({ kind: 'capture', status: 'paused' } as BrainJob),
    ],
  ])('queues nothing with %s', async (_name, arrange) => {
    arrange();
    const before = jobs.length;
    await make().tidyPass('b1');
    expect(jobs).toHaveLength(before);
  });

  it('queues nothing when every fixable finding is set aside', async () => {
    const h = make();
    for (const id of ['j1', 'j2']) {
      await h.promptFor(tidyJob(id));
      await h.afterJob(end(tidyJob(id), 'done'));
    }
    await h.tidyPass('b1');
    expect(jobs).toEqual([]);
  });

  it('after a tidy that failed, waits six hours before the next one by itself', async () => {
    const h = make();
    // It failed before it got its input (the pull, the agent): nothing was counted.
    await h.afterJob(end(tidyJob('early'), 'failed'));
    await h.tidyPass('b1');
    expect(jobs).toEqual([]);
    now += TIDY_RETRY_MS - 1;
    await h.tidyPass('b1');
    expect(jobs).toEqual([]);
    now += 1;
    await h.tidyPass('b1');
    expect(jobs).toHaveLength(1);
  });
});
