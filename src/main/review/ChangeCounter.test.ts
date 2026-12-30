import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { DocsWatcher, type ChangedPath } from '../docs/DocsWatcher';
import { GitClient } from '../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { ChangeCounter } from './ChangeCounter';
import { changedPaths, untrackedPaths } from './reviewGit';

afterAll(cleanupTempRepos);

/** A repository with a counter on a watcher the test tells what changed. */
function setup() {
  const repo = makeRepo();
  commitFile(repo, '.gitignore', 'dist/\n*.log\n');
  commitFile(repo, 'a.ts', 'a\n');
  commitFile(repo, 'b.ts', 'b\n');
  const base = git(repo, 'rev-parse', 'HEAD').trim();
  const client = new GitClient();
  const spy = vi.spyOn(client, 'run');
  let tick = 1;
  let known = true;
  const log: (ChangedPath & { at: number })[] = [];
  let now = 1_000_000;
  const counter = new ChangeCounter(
    client,
    {
      seen: () => tick,
      changedSince: (_dir, since) =>
        known
          ? [
              ...new Map(
                log.filter((c) => c.at > since).map((c) => [c.path, c]),
              ).values(),
            ]
          : null,
    },
    () => now,
  );
  const told = (p: string, moved = true) =>
    log.push({ path: p, moved, at: ++tick });
  const at = (p: string) => path.join(repo, p);
  return {
    repo,
    base,
    client,
    at,
    told,
    write(p: string, text = `${tick}\n`) {
      const isNew = !existsSync(at(p));
      mkdirSync(path.dirname(at(p)), { recursive: true });
      appendFileSync(at(p), text);
      told(p, isNew);
    },
    lose: () => {
      known = false;
    },
    later: (ms: number) => {
      now += ms;
    },
    /** The count, and which git commands it took. */
    async count(b = base) {
      spy.mockClear();
      const n = await counter.count(repo, b);
      const ran = spy.mock.calls
        .map(([, args]) =>
          args.find((a) => ['diff', 'ls-files', 'status'].includes(a)),
        )
        .sort();
      return { n, ran };
    },
  };
}

const BOTH = ['diff', 'ls-files'];

