import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RELATIONS_FILE } from '../../shared/projectRelations';
import { GitClient } from '../services/GitClient';
import { brainActivity } from './activity';
import { outsideEdits } from './health';
import { commitsSince, parseLog } from './newCommits';
import { pagesAddedSince } from './ontology/hooks';
import { pagesChangedByJobs } from './ontology/pass';
import { readSuggestions } from './project/suggestions';
import { scaffoldBrain } from './scaffold';
import { pickUpUncaptured } from './share/afterSync';
import { canTakeBackOntology, lastTidy } from './takeBack';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

describe('commitsSince', () => {
  const git = new GitClient();
  let root: string;
  let dir: string;
  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-newcommits-')),
    );
    dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  });
  const g = (...args: string[]) => git.run(dir, args);
  const head = async () => (await g('rev-parse', 'HEAD')).trim();
  const write = async (rel: string, text: string) => {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  };
  const commit = async (message: string, rel: string, text: string) => {
    await write(rel, text);
    await g('add', '-A');
    await g('commit', '-q', '--allow-empty', '-m', message);
  };
  const SINCE = '2026-01-01T00:00:00.000Z';
  /** All that is kept of the history; `at` is the folder, or another name of it nothing is kept for. */
  const ask = async (at: string) => {
    const [edits, tidy, activity, takeBack, added, changed, suggested] =
      await Promise.all([
        outsideEdits(at, git),
        lastTidy(git, at, new Date()),
        brainActivity(git, at, { installId: null }),
        canTakeBackOntology(git, at),
        pagesAddedSince(git, at, SINCE),
        pagesChangedByJobs(git, at, null),
        readSuggestions(git, at),
      ]);
    return {
      edits,
      tidy,
      activity,
      takeBack,
      added: [...added].sort(),
      changed,
      suggested,
    };
  };

  it('tells the new commits, newest first, with one git for all who ask', async () => {
    const was = await head();
    await commit('one', 'wiki/a.md', 'a');
    await commit('two\n\nits body', 'wiki/b.md', 'b');
    const now = await head();
    const run = vi.spyOn(git, 'run');
    const [a, b] = await Promise.all([
      commitsSince(git, dir, was, now),
      commitsSince(git, dir, was, now),
    ]);
    expect(b).toBe(a);
    expect(run).toHaveBeenCalledTimes(1);
    expect(a?.map((c) => [c.subject, c.body.trim(), c.files])).toEqual([
      ['two', 'its body', [{ status: 'A', path: 'wiki/b.md' }]],
      ['one', '', [{ status: 'A', path: 'wiki/a.md' }]],
    ]);
    expect(a?.[0].id).toBe(now);
  });

  it('reads separators in a message, line breaks, no files and quoted names', async () => {
    const was = await head();
    await commit('one', 'wiki/a.md', 'a');
    await g('commit', '-q', '--allow-empty', '-m', 'empty');
    // Windows has no such name; there a plain one goes through the same.
    const odd = process.platform === 'win32' ? 'wiki/é.md' : 'wiki/é"b\t.md';
    await commit('odd \x1e and \x1f\n\nM\nbody \x1e\x1f line', odd, 'b');
    const got = await commitsSince(git, dir, was, await head());
    expect(got?.map((c) => [c.subject, c.body.trim(), c.files])).toEqual([
      [
        'odd \x1e and \x1f',
        'M\nbody \x1e\x1f line',
        [{ status: 'A', path: odd }],
      ],
      ['empty', '', []],
      ['one', '', [{ status: 'A', path: 'wiki/a.md' }]],
    ]);
  });

  it('refuses a log it cannot read rather than leave a commit out', () => {
    expect(parseLog('')).toEqual([]);
    expect(() => parseLog('\0>123\0')).toThrow('could not be read');
  });

  it('tells nothing after a rewrite or a merge, or when git fails, and asks again after a failure', async () => {
    await commit('one', 'wiki/a.md', 'a');
    const was = await head();
    await g('commit', '-q', '--amend', '-m', 'other');
    expect(await commitsSince(git, dir, was, await head())).toBeNull();
    const base = await head();
    await g('checkout', '-q', '-b', 'side');
    await commit('side', 'wiki/s.md', 's');
    await g('checkout', '-q', '-');
    await g('merge', '-q', '--no-ff', '--no-edit', 'side');
    const merged = await head();
    expect(await commitsSince(git, dir, base, merged)).toBeNull();
    await commit('two', 'wiki/b.md', 'b');
    const now = await head();
    vi.spyOn(git, 'run').mockRejectedValueOnce(new Error('git'));
    expect(await commitsSince(git, dir, merged, now)).toBeNull();
    expect(await commitsSince(git, dir, merged, now)).toHaveLength(1);
  });

  it('starts one git for the history after a commit, whoever asks', async () => {
    await ask(dir);
    await commit('Brain: capture sources/a.md', 'wiki/a.md', 'a');
    const run = vi.spyOn(git, 'run');
    const next = await ask(dir);
    const history = run.mock.calls.filter(([, a]) => !a.includes('status'));
    expect(history).toHaveLength(1);
    expect(next).toEqual(await ask(`${dir}/.`));
  });

  it('knows when a source last changed from the new commits alone', async () => {
    const at = async (when: string, rel: string, text: string) => {
      await write(rel, text);
      await g('add', '-A');
      await git.run(dir, ['commit', '-q', '-m', 'x'], {
        env: { GIT_COMMITTER_DATE: when },
      });
    };
    const now = new Date('2026-12-20T12:00:00Z');
    const captured = async (): Promise<string[]> => {
      const asked: string[] = [];
      await pickUpUncaptured(
        {
          git,
          installId: 'here',
          brains: { get: () => ({ sharing: null, options: {} }) },
          runner: () => ({
            jobs: () => [],
            enqueue: (_: string, __: string, p: string) => asked.push(p),
          }),
        } as unknown as Parameters<typeof pickUpUncaptured>[0],
        'b1',
        dir,
        now,
      );
      return asked.sort();
    };
    await at('2026-12-20T08:00:00Z', 'sources/a.md', 'a');
    await at('2026-12-20T09:00:00Z', 'sources/b.md', 'b');
    expect(await captured()).toEqual(['sources/a.md', 'sources/b.md']);
    await at('2026-12-20T10:00:00Z', 'sources/c.md', 'c');
    await at('2026-12-20T11:45:00Z', 'sources/a.md', 'a2');
    const run = vi.spyOn(git, 'run');
    expect(await captured()).toEqual(['sources/b.md', 'sources/c.md']);
    const logs = run.mock.calls.filter(([, a]) => a.includes('log'));
    expect(logs).toHaveLength(1);
    expect(logs[0][1].some((a) => a.includes('...'))).toBe(true);
  });

  it('gives what reading the whole history gives, whatever was done to it', async () => {
    let seed = 11;
    const pick = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const subjects = [
      'By hand',
      'Edited outside a capture',
      'Brain: capture sources/a.md',
      'Brain: index',
      'Brain: sync',
      'Brain: tidy',
      'Brain: tidy taken back',
      'Brain: ontology accepted',
      'Brain: ontology taken back',
      'Brain: ways used',
      'Brain: project relations suggested',
    ];
    const suggestion = (n: number) =>
      JSON.stringify({
        format: 1,
        at: '2026-12-01T10:00:00.000Z',
        repositories: [
          {
            repository: `github.com/acme/r${n}`,
            read: true,
            summary: { value: 'About it.', reason: 'Its README.' },
          },
        ],
      });
    const seen = new Set<boolean>();
    await ask(dir);
    for (let i = 0; i < 40; i++) {
      const subject = subjects[pick(subjects.length)];
      const page = `wiki/p${pick(6)}.md`;
      const what = pick(12);
      if (what === 0) await g('reset', '-q', '--hard', 'HEAD~1');
      else if (what === 1)
        await g('commit', '-q', '--amend', '--allow-empty', '-m', subject);
      else if (what === 2) {
        // A page under another name.
        await commit('Brain: index', page, `# ${i}\n\nsame text\n`);
        await g('mv', page, `wiki/r${i}.md`);
        await g('commit', '-q', '-m', subject);
      } else if (what === 3) {
        await g('checkout', '-q', '-b', `side${i}`);
        await commit(subject, `wiki/side${i}.md`, 's');
        await g('checkout', '-q', '-');
        await commit('By hand', `wiki/main${i}.md`, 'm');
        await g('merge', '-q', '--no-edit', `side${i}`);
      } else if (what === 4) {
        await commit('Brain: index', page, 'x');
        await fs.rm(path.join(dir, page));
        await g('commit', '-qam', subject);
      } else if (what === 5)
        await commit(
          pick(2) ? 'Brain: project relations suggested' : subject,
          RELATIONS_FILE,
          suggestion(i),
        );
      else
        for (let n = 0; n <= pick(3); n++)
          await commit(subject, page, `# ${i} ${n}\n`);
      if (pick(3) === 0) continue;
      const fresh = await ask(`${dir}/${'./'.repeat(i + 1)}`);
      expect(await ask(dir), `step ${i}: ${what} ${subject}`).toEqual(fresh);
      seen.add(fresh.suggested !== null);
    }
    expect([...seen].sort()).toEqual([false, true]);
  });
});
