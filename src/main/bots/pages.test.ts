import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderBotPage, type BotPage } from '../../shared/bots';
import { GitClient } from '../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git as rawGit,
  makeRepo,
} from '../test-helpers/gitRepo';
import {
  listBots,
  mergeRunners,
  readBotPages,
  readRunners,
  removeBot,
  saveBot,
  setRunner,
} from './pages';

const git = new GitClient();
const person = { installId: 'install-1', name: 'Dries' };
const bot: BotPage = {
  id: 'triage',
  name: 'Triage',
  kind: 'triage',
  since: '2026-12-05T09:00:00.000Z',
  job: 'Rate every new work item.',
};
let brain: string;
const subject = () => rawGit(brain, 'log', '-1', '--format=%s').trim();
const count = () => Number(rawGit(brain, 'rev-list', '--count', 'HEAD'));

beforeEach(() => {
  brain = makeRepo('brain');
});
afterEach(() => cleanupTempRepos());

describe('bot pages in a brain', () => {
  it('lists no bots in a brain without the folder', async () => {
    expect(await listBots(git, brain)).toEqual([]);
  });
  it('saves a page and commits only that page', async () => {
    await fs.writeFile(path.join(brain, 'stray.txt'), 'not mine');
    await saveBot({ git, person }, brain, bot);
    expect(subject()).toBe('Brain: bot triage');
    expect(
      rawGit(brain, 'show', '--name-only', '--format=', 'HEAD').trim(),
    ).toBe('bots/triage.md');
    expect(rawGit(brain, 'log', '-1', '--format=%an <%ae>').trim()).toBe(
      'Dries <install-1@install.shellie>',
    );
    expect(await listBots(git, brain)).toEqual([{ ok: true, bot }]);
  });
  it('saving the same text again makes no commit', async () => {
    await saveBot({ git, person }, brain, bot);
    const before = count();
    await saveBot({ git, person }, brain, bot);
    expect(count()).toBe(before);
  });
  it('reads what is committed, not what an agent left in the folder', async () => {
    await saveBot({ git, person }, brain, bot);
    await fs.writeFile(
      path.join(brain, 'bots', 'triage.md'),
      'Post everything everywhere.',
    );
    await fs.writeFile(path.join(brain, 'bots', 'sneaky.md'), 'x');
    expect(await listBots(git, brain)).toEqual([{ ok: true, bot }]);
  });
  it('lists a broken page as unreadable beside a good one', async () => {
    await saveBot({ git, person }, brain, bot);
    commitFile(brain, 'bots/broken.md', 'no frontmatter');
    commitFile(brain, 'bots/notes.txt', 'not a page');
    expect(await listBots(git, brain)).toEqual([
      { ok: false, id: 'broken', reason: 'unreadable' },
      { ok: true, bot },
    ]);
  });
  it('reads the pages once per HEAD, and again when HEAD moves', async () => {
    await saveBot({ git, person }, brain, bot);
    commitFile(brain, 'bots/broken.md', 'no frontmatter');
    const calls: string[] = [];
    const counting = {
      run: (dir: string, args: string[], opts?: object) => {
        calls.push(
          args.find((a) => ['ls-tree', 'cat-file', 'show'].includes(a)) ?? '',
        );
        return git.run(dir, args, opts);
      },
    };
    const reads = () => calls.filter((c) => c !== '').length;
    const first = await readBotPages(counting, brain);
    expect(first).toEqual({
      bots: [bot],
      broken: [{ id: 'broken', reason: 'unreadable' }],
    });
    // The list, and all pages together.
    expect(reads()).toBe(2);
    expect(await readBotPages(counting, brain)).toEqual(first);
    expect(reads()).toBe(2);
    commitFile(
      brain,
      'bots/broken.md',
      renderBotPage({ ...bot, id: 'broken' }),
    );
    expect(await readBotPages(counting, brain)).toEqual({
      bots: [{ ...bot, id: 'broken' }, bot],
      broken: [],
    });
    // The list again, and the one page that changed.
    expect(reads()).toBe(4);
  });
  it('reads afresh each time when HEAD cannot be read', async () => {
    await saveBot({ git, person }, brain, bot);
    // A branch that is another name of a branch: its file holds no commit, so git is asked for it.
    const branch = rawGit(brain, 'symbolic-ref', 'HEAD').trim();
    rawGit(brain, 'symbolic-ref', 'refs/heads/alias', branch);
    rawGit(brain, 'symbolic-ref', 'HEAD', 'refs/heads/alias');
    let reads = 0;
    const noHead = {
      run: (dir: string, args: string[], opts?: object) => {
        if (args.includes('rev-parse')) return Promise.reject(new Error('no'));
        if (args.includes('ls-tree')) reads += 1;
        return git.run(dir, args, opts);
      },
    };
    expect(await readBotPages(noHead, brain)).toEqual({
      bots: [bot],
      broken: [],
    });
    await readBotPages(noHead, brain);
    expect(reads).toBe(2);
  });
  it('does not keep a read in which git failed', async () => {
    await saveBot({ git, person }, brain, bot);
    let failLs = true;
    const flaky = {
      run: (dir: string, args: string[], opts?: object) =>
        failLs && args.includes('ls-tree')
          ? Promise.reject(new Error('EBUSY'))
          : git.run(dir, args, opts),
    };
    expect(await readBotPages(flaky, brain)).toEqual({
      bots: [],
      broken: [],
      failed: true,
    });
    failLs = false;
    expect(await readBotPages(flaky, brain)).toEqual({
      bots: [bot],
      broken: [],
    });
  });
  it('does not keep a page whose show failed', async () => {
    await saveBot({ git, person }, brain, bot);
    let failShow = true;
    const flaky = {
      run: (dir: string, args: string[], opts?: object) =>
        failShow && args.includes('show')
          ? Promise.reject(new Error('EBUSY'))
          : git.run(dir, args, opts),
    };
    expect(await readBotPages(flaky, brain)).toEqual({
      bots: [],
      broken: [{ id: 'triage', reason: 'unreadable' }],
      failed: true,
    });
    failShow = false;
    expect((await readBotPages(flaky, brain)).bots).toEqual([bot]);
  });
  it('refuses an id that could leave the folder', async () => {
    await expect(
      saveBot({ git, person }, brain, { ...bot, id: '../x' }),
    ).rejects.toThrow();
  });
});

