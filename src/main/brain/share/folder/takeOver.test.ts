import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Brain } from '../../../../shared/brain';
import type { OneDriveState } from '../../../platform/Platform';
import { KEEPER_MESSAGE } from '../../brainCommits';
import { readOrigin } from '../files';
import { handOver, takeOverFolder } from '../keeper';
import type { FolderBrain } from './changeFiles';
import { syncFolder } from './exchange';
import { joinBrainFromFolder } from './joinFromFolder';
import { CHANGES_DIR, listChangeFiles } from './layout';
import { NotHereYetError } from './markers';
import { shareBrainToFolder } from './shareFolder';
import { git, machineIn, now, type Machine } from './testHelpers';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const DAY = 24 * 3600 * 1000;
const ANNA = 'a1a1a1aa-1111';
const BERT = 'b2b2b2bb-2222';
const ON: OneDriveState = {
  installed: true,
  running: true,
  accounts: [],
  libraries: [],
};
const WAITS = /have not arrived/;
const ACTIVE = "The keeper's Shellie sent changes in the last 14 days";

let tmp: string;
let folder: string;
let anna: FolderBrain;
let bert: FolderBrain;

const brainOf = (m: Machine, b: Brain): FolderBrain => ({
  git,
  dir: b.path,
  folder,
  work: m.deps.workDir(b.id),
  installDir: b.sharing!.folder!.installDir,
  // as after a start of the app, before the first sync
  root: '',
});
const sync = async (b: FolderBrain) => {
  const root = (
    await git.run(b.dir, ['rev-list', '--max-parents=0', 'HEAD'])
  ).trim();
  await syncFolder(
    { ...b, root },
    {
      me: { installId: 'x', keeper: false },
      now,
      mayStillSend: async () => true,
    },
  );
};
/** Dates every change file of the install whose folder starts with `who`. */
const dated = async (who: string, at: Date) => {
  for (const f of await listChangeFiles(folder))
    if (f.installDir.startsWith(who))
      await fs.utimes(path.join(folder, CHANGES_DIR, f.rel), at, at);
};
/** When the keeper's newest commit was made. */
const committed = async () =>
  1000 *
  Number(
    (
      await git.run(bert.dir, [
        'log',
        '-1',
        '--format=%ct',
        `--author=${ANNA}`,
        'HEAD',
      ])
    ).trim(),
  );
const take = (at: number, oneDrive = ON) =>
  takeOverFolder(git, bert, BERT, new Date(at), oneDrive);
const keeper = async (b: FolderBrain) => (await readOrigin(b.dir))?.keeper.name;

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-take-over-')),
  );
  const parent = path.join(tmp, 'Webshop - General');
  await fs.mkdir(parent);
  const a = await machineIn(tmp, 'Anna', ANNA);
  await a.addBrain();
  const r = await shareBrainToFolder(a.deps, { brainId: 'a', parent });
  if (r.status !== 'shared') throw new Error(r.status);
  folder = r.folder;
  anna = brainOf(a, a.brains.get('a')!);
  const b = await machineIn(tmp, 'Bert', BERT);
  bert = brainOf(b, await joinBrainFromFolder(b.deps, { folder }));
  await sync(bert);
  await dated('anna', now);
  await dated('bert', new Date(now.getTime() + 30 * DAY));
});
afterEach(() =>
  fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
);

it('takes over once the newest file of the keeper is older than 14 days', async () => {
  const t = (await committed()) + DAY;
  await dated('anna', new Date(t));
  await expect(take(t + 14 * DAY)).rejects.toThrow(ACTIVE);
  expect(await keeper(bert)).toBe('Anna');
  await take(t + 14 * DAY + 60_000);
  expect((await readOrigin(bert.dir))?.keeper).toEqual({
    installId: BERT,
    name: 'Bert',
  });
  expect((await git.run(bert.dir, ['log', '-1', '--format=%s'])).trim()).toBe(
    KEEPER_MESSAGE,
  );
  // the keeper already: nothing to do
  const at = await git.run(bert.dir, ['rev-parse', 'HEAD']);
  await take(t + 60 * DAY);
  expect(await git.run(bert.dir, ['rev-parse', 'HEAD'])).toBe(at);
});

