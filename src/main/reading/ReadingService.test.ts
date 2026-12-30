import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainSchema, type Brain } from '../../shared/brain';
import {
  readerKeys,
  SECRET_BYTES,
  type ReaderMarkSet,
} from '../../shared/reader';
import { brainReadsAndPages } from '../brain/reads';
import { buildBrain } from '../reader/build';
import type { HomeSnapshot } from '../../shared/home';
import {
  openSprintItems,
  ReadingService,
  type ReadingWorkItem,
} from './ReadingService';

vi.mock('../brain/reads', async (importOriginal) => {
  const m = await importOriginal<typeof import('../brain/reads')>();
  return { ...m, brainReadsAndPages: vi.fn(m.brainReadsAndPages) };
});
const readsOf = vi.mocked(brainReadsAndPages);

let root: string;
const write = async (dir: string, rel: string, text: string) => {
  const file = path.join(dir, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const longRead = (title: string, summary: string, pages: string[]) =>
  [
    '---',
    `title: ${title}`,
    `summary: ${summary}`,
    'chapter: Returns',
    'pages:',
    ...pages.map((p) => `  - ${p}`),
    'written: 2026-11-09',
    '---',
    '',
    `# ${title}`,
    '',
    'A return is a promise kept twice.',
    '',
  ].join('\n');
const brain = (id: string, over: Partial<Brain> = {}): Brain =>
  BrainSchema.parse({
    id,
    name: `Brain ${id}`,
    connectionId: 'c1',
    project: 'Acme',
    path: path.join(root, id),
    createdAt: '2026-11-01T09:00:00.000Z',
    ...over,
  });
const item = (over: Partial<ReadingWorkItem> = {}): ReadingWorkItem => ({
  connectionId: 'c1',
  project: 'Acme',
  id: '412',
  title: 'Return flow: refund before receipt',
  ...over,
});

async function fill(id: string) {
  const dir = path.join(root, id);
  await write(
    dir,
    'reads/returns.md',
    longRead('How a return travels', 'From the customer back.', [
      'wiki/subject-returns.md',
    ]),
  );
  await write(
    dir,
    'wiki/subject-returns.md',
    '---\ntitle: Returns\nsummary: The return flow.\n---\n\n# Returns\n\nA return.\n',
  );
  await write(
    dir,
    'brain/book.json',
    JSON.stringify({
      chapters: [
        { title: 'Returns', summary: 's', pages: ['wiki/subject-returns.md'] },
        { title: 'Empty', summary: 's', pages: [] },
      ],
    }),
  );
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-reading-'));
});
afterEach(async () => {
  readsOf.mockClear();
  await fs.rm(root, { recursive: true, force: true });
});

describe('ReadingService', () => {
  it('lists a brain with its chapters, long reads, marks and the work they bear on', async () => {
    await fill('b1');
    const mark = { hash: 'h', at: '2026-11-10T09:00:00.000Z', read: true };
    const service = new ReadingService({
      brains: () => [brain('b1')],
      workItems: async () => [item()],
      marks: (id): ReaderMarkSet =>
        id === 'b1' ? { 'reads/returns.md': mark } : {},
    });
    const [b, ...rest] = await service.list();
    expect(rest).toEqual([]);
    expect(b).toMatchObject({
      brainId: 'b1',
      name: 'Brain b1',
      connectionId: 'c1',
      chapters: ['Returns'],
      letters: [],
      marks: { 'reads/returns.md': mark },
    });
    expect(b.reads).toMatchObject([
      {
        path: 'reads/returns.md',
        title: 'How a return travels',
        chapter: 'Returns',
        work: [{ id: 412, title: 'Return flow: refund before receipt' }],
      },
    ]);
  });

  it('leaves out archived brains, brains without a long read or letter and folders that cannot be read', async () => {
    await fill('b1');
    await fill('old');
    await fs.mkdir(path.join(root, 'empty'), { recursive: true });
    const service = new ReadingService({
      brains: () => [
        brain('old', { archived: true }),
        brain('empty'),
        brain('gone'),
        brain('b1'),
      ],
      workItems: async () => [],
      marks: () => ({}),
    });
    expect((await service.list()).map((b) => b.brainId)).toEqual(['b1']);
  });

  it("matches work of the brain's own connection and project only, and skips ids that are not numbers", async () => {
    await fill('b1');
    const service = new ReadingService({
      brains: () => [brain('b1')],
      workItems: async () => [
        item({ connectionId: 'c2' }),
        item({ project: 'Other' }),
        item({ id: 'ABC-1' }),
      ],
      marks: () => ({}),
    });
    expect((await service.list())[0].reads[0].work).toBeUndefined();
    expect((await service.forPhone(brain('b1'))).work).toEqual({});
  });

  it('still lists when the work cannot be had', async () => {
    await fill('b1');
    const service = new ReadingService({
      brains: () => [brain('b1')],
      workItems: async () => {
        throw new Error('no home');
      },
      marks: () => ({}),
    });
    expect((await service.list())[0].reads).toHaveLength(1);
  });

  it('gives the phone the same links', async () => {
    await fill('b1');
    const service = new ReadingService({
      brains: () => [brain('b1')],
      workItems: async () => [item()],
      marks: () => ({}),
    });
    expect((await service.forPhone(brain('b1'))).work).toEqual({
      'reads/returns.md': [
        { id: 412, title: 'Return flow: refund before receipt' },
      ],
    });
  });

  it("hands the phone's push the files it read: the book and each long read are read once", async () => {
    await fill('b1');
    const service = new ReadingService({
      brains: () => [brain('b1')],
      workItems: async () => [item()],
      marks: () => ({}),
    });
    const keys = await readerKeys(new Uint8Array(SECRET_BYTES).fill(1));
    const readFile = vi.spyOn(fs, 'readFile');
    try {
      const files = await service.forPhone(brain('b1'));
      const built = await buildBrain(brain('b1'), keys, files);
      expect(built.shelf.reads).toMatchObject([
        { path: 'reads/returns.md', work: [{ id: 412 }] },
      ]);
      const reads = (rel: string) =>
        readFile.mock.calls.filter(
          ([file]) => file === path.join(root, 'b1', rel),
        ).length;
      expect(reads('brain/book.json')).toBe(1);
      expect(reads('reads/returns.md')).toBe(1);
    } finally {
      readFile.mockRestore();
    }
  });

  it('keeps what it read of a brain until the brain changes or five minutes pass', async () => {
    await fill('b1');
    let now = 0;
    const service = new ReadingService({
      brains: () => [brain('b1')],
      workItems: async () => [],
      marks: () => ({}),
      now: () => now,
    });
    const titles = async () =>
      (await service.list())[0].reads.map((r) => r.title);
    expect(await titles()).toEqual(['How a return travels']);
    await write(
      path.join(root, 'b1'),
      'reads/returns.md',
      longRead('Returns, rewritten', 's', ['wiki/subject-returns.md']),
    );
    expect(await titles()).toEqual(['How a return travels']);
    service.brainChanged('b1');
    expect(await titles()).toEqual(['Returns, rewritten']);

    await write(
      path.join(root, 'b1'),
      'reads/returns.md',
      longRead('Returns, once more', 's', ['wiki/subject-returns.md']),
    );
    now = 4 * 60_000;
    expect(await titles()).toEqual(['Returns, rewritten']);
    now = 6 * 60_000;
    expect(await titles()).toEqual(['Returns, once more']);
  });

  it('reads the brains at the same time, and lists them in their own order', async () => {
    await fill('b1');
    await fill('b2');
    let open!: () => void;
    const held = new Promise<void>((r) => (open = r));
    const real = readsOf.getMockImplementation()!;
    readsOf.mockImplementation(async (dir) => {
      await held;
      return real(dir);
    });
    try {
      const service = new ReadingService({
        brains: () => [brain('b1'), brain('b2')],
        workItems: async () => [],
        marks: () => ({}),
      });
      const listed = service.list();
      await vi.waitFor(() => expect(readsOf).toHaveBeenCalledTimes(2));
      open();
      expect((await listed).map((b) => b.brainId)).toEqual(['b1', 'b2']);
    } finally {
      readsOf.mockImplementation(real);
    }
  });

  it('reads an expired brain once for callers that ask at the same time', async () => {
    await fill('b1');
    let now = 0;
    const service = new ReadingService({
      brains: () => [brain('b1')],
      workItems: async () => [],
      marks: () => ({}),
      now: () => now,
    });
    await service.list();
    expect(readsOf).toHaveBeenCalledTimes(1);
    now = 6 * 60_000;
    const [a, b] = await Promise.all([service.list(), service.list()]);
    expect(readsOf).toHaveBeenCalledTimes(2);
    expect(a).toEqual(b);
  });

  it('times each list, with the brains it had to read', async () => {
    await fill('b1');
    await fill('b2');
    const timing = vi.fn();
    const service = new ReadingService({
      brains: () => [
        brain('b1'),
        brain('b2'),
        brain('old', { archived: true }),
      ],
      workItems: async () => [],
      marks: () => ({}),
      timing,
    });
    await service.list();
    expect(timing).toHaveBeenCalledTimes(1);
    expect(timing.mock.calls[0][0]).toMatchObject({ coldBrains: 2 });
    service.brainChanged('b2');
    await service.list();
    expect(timing).toHaveBeenCalledTimes(2);
    expect(timing.mock.calls[1][0]).toMatchObject({ coldBrains: 1 });
    for (const [t] of timing.mock.calls)
      for (const k of ['ms', 'workItemsMs', 'coldMs'])
        expect(t[k]).toBeGreaterThanOrEqual(0);
  });
});

describe('openSprintItems', () => {
  const homeItem = (id: string, state: string, project: string | null) => ({
    id,
    type: 'Issue',
    title: `Item ${id}`,
    state,
    areaPath: '',
    iterationPath: 'it2',
    assignedTo: 'me',
    url: `https://x/${id}`,
    project,
    tags: [],
    remainingWork: null,
    originalEstimate: null,
    completedWork: null,
  });
  const snapshot = (
    connectionId: string,
    project: string,
    items: ReturnType<typeof homeItem>[],
  ): HomeSnapshot['connections'][number] => ({
    connectionId,
    name: connectionId,
    project,
    provider: 'azure-devops',
    status: 'ok',
    error: null,
    fetchedAt: null,
    sprints: [
      {
        iterationId: 'it2',
        name: 'Sprint 2',
        path: 'it2',
        startDate: null,
        finishDate: null,
        items,
      },
    ],
    sprintsError: null,
    reviews: [],
    teamReviews: [],
    myPrs: [],
    prsError: null,
  });

  it('keeps my open GitHub issues and skips closed, not planned and done ones', () => {
    const home: HomeSnapshot = {
      version: 1,
      builtAt: '2026-12-17T09:00:00Z',
      connections: [
        snapshot('ado', 'Acme', [
          homeItem('1', 'Active', null),
          homeItem('2', 'Closed', null),
        ]),
        snapshot('gh', 'Shellie Test', [
          homeItem('7', 'Open', 'web'),
          homeItem('8', 'In progress', 'web'),
          homeItem('9', 'Closed', 'web'),
          homeItem('10', 'Removed', 'web'),
          homeItem('11', 'Done ✅', 'api'),
        ]),
      ],
    };
    const items = openSprintItems(home, (id) =>
      id === 'gh' ? 'github' : 'azure-devops',
    );
    expect(items.map((i) => [i.connectionId, i.project, i.id])).toEqual([
      ['ado', 'Acme', '1'],
      ['gh', 'web', '7'],
      ['gh', 'web', '8'],
    ]);
    expect(openSprintItems(null, () => null)).toEqual([]);
  });
});
