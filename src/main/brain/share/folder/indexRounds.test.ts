/** Who commits index.md, over rounds of syncs, jobs and opened pages on two laptops. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrainSchema, type BrainJob } from '../../../../shared/brain';
import { commitJobOutput, refreshIndex } from '../../jobOutput';
import { OUTSIDE_EDIT_MESSAGE } from '../../brainCommits';
import { BrainStore } from '../../BrainStore';
import type { FolderBrain } from './changeFiles';
import { FolderSync } from './FolderSync';
import { listChangeFiles } from './layout';
import { MarkerReads } from './markers';
import {
  git,
  head,
  info,
  joinerIn,
  read,
  starterIn,
  write,
} from './testHelpers';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

/** Folders (a brain's, and its scratch folder) where another version of Shellie runs, which writes the index its way. */
const other = vi.hoisted(() => ({ dirs: [] as string[] }));
vi.mock('../../indexPage', async (original) => {
  const real = await original<typeof import('../../indexPage')>();
  return {
    ...real,
    rebuildIndex: async (dir: string, name: string) => {
      if (!other.dirs.some((d) => dir.startsWith(d)))
        return real.rebuildIndex(dir, name);
      const file = path.join(dir, 'index.md');
      const before = await fs.readFile(file, 'utf8').catch(() => '');
      await real.rebuildIndex(dir, name);
      const made = await fs.readFile(file, 'utf8').catch(() => '');
      const next = made.replace(/^- /gm, '* ');
      await fs.writeFile(file, next);
      return next !== before.replaceAll('\r\n', '\n');
    },
  };
});

const ROUNDS = 8;
let tmp: string;
let shared: string;
let stops: (() => Promise<void>)[];

async function laptop(b: FolderBrain) {
  const brains = new BrainStore(path.join(tmp, `${b.installDir}.json`));
  await brains.load();
  await brains.add(
    BrainSchema.parse({
      id: 'x',
      name: 'Webshop',
      connectionId: 'c',
      project: 'p',
      path: b.dir,
      createdAt: '2026-12-10T09:00:00.000Z',
      sharing: {
        home: 'folder',
        remoteUrl: '',
        repositoryId: '',
        homeOrganizationUrl: '',
        homeProject: '',
        joinedAt: '2026-12-10T09:00:00.000Z',
        lastPullAt: null,
        lastPushAt: null,
        status: 'ok',
        heldFile: null,
        folder: { path: shared, id: info.id, installDir: b.installDir },
      },
    }),
  );
  const outside = () =>
    commitJobOutput(git, b.dir, OUTSIDE_EDIT_MESSAGE, 'Webshop', {
      onlyForPages: true,
    });
  const sync = new FolderSync({
    brains,
    git,
    runner: () => ({
      enqueue: () => ({}) as BrainJob,
      jobs: () => [],
      running: () => false,
      fail: () => true,
      release: () => undefined,
    }),
    changed: () => undefined,
    commitOutsideEdits: outside,
    installId: b.installDir,
    personName: () => b.installDir,
    oneDrive: async () => ({ installed: true, running: true, accounts: [] }),
    workDir: () => b.work,
    markers: new MarkerReads(),
  });
  stops.push(async () => {
    sync.start()();
    await sync.pull('x');
  });
  return {
    b,
    pull: () => sync.pull('x', { byHand: true }),
    /** A job begins, and the brain's page is opened. */
    use: async () => {
      await outside();
      await refreshIndex(git, b.dir, 'Webshop', { onlyForPages: true });
    },
  };
}
type Laptop = Awaited<ReturnType<typeof laptop>>;