describe('ChangeCounter', () => {
  it('asks nothing for a build in an ignored folder, once it knows the folder', async () => {
    const t = setup();
    expect(await t.count()).toEqual({ n: 0, ran: BOTH });
    t.write('dist/one.js');
    expect(await t.count()).toEqual({ n: 0, ran: [...BOTH, 'status'] });
    for (let i = 0; i < 3; i++) {
      t.write(`dist/deep/${i}.js`);
      t.told('dist', false);
      expect(await t.count()).toEqual({ n: 0, ran: [] });
    }
  });

  it('asks nothing for an edit of a new file, and only the diff for one of a tracked file', async () => {
    const t = setup();
    await t.count();
    t.write('new.ts');
    expect(await t.count()).toEqual({ n: 1, ran: BOTH });
    t.write('new.ts');
    expect(await t.count()).toEqual({ n: 1, ran: [] });
    t.write('a.ts');
    expect(await t.count()).toEqual({ n: 2, ran: BOTH });
    t.write('a.ts');
    expect(await t.count()).toEqual({ n: 2, ran: ['diff'] });
    // Put back as it was.
    writeFileSync(t.at('a.ts'), 'a\n');
    t.told('a.ts', false);
    expect(await t.count()).toEqual({ n: 1, ran: ['diff'] });
  });

  it('does not take a folder for ignored that only holds ignored files', async () => {
    const t = setup();
    await t.count();
    t.write('logs/run.log');
    expect((await t.count()).n).toBe(0);
    t.write('logs/run.log');
    expect(await t.count()).toEqual({ n: 0, ran: [] });
    t.write('logs/read.md');
    expect((await t.count()).n).toBe(1);
  });

  it('asks again when the ignore rules, the index or the base change', async () => {
    const t = setup();
    await t.count();
    t.write('dist/one.js');
    await t.count();
    writeFileSync(t.at('.gitignore'), '');
    t.told('.gitignore', false);
    // The ignore file itself, and what it no longer hides.
    expect((await t.count()).n).toBe(2);
    git(t.repo, 'add', '-A');
    expect(await t.count()).toEqual({ n: 2, ran: BOTH });
    git(t.repo, 'commit', '-q', '-m', 'work');
    expect((await t.count()).n).toBe(2);
    const head = git(t.repo, 'rev-parse', 'HEAD').trim();
    expect(await t.count(head)).toEqual({ n: 0, ran: BOTH });
  });

  it('lists a file again that was away while git listed', async () => {
    const t = setup();
    await t.count();
    for (const back of [true, false]) {
      // Made again at once, or only later.
      t.write('new.ts');
      const real = t.client.run.bind(t.client);
      t.client.run = vi.fn(async (...a: Parameters<typeof real>) => {
        if (!a[1].includes('ls-files')) return real(...a);
        rmSync(t.at('new.ts'));
        const out = await real(...a);
        if (back) writeFileSync(t.at('new.ts'), 'again');
        return out;
      }) as typeof t.client.run;
      await t.count();
      t.client.run = real;
      writeFileSync(t.at('new.ts'), 'again');
      t.told('new.ts');
      expect((await t.count()).n).toBe(1);
      rmSync(t.at('new.ts'));
      t.told('new.ts');
      expect((await t.count()).n).toBe(0);
    }
  });

  it('sees a file that takes the name of a folder, also of an ignored one', async () => {
    const t = setup();
    await t.count();
    t.write('dist/one.js');
    mkdirSync(t.at('foo'));
    t.told('foo');
    expect((await t.count()).n).toBe(0);
    for (const p of ['dist', 'foo']) {
      rmSync(t.at(p), { recursive: true });
      writeFileSync(t.at(p), 'x');
      t.told(p);
    }
    expect((await t.count()).n).toBe(2);
  });

  it('sees an edit of a tracked file in node_modules, with the real watcher', async () => {
    const t = setup();
    mkdirSync(t.at('fix/node_modules/p'), { recursive: true });
    commitFile(t.repo, 'fix/node_modules/p/i.js', 'x\n');
    const base = git(t.repo, 'rev-parse', 'HEAD').trim();
    const watcher = new DocsWatcher(() => {});
    watcher.start('t', t.repo);
    try {
      const counter = new ChangeCounter(t.client, watcher);
      expect(await counter.count(t.repo, base)).toBe(0);
      const was = watcher.seen(t.repo)!;
      appendFileSync(t.at('fix/node_modules/p/i.js'), 'y\n');
      await vi.waitFor(() =>
        expect(
          watcher
            .changedSince(t.repo, was)
            ?.some((c) => c.path.includes('node_modules')),
        ).toBe(true),
      );
      expect(await counter.count(t.repo, base)).toBe(1);
    } finally {
      watcher.stopAll();
    }
  });

  it('sees a folder that moves in or out in one event', async () => {
    const t = setup();
    mkdirSync(path.join(t.repo, 'dist', 'kept'), { recursive: true });
    writeFileSync(t.at('dist/kept/x.ts'), '1');
    await t.count();
    renameSync(t.at('dist/kept'), t.at('kept'));
    t.told('kept');
    expect((await t.count()).n).toBe(1);
    rmSync(t.at('kept'), { recursive: true });
    t.told('kept');
    expect((await t.count()).n).toBe(0);
  });

  it('asks everything when the watcher lost track, and after 30 s', async () => {
    const t = setup();
    mkdirSync(t.at('src'));
    await t.count();
    t.told('src', false);
    expect((await t.count()).ran).toEqual([]);
    t.later(30_000);
    expect((await t.count()).ran).toEqual(BOTH);
    t.lose();
    expect((await t.count()).ran).toEqual(BOTH);
  });

  it('does not keep a failure', async () => {
    const t = setup();
    await expect(t.count('0'.repeat(40))).rejects.toThrow();
    expect(await t.count()).toEqual({ n: 0, ran: BOTH });
  });

  it('gives the number plain git gives after many random changes', async () => {
    const t = setup();
    let s = 7;
    const rnd = (n: number) => (s = (s * 1103515245 + 12345) % 2 ** 31) % n;
    const names = ['a.ts', 'b.ts', 'c.ts', 'dist/d.js', 'x.log', 'dir/e.ts'];
    let asked = 0;
    const rounds = 80;
    for (let i = 0; i < rounds; i++) {
      for (let k = rnd(3); k >= 0; k--) {
        const p = names[rnd(names.length)];
        const what = rnd(12);
        if (what < 7) t.write(p);
        else if (what < 9 && existsSync(t.at(p))) {
          rmSync(t.at(p));
          t.told(p);
        } else if (what === 9) git(t.repo, 'add', '-A');
        else if (what === 10) {
          writeFileSync(t.at('.gitignore'), rnd(2) ? 'dist/\n*.log\n' : '');
          t.told('.gitignore', false);
        } else if (existsSync(t.at('dir'))) {
          const left = readdirSync(t.at('dir'));
          rmSync(t.at('dir'), { recursive: true });
          t.told('dir');
          expect(left.length).toBeLessThan(2);
        }
      }
      const { n, ran } = await t.count();
      asked += ran.length;
      const plain = new GitClient();
      expect(n).toBe(
        (await changedPaths(plain, t.repo, t.base)).length +
          (await untrackedPaths(plain, t.repo)).length,
      );
    }
    expect(asked).toBeLessThan(rounds * 2);
  }, 60_000);
});