it('goes by what the file reaches when it has no time, and by the keeper’s commits when it is gone', async () => {
  const at = (await committed()) / 1000;
  await dated('anna', new Date(0));
  await expect(take(at * 1000 + 14 * DAY)).rejects.toThrow(ACTIVE);
  for (const f of await listChangeFiles(folder))
    if (f.installDir.startsWith('anna'))
      await fs.rm(path.join(folder, CHANGES_DIR, f.rel));
  await expect(take(at * 1000 + 14 * DAY)).rejects.toThrow(ACTIVE);
  await take(at * 1000 + 15 * DAY);
  expect(await keeper(bert)).toBe('Bert');
});

it('goes by the keeper’s newest commit when its files look older', async () => {
  const t = await committed();
  await dated('anna', new Date(t - 30 * DAY));
  await expect(take(t + 14 * DAY)).rejects.toThrow(ACTIVE);
  await take(t + 14 * DAY + 60_000);
  expect(await keeper(bert)).toBe('Bert');
});

it('ignores a time of more than a day ahead: a clock that was wrong is no sign of life', async () => {
  const env = (at: number) => ({
    GIT_AUTHOR_DATE: new Date(at).toISOString(),
    GIT_COMMITTER_DATE: new Date(at).toISOString(),
  });
  const t = (await committed()) + 20 * DAY;
  await fs.writeFile(path.join(anna.dir, 'wiki/x.md'), 'ahead\n');
  await git.run(anna.dir, ['commit', '-qam', 'ahead'], {
    env: env(t + 300 * DAY),
  });
  await sync(anna);
  await sync(bert);
  await dated('anna', new Date(t + 23 * 3600 * 1000));
  await expect(take(t)).rejects.toThrow(ACTIVE);
  await dated('anna', new Date(t + 25 * 3600 * 1000));
  await take(t);
  expect(await keeper(bert)).toBe('Bert');
});

it('refuses while it cannot tell: OneDrive is off, the folder is gone or empty, a file waits', async () => {
  const t = now.getTime() + 30 * DAY;
  await expect(take(t, { ...ON, running: false })).rejects.toThrow(
    "OneDrive isn't running, so Shellie can't tell whether the keeper is still active.",
  );
  await expect(take(t, { ...ON, running: null })).rejects.toThrow(
    "Shellie can't tell whether OneDrive is running",
  );
  const slow = () => Promise.reject(new NotHereYetError());
  await expect(
    takeOverFolder(git, bert, BERT, new Date(t), ON, slow),
  ).rejects.toThrow(NotHereYetError);
  const late = path.join(
    folder,
    CHANGES_DIR,
    'carl-c3c3c3',
    '000001-aaaaaaaaaaaa.bundle',
  );
  await fs.mkdir(path.dirname(late));
  await fs.writeFile(late, 'not here yet\n');
  await expect(take(t)).rejects.toThrow(WAITS);
  await fs.rm(late);
  for (const f of await listChangeFiles(folder))
    await fs.rm(path.join(folder, CHANGES_DIR, f.rel));
  await expect(take(t)).rejects.toThrow("Can't find the Teams folder");
  await fs.rm(folder, { recursive: true });
  await expect(take(t)).rejects.toThrow("Can't find the Teams folder");
  expect(await keeper(bert)).toBe('Anna');
});

it('refuses on a brain that has read the files but is not on them yet', async () => {
  await fs.writeFile(path.join(anna.dir, 'wiki/x.md'), 'newer\n');
  await git.run(anna.dir, ['commit', '-qam', 'Edited outside a capture']);
  await sync(anna);
  await dated('anna', now);
  // a file of Bert's own in the way of the move
  await fs.writeFile(path.join(bert.dir, 'wiki/x.md'), 'mine\n');
  await sync(bert);
  await expect(take(now.getTime() + 30 * DAY)).rejects.toThrow(
    "doesn't have the folder's latest changes",
  );
});

it('a hand-over works as on a git brain', async () => {
  await sync(anna);
  await handOver(git, anna.dir, ANNA, BERT);
  await sync(anna);
  await sync(bert);
  expect(await keeper(bert)).toBe('Bert');
});