/** What can go on without end: the files in the folder, and each laptop's commit. */
const state = async (all: Laptop[]) => [
  (await listChangeFiles(shared)).length,
  ...(await Promise.all(all.map((l) => head(l.b.dir)))),
];
/** The state after the third round and after the last. */
async function rounds(all: Laptop[], use: boolean, n = ROUNDS) {
  const seen: (string | number)[][] = [];
  for (let i = 0; i < n; i++) {
    for (const l of all) {
      if (use) await l.use();
      await l.pull();
    }
    seen.push(await state(all));
  }
  return { early: seen[2], late: seen[n - 1] };
}
const start = async () => {
  const a = await laptop(
    await starterIn(tmp, shared, {
      files: { '.gitignore': 'brain/lock\nwiki/ignored*\n' },
    }),
  );
  return [a, await laptop(await joinerIn(tmp, 'b', shared))] as const;
};

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-index-rounds-')),
  );
  shared = path.join(tmp, 'Shellie brain - Webshop');
  await fs.mkdir(shared);
  other.dirs = [];
  stops = [];
});
afterEach(async () => {
  for (const stop of stops) await stop();
  await fs.rm(tmp, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
});

it('a file never committed and an ignored page on each laptop end in nothing, and an edit still goes out', async () => {
  const [a, b] = await start();
  for (const l of [a, b]) {
    await write(l.b, `mine-${l.b.installDir}.txt`, 'never committed\n');
    await write(
      l.b,
      `wiki/ignored-${l.b.installDir}.md`,
      `# Only ${l.b.installDir}\n`,
    );
  }
  const r = await rounds([a, b], false);
  expect(r.late).toEqual(r.early);
  await write(a.b, 'wiki/x.md', '# X\n\nedited by hand\n');
  await write(b.b, 'reads/r.md', '# R\n');
  await rounds([a, b], false);
  expect(await read(b.b, 'wiki/x.md')).toBe('# X\n\nedited by hand\n');
  expect(await read(a.b, 'reads/r.md')).toBe('# R\n');
});

it('a page named with another form of the same accent on one laptop ends in nothing', async (ctx) => {
  const composed = 'wiki/caf\u00e9.md';
  const decomposed = 'wiki/cafe\u0301.md';
  const [a, b] = await start();
  await write(a.b, composed, '# C\n');
  await a.pull();
  await b.pull();
  await fs.rm(path.join(b.b.dir, composed));
  await write(b.b, decomposed, '# C\n');
  const names = await fs.readdir(path.join(b.b.dir, 'wiki'));
  ctx.skip(
    !names.includes(path.basename(decomposed)),
    'the file system keeps one form',
  );
  await write(a.b, 'mine.txt', 'x\n');
  await write(b.b, 'mine.txt', 'x\n');
  const r = await rounds([a, b], true);
  expect(r.late).toEqual(r.early);
});

it('another version commits its index at most once for an edit, and never for the other’s commit alone', async () => {
  const [a, b] = await start();
  other.dirs = [b.b.dir, b.b.work];
  await rounds([a, b], true, 5);
  const from = await head(a.b.dir);
  await write(a.b, 'wiki/new.md', '# New\n\nA page.\n');
  const r = await rounds([a, b], true, 5);
  expect(r.late).toEqual(r.early);
  const by = async (who: string) =>
    (
      await git.run(a.b.dir, [
        'log',
        '--no-merges',
        '--format=%H',
        `--author=${who}@install.shellie`,
        `${from}..HEAD`,
        '--',
        'index.md',
      ])
    )
      .split('\n')
      .filter(Boolean).length;
  expect(await by('a')).toBe(1);
  expect(await by('b')).toBe(0);

  // an edit on each, at the same time
  await write(a.b, 'wiki/a.md', '# A\n');
  await write(b.b, 'wiki/b.md', '# B\n');
  const two = await rounds([a, b], true, 5);
  expect(two.late).toEqual(two.early);
  for (const l of [a, b])
    expect([
      await read(l.b, 'wiki/a.md'),
      await read(l.b, 'wiki/b.md'),
    ]).toEqual(['# A\n', '# B\n']);
  expect(await by('a')).toBeLessThanOrEqual(3);
  expect(await by('b')).toBeLessThanOrEqual(2);
}, 300_000);
