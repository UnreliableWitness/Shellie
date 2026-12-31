import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderBotPage, type BotPage } from '../../shared/bots';
import { GitClient } from '../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git as rawGit,
  makeRepo,
} from '../test-helpers/gitRepo';
import { committedBots, lastBotChanges } from './committed';
import { readBotPages } from './pages';
import { readTeamPause, setTeamPause } from './teamPause';

const real = new GitClient();
const bot = (id: string, job = 'Rate it.'): BotPage => ({
  id,
  name: id,
  kind: 'triage',
  since: '2026-12-05T09:00:00.000Z',
  job,
});
const VERBS = ['rev-parse', 'ls-tree', 'cat-file', 'show', 'log', 'rev-list'];
let brain: string;
let calls: string[];
const git = {
  run: (...[dir, args, opts]: Parameters<GitClient['run']>) => {
    calls.push(args.find((a) => VERBS.includes(a)) ?? args.join(' '));
    return real.run(dir, args, opts);
  },
};
/** The git commands started since the last time this was asked. */
const started = () => calls.splice(0);

beforeEach(async () => {
  brain = makeRepo('brain');
  for (const dir of ['bots', 'brain', 'wiki'])
    await fs.mkdir(path.join(brain, dir), { recursive: true });
  commitFile(brain, 'bots/a.md', renderBotPage(bot('a')));
  commitFile(brain, 'bots/b.md', renderBotPage(bot('b')));
  calls = [];
});
afterEach(() => cleanupTempRepos());

describe('what a brain has committed of its bots', () => {
  it('pages and pause together: one list per HEAD, then no git at all', async () => {
    const [pages, pause] = await Promise.all([
      readBotPages(git, brain),
      readTeamPause(git, brain),
    ]);
    expect(pages.bots.map((b) => b.id)).toEqual(['a', 'b']);
    expect(pause).toBeNull();
    expect(started()).toEqual(['ls-tree', 'cat-file']);
    await readBotPages(git, brain);
    await readTeamPause(git, brain);
    expect(started()).toEqual([]);
  });
  it('a pause is seen by the very next read, and so is its end', async () => {
    const d = { git: real, person: { installId: 'i', name: 'Anna' } };
    expect(await readTeamPause(git, brain)).toBeNull();
    await setTeamPause(d, brain, { at: '2026-12-07T13:02:00Z', reason: null });
    expect((await readTeamPause(git, brain))?.by).toBe('Anna');
    await setTeamPause(d, brain, null);
    expect(await readTeamPause(git, brain)).toBeNull();
  });
  it('a commit that touches no bot lists again and shows nothing again', async () => {
    const first = await readBotPages(git, brain);
    started();
    commitFile(brain, 'wiki/x.md', 'x');
    expect(await readBotPages(git, brain)).toEqual(first);
    expect(started()).toEqual(['ls-tree']);
  });
  it('reads many pages with one git process, byte for byte', async () => {
    const jobs = {
      a: 'Één regel: prijs €5 🦉.',
      b: 'Rate it.\n\nabc blob 12\nmore',
      c: 'Rate it.',
    };
    for (const [id, job] of Object.entries(jobs))
      commitFile(brain, `bots/${id}.md`, renderBotPage(bot(id, job)));
    commitFile(brain, 'bots/d.md', '');
    const { files } = await committedBots(git, brain);
    expect(started()).toEqual(['ls-tree', 'cat-file']);
    for (const [id, job] of Object.entries(jobs))
      expect(files?.get(`bots/${id}.md`)?.text).toBe(
        renderBotPage(bot(id, job)),
      );
    expect(files?.get('bots/d.md')?.text).toBe('');
  });
  it.each([
    [
      'fails',
      // Waits for the real git: one left running fails unseen once the folder is gone.
      async (out: Promise<string>) => {
        await out;
        throw new Error('EBUSY');
      },
    ],
    ['is cut off', (out: Promise<string>) => out.then((t) => t.slice(0, -20))],
  ])('asks page by page when that one %s', async (_how, answer) => {
    const bad = {
      run: (...a: Parameters<GitClient['run']>) =>
        a[1].includes('cat-file') ? answer(git.run(...a)) : git.run(...a),
    };
    const pages = await readBotPages(bad, brain);
    expect(pages).toMatchObject({ bots: [{ id: 'a' }, { id: 'b' }] });
    expect(pages.failed).toBeUndefined();
    expect(started()).toContain('show');
  });
});

describe('who changed a bot last', () => {
  it('finds the HEAD once, however many bots there are', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    await lastBotChanges(git, brain, ids);
    const reads = vi.spyOn(fs, 'readFile');
    try {
      await lastBotChanges(git, brain, ['a']);
      const one = reads.mock.calls.length;
      reads.mockClear();
      await lastBotChanges(git, brain, ids);
      expect(reads.mock.calls.length).toBe(one);
    } finally {
      reads.mockRestore();
    }
  });
  const both = () => lastBotChanges(git, brain, ['a', 'b']);
  const lastOfA = async (by: Parameters<typeof lastBotChanges>[0]) =>
    (await lastBotChanges(by, brain, ['a']))[0];
  it('is asked once, and again only after a commit on a bot page', async () => {
    const first = await both();
    expect(first[0]).toMatchObject({ by: expect.any(String) });
    expect(started()).toEqual(['log', 'log']);
    expect(await both()).toEqual(first);
    expect(started()).toEqual([]);
    // One look at the new commits for all bots together.
    commitFile(brain, 'wiki/x.md', 'x');
    expect(await both()).toEqual(first);
    expect(started()).toEqual(['rev-list']);
    await fs.writeFile(
      path.join(brain, 'bots', 'a.md'),
      renderBotPage(bot('a', 'Rate it well.')),
    );
    rawGit(brain, 'commit', '-qam', 'edit', '--author', 'Bram <b@x>');
    expect((await both()).map((c) => c?.by)).toEqual(['Bram', first[1]?.by]);
  });
  it('a history that was taken back takes its answer along', async () => {
    const first = await both();
    commitFile(brain, 'bots/a.md', renderBotPage(bot('a', 'Other.')));
    rawGit(
      brain,
      'commit',
      '-q',
      '--amend',
      '--no-edit',
      '--author',
      'Z <z@x>',
    );
    expect((await both())[0]?.by).toBe('Z');
    rawGit(brain, 'reset', '-q', '--hard', 'HEAD~1');
    expect(await both()).toEqual(first);
  });
  it('a failure is no answer that is kept', async () => {
    const failing = { run: () => Promise.reject(new Error('EBUSY')) };
    expect(await lastOfA(failing)).toBeNull();
    expect(await lastOfA(git)).not.toBeNull();
  });

  it('a failure handed on to the next HEAD while it was under way is not kept either', async () => {
    let fail: ((e: Error) => void) | undefined;
    let moved = false;
    const first = {
      run: (dir: string, args: string[]) =>
        args.includes('log') && !fail
          ? new Promise<string>((_, reject) => (fail = reject))
          : real.run(dir, args).finally(() => {
              if (args.includes('rev-list')) moved = true;
            }),
    };
    const one = lastOfA(first);
    await expect.poll(() => fail).toBeDefined();
    commitFile(brain, 'wiki/x.md', 'x');
    const two = lastOfA(first);
    await expect.poll(() => moved).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    fail!(new Error('EBUSY'));
    await Promise.all([one, two]);
    expect(await lastOfA(git)).not.toBeNull();
  });
});