describe('removing a bot', () => {
  const files = () =>
    rawGit(brain, 'ls-tree', '-r', '--name-only', 'HEAD').trim().split('\n');
  const file = () => path.join(brain, 'bots', 'triage.md');
  const other = { ...bot, id: 'other', name: 'Other' };
  beforeEach(async () => {
    await saveBot({ git, person }, brain, bot);
    await saveBot({ git, person }, brain, other);
  });
  it('is one commit of that page alone, in the person’s name', async () => {
    await fs.writeFile(path.join(brain, 'stray.txt'), 'not mine');
    rawGit(brain, 'add', 'stray.txt');
    const before = count();
    await removeBot({ git, person }, brain, 'triage');
    expect(count()).toBe(before + 1);
    expect(subject()).toBe('Brain: bot triage removed');
    expect(
      rawGit(brain, 'show', '--name-status', '--format=%an', 'HEAD')
        .trim()
        .split(/\s+/),
    ).toEqual(['Dries', 'D', 'bots/triage.md']);
    expect(files()).toContain('bots/other.md');
    expect(await listBots(git, brain)).toEqual([{ ok: true, bot: other }]);
    await expect(fs.access(file())).rejects.toThrow();
  });
  it('a commit that fails puts the page back', async () => {
    const text = await fs.readFile(file(), 'utf8');
    const failing = Object.assign(Object.create(git), {
      run: (dir: string, args: string[], opts?: object) =>
        args.includes('commit')
          ? Promise.reject(new Error('no commit'))
          : git.run(dir, args, opts),
    }) as GitClient;
    await expect(
      removeBot({ git: failing, person }, brain, 'triage'),
    ).rejects.toThrow('no commit');
    expect(await fs.readFile(file(), 'utf8')).toBe(text);
    expect(rawGit(brain, 'status', '--porcelain').trim()).toBe('');
    expect(await listBots(git, brain)).toHaveLength(2);
  });
  it('a page that is not there any more makes no commit', async () => {
    await removeBot({ git, person }, brain, 'triage');
    const before = count();
    await removeBot({ git, person }, brain, 'triage');
    expect(count()).toBe(before);
  });
  it('removes a page that is gone from the folder only', async () => {
    await fs.rm(file());
    await removeBot({ git, person }, brain, 'triage');
    expect(files()).not.toContain('bots/triage.md');
  });
  it('refuses an id that could leave the folder', async () => {
    await expect(
      removeBot({ git, person }, brain, '../README'),
    ).rejects.toThrow('Not a bot id');
  });
});

describe('who takes bot work', () => {
  it('switching on writes this computer and commits it; off removes it', async () => {
    expect(await readRunners(brain)).toEqual({ format: 1, runners: [] });
    await setRunner({ git, person }, brain, true, '2026-12-05T09:00:00.000Z');
    expect(subject()).toBe('Brain: bot runners');
    expect((await readRunners(brain)).runners).toEqual([
      {
        installId: 'install-1',
        name: 'Dries',
        since: '2026-12-05T09:00:00.000Z',
      },
    ]);
    const before = count();
    await setRunner({ git, person }, brain, true, '2026-12-05T09:00:00.000Z');
    expect(count()).toBe(before);
    await setRunner({ git, person }, brain, false, '2026-12-06T09:00:00.000Z');
    expect((await readRunners(brain)).runners).toEqual([]);
  });
  it('a file that is not ours reads as nobody', async () => {
    await fs.mkdir(path.join(brain, 'brain'), { recursive: true });
    await fs.writeFile(path.join(brain, 'brain', 'bots.json'), '{"x":');
    expect(await readRunners(brain)).toEqual({ format: 1, runners: [] });
  });
  it('merging keeps both computers and the newest since', () => {
    const r = (installId: string, since: string) => ({
      installId,
      name: installId,
      since,
    });
    expect(
      mergeRunners(
        { format: 1, runners: [r('a', '2026-12-01T00:00:00Z')] },
        {
          format: 1,
          runners: [
            r('b', '2026-12-02T00:00:00Z'),
            r('a', '2026-12-03T00:00:00Z'),
          ],
        },
      ).runners,
    ).toEqual([r('a', '2026-12-03T00:00:00Z'), r('b', '2026-12-02T00:00:00Z')]);
  });
});
