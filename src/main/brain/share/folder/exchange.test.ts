import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient, GitError } from '../../../services/GitClient';
import { MERGE_MESSAGE } from '../../brainCommits';
import {
  headsOf,
  readChangeFiles,
  unsentOf,
  type FolderBrain,
} from './changeFiles';
import {
  fillAgain,
  joinFolder,
  startFolder,
  syncFolder,
  type SyncResult,
} from './exchange';
import { CHANGES_DIR, listChangeFiles, readMarker, MARKER } from './layout';
import { readRecord, writeRecord } from './record';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
let tmp: string;
let shared: string;

const now = new Date('2026-12-17T10:00:00.000Z');
const T0 = Date.parse('2026-12-10T10:00:00Z') / 1000;

const info = {
  id: 'brain-1',
  name: 'Webshop',
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Webshop',
  sharedBy: 'Anna',
  sharedAt: now.toISOString(),
};

const head = async (dir: string) =>
  (await git.run(dir, ['rev-parse', 'HEAD'])).trim();

/** A page's text; git for Windows checks pages out with its own line endings, which is as good. */
const read = (b: FolderBrain, rel: string) =>
  fs.readFile(path.join(b.dir, rel), 'utf8').then(
    (text) => text.replaceAll('\r\n', '\n'),
    () => null,
  );

const write = async (b: FolderBrain, rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(b.dir, rel)), { recursive: true });
  await fs.writeFile(path.join(b.dir, rel), text);
};

/** A commit by the brain's install (`<id>@install.shellie`); `at` fixes its dates. */
const commit = async (
  b: FolderBrain,
  rel: string,
  text: string,
  o: { subject?: string; at?: number } = {},
) => {
  await write(b, rel, text);
  await git.run(b.dir, ['add', '-f', '--', rel]);
  const who = b.installDir;
  const when = o.at === undefined ? {} : { at: `@${o.at} +0000` };
  await git.run(b.dir, ['commit', '-q', '-m', o.subject ?? rel], {
    env: {
      GIT_AUTHOR_NAME: who,
      GIT_AUTHOR_EMAIL: `${who}@install.shellie`,
      GIT_COMMITTER_NAME: who,
      GIT_COMMITTER_EMAIL: `${who}@install.shellie`,
      ...(when.at
        ? { GIT_AUTHOR_DATE: when.at, GIT_COMMITTER_DATE: when.at }
        : {}),
    },
  });
  return head(b.dir);
};

const allow = async () => true;

/** `b` with real git, except that `hook` runs before each call and may fail it. */
const hooked = (
  b: FolderBrain,
  hook: (args: string[]) => Promise<Error | void>,
): FolderBrain => ({
  ...b,
  git: {
    run: async (cwd, args, o) => {
      const e = await hook(args);
      if (e) throw e;
      return git.run(cwd, args, o);
    },
  },
});

const isKeep = (args: string[]) =>
  args[0] === 'reset' && args.includes('--keep');

const syncWith = (b: FolderBrain) =>
  syncFolder(b, {
    me: { installId: b.installDir, keeper: false },
    now,
    mayStillSend: allow,
  });

/** A leftover ORIG_HEAD.lock, and an ORIG_HEAD naming `commit`: git's reset then leaves ORIG_HEAD as it is. */
const staleOrigHead = async (b: FolderBrain, commit: string) => {
  const at = async (rel: string) =>
    path.resolve(
      b.dir,
      (await git.run(b.dir, ['rev-parse', '--git-path', rel])).trim(),
    );
  await fs.writeFile(await at('ORIG_HEAD'), `${commit}\n`);
  await fs.writeFile(await at('ORIG_HEAD.lock'), '');
};

/** Every file Shellie moved aside in the brain's git dir. */
const asideFiles = async (b: FolderBrain): Promise<string[]> => {
  const root = path.resolve(
    b.dir,
    (await git.run(b.dir, ['rev-parse', '--git-path', 'shellie/aside'])).trim(),
  );
  const out: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await fs
      .readdir(d, { withFileTypes: true })
      .catch(() => []))
      if (e.isDirectory()) await walk(path.join(d, e.name));
      else out.push(path.join(d, e.name));
  };
  await walk(root);
  return out;
};
const sync = (
  b: FolderBrain,
  o: {
    keeper?: boolean;
    mayStillSend?: (range: string) => Promise<boolean>;
    at?: Date;
  } = {},
): Promise<SyncResult> =>
  syncFolder(b, {
    me: { installId: b.installDir, keeper: o.keeper ?? false },
    now: o.at ?? now,
    mayStillSend: o.mayStillSend ?? allow,
  });

const files = async (folder = shared) =>
  (await listChangeFiles(folder)).map((f) => f.rel);

/** A's brain with a root commit, made the shared brain of `folder`. */
async function starter(
  folder = shared,
  o: { brain?: boolean } = {},
): Promise<FolderBrain> {
  const dir = path.join(tmp, 'a');
  await fs.mkdir(dir, { recursive: true });
  await git.run(dir, ['init', '-q', '-b', 'main']);
  await git.run(dir, ['config', 'user.name', 'a']);
  await git.run(dir, ['config', 'user.email', 'a@install.shellie']);
  await fs.mkdir(path.join(dir, 'wiki'));
  await fs.writeFile(path.join(dir, 'wiki/index.md'), 'root\n');
  await fs.writeFile(path.join(dir, 'wiki/x.md'), 'x0\n');
  await fs.writeFile(path.join(dir, '.gitignore'), 'wiki/ignored*\n');
  if (o.brain ?? true) {
    await fs.writeFile(path.join(dir, 'SCHEMA.md'), 'schema\n');
    for (const s of ['capture', 'sync', 'lint', 'digest']) {
      await fs.mkdir(path.join(dir, '.claude/skills', s), { recursive: true });
      await fs.writeFile(path.join(dir, '.claude/skills', s, 'SKILL.md'), s);
    }
  }
  await git.run(dir, ['add', '.']);
  await git.run(dir, ['commit', '-q', '-m', 'Brain: created']);
  const b = {
    git,
    dir,
    folder,
    work: path.join(tmp, 'a-work'),
    installDir: 'a',
  };
  const marker = await startFolder(b, info);
  return { ...b, root: marker.root };
}

/** A colleague who joins from the folder. */
async function joiner(name: string, folder = shared): Promise<FolderBrain> {
  const dir = path.join(tmp, name);
  const work = path.join(tmp, `${name}-work`);
  const marker = await joinFolder(git, { folder, dir, work, now });
  await git.run(dir, ['config', 'user.name', name]);
  await git.run(dir, ['config', 'user.email', `${name}@install.shellie`]);
  return { git, dir, folder, work, installDir: name, root: marker.root };
}

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-exchange-')),
  );
  shared = path.join(tmp, 'Shellie brain - Webshop');
  await fs.mkdir(shared);
});
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('syncFolder', () => {
  it('two machines meet', async () => {
    const a = await starter();
    const b = await joiner('b');
    const start = await files();
    expect(start).toHaveLength(1);
    await commit(a, 'wiki/a.md', 'from a\n');
    await commit(b, 'wiki/b.md', 'from b\n');

    expect(await sync(a)).toMatchObject({
      outcome: 'ok',
      sent: 1,
      read: 0,
      moved: false,
    });
    const rb = await sync(b);
    expect(rb).toMatchObject({ outcome: 'ok', sent: 1, read: 1, moved: true });
    expect(rb.line).toBe(await head(b.dir));
    const ra = await sync(a);
    expect(ra).toMatchObject({ outcome: 'ok', sent: 0, read: 1, moved: true });

    expect(await head(a.dir)).toBe(await head(b.dir));
    for (const x of [a, b]) {
      expect(await read(x, 'wiki/a.md')).toBe('from a\n');
      expect(await read(x, 'wiki/b.md')).toBe('from b\n');
      expect((await git.run(x.dir, ['status', '--porcelain'])).trim()).toBe('');
    }
    // the start file and one each: the merge was not sent
    expect(await files()).toHaveLength(3);
    expect(ra.missing).toBe(0);
    expect(ra.waiting).toEqual([]);
  });

  it('quiet machines stay quiet', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(a, 'wiki/a.md', 'a\n');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(a);
    await sync(b);
    await sync(a);
    const before = await files();
    const headA = await head(a.dir);
    for (let i = 0; i < 5; i++) {
      for (const x of [a, b]) {
        expect(await sync(x)).toMatchObject({
          outcome: 'ok',
          sent: 0,
          read: 0,
          moved: false,
        });
      }
    }
    expect(await files()).toEqual(before);
    expect(await head(a.dir)).toBe(headA);
    expect(await head(b.dir)).toBe(headA);
  });

  it('held: reads, sends nothing and does not move; then sends and moves', async () => {
    const a = await starter();
    const b = await joiner('b');
    const c = await joiner('c');
    await commit(c, 'wiki/c.md', 'c\n');
    await sync(c);
    // A builds on C's change, then B's arrives: two heads, one inside A's HEAD
    await sync(a);
    const mine = await commit(a, 'wiki/a.md', 'a\n');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    const before = await files();

    const ranges: string[] = [];
    const held = await sync(a, {
      mayStillSend: async (r) => {
        ranges.push(r);
        return false;
      },
    });
    expect(held).toMatchObject({
      outcome: 'held',
      sent: 0,
      read: 1,
      moved: false,
      losses: [],
    });
    expect(await files()).toEqual(before);
    expect(await head(a.dir)).toBe(mine);
    expect(await headsOf(a)).toHaveLength(2);

    // two heads now: the range still names exactly the unsent commit
    const ok = await sync(a, {
      mayStillSend: async (r) => {
        ranges.push(r);
        const listed = (await git.run(a.dir, ['rev-list', r]))
          .split('\n')
          .filter(Boolean);
        expect(listed).toEqual(await unsentOf(a));
        expect(listed).toEqual([mine]);
        return true;
      },
    });
    expect(ranges).toHaveLength(2);
    expect(ok).toMatchObject({ outcome: 'ok', sent: 1, moved: true });
    expect(await files()).toHaveLength(before.length + 1);
    expect(await read(a, 'wiki/b.md')).toBe('b\n');
    expect(await read(a, 'wiki/c.md')).toBe('c\n');
    expect(await read(a, 'wiki/a.md')).toBe('a\n');
  });

  it('asks no question and writes no file when nothing is unsent', async () => {
    const a = await starter();
    let asked = 0;
    const r = await sync(a, {
      mayStillSend: async () => {
        asked++;
        return true;
      },
    });
    expect(asked).toBe(0);
    expect(r).toMatchObject({ outcome: 'ok', sent: 0 });
    expect(await files()).toHaveLength(1);
  });

  it('starts over when a commit is made between sending and moving', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    await commit(a, 'wiki/a.md', 'a\n');
    let late: string | null = null;
    const r = await sync(a, {
      mayStillSend: async () => {
        if (!late) late = await commit(a, 'wiki/late.md', 'late\n');
        return true;
      },
    });
    expect(r).toMatchObject({ outcome: 'ok', sent: 2, read: 1 });
    expect(late).not.toBeNull();
    expect(await unsentOf(a)).toEqual([]);
    expect(await read(a, 'wiki/late.md')).toBe('late\n');
    expect(await read(a, 'wiki/b.md')).toBe('b\n');
    await sync(b);
    expect(await read(b, 'wiki/late.md')).toBe('late\n');
  });
});

describe('nothing dropped', () => {
  it('a commit made right before the reset is kept, and the sync starts over', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    await commit(a, 'wiki/a.md', 'a\n');
    let late: string | null = null;
    const sly = {
      ...a,
      git: {
        run: async (
          cwd: string,
          args: string[],
          o?: Parameters<GitClient['run']>[2],
        ) => {
          if (!late && args[0] === 'reset' && args.includes('--keep'))
            late = await commit(a, 'wiki/late.md', 'late\n');
          return git.run(cwd, args, o);
        },
      },
    };
    const r = await syncFolder(sly, {
      me: { installId: 'a', keeper: false },
      now,
      mayStillSend: allow,
    });
    expect(r.outcome).toBe('ok');
    expect(late).not.toBeNull();
    await git.run(a.dir, ['merge-base', '--is-ancestor', late!, 'HEAD']);
    expect(await unsentOf(a)).toEqual([]);
    expect(await read(a, 'wiki/late.md')).toBe('late\n');
    expect(await read(a, 'wiki/b.md')).toBe('b\n');
  });

  it('a stale ORIG_HEAD is never taken for what HEAD was', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    // an old ORIG_HEAD naming a commit on another branch
    await git.run(a.dir, ['checkout', '-q', '-b', 'side']);
    const other = await commit(a, 'wiki/other.md', 'other\n');
    await git.run(a.dir, ['checkout', '-q', 'main']);
    await commit(a, 'wiki/a.md', 'a\n');
    await staleOrigHead(a, other);
    const r = await sync(a);
    expect(r).toMatchObject({ outcome: 'ok', moved: true, sent: 1 });
    expect(await head(a.dir)).toBe(r.line);
    expect(await read(a, 'wiki/a.md')).toBe('a\n');
    expect(await read(a, 'wiki/b.md')).toBe('b\n');
    expect(await read(a, 'wiki/other.md')).toBeNull();
    expect(await files()).toHaveLength(3);
  });

  it('a commit right before the reset is kept with a stale ORIG_HEAD too', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    await commit(a, 'wiki/a.md', 'a\n');
    await staleOrigHead(a, a.root);
    let late: string | null = null;
    const r = await syncWith(
      hooked(a, async (args) => {
        if (!late && isKeep(args))
          late = await commit(a, 'wiki/late.md', 'late\n');
      }),
    );
    expect(r.outcome).toBe('ok');
    await git.run(a.dir, ['merge-base', '--is-ancestor', late!, 'HEAD']);
    expect(await read(a, 'wiki/late.md')).toBe('late\n');
    expect(await read(a, 'wiki/b.md')).toBe('b\n');
  });

  it('a commit whose way back is blocked is kept, and sent at the next sync', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    await commit(a, 'wiki/a.md', 'a\n');
    let late: string | null = null;
    let keeps = 0;
    await expect(
      syncWith(
        hooked(a, async (args) => {
          if (!isKeep(args)) return;
          keeps++;
          if (keeps === 1) late = await commit(a, 'wiki/late.md', 'late\n');
          if (keeps === 2) return new Error('the way back is blocked');
        }),
      ),
    ).rejects.toThrow('the way back is blocked');
    expect(
      (
        await git.run(a.dir, [
          'for-each-ref',
          '--format=%(objectname)',
          'refs/shellie/kept/',
        ])
      ).trim(),
    ).toBe(late);

    const r = await sync(a);
    expect(r).toMatchObject({ outcome: 'ok', sent: 1 });
    await git.run(a.dir, ['merge-base', '--is-ancestor', late!, 'HEAD']);
    expect(await read(a, 'wiki/late.md')).toBe('late\n');
    expect(
      (await git.run(a.dir, ['for-each-ref', 'refs/shellie/kept/'])).trim(),
    ).toBe('');
    await sync(b);
    expect(await read(b, 'wiki/late.md')).toBe('late\n');
  });

  it('a brain not built on the root sends nothing and says so', async () => {
    const a = await starter();
    await git.run(a.dir, ['checkout', '-q', '--orphan', 'other']);
    await git.run(a.dir, ['commit', '-q', '-m', 'elsewhere']);
    await expect(sync(a)).rejects.toThrow(/not built on/);
    expect(await files()).toHaveLength(1);
  });

  it('a merge made by hand is sent, so its resolution is not dropped', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(a, 'wiki/a.md', 'a\n');
    await sync(a);
    const theirs = await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    // A takes B's change in by hand, with a change of its own in the merge
    await readChangeFiles(a, { now });
    await git.run(a.dir, ['merge', '-q', '--no-commit', '--no-ff', theirs]);
    await write(a, 'wiki/index.md', 'resolved by hand\n');
    await git.run(a.dir, ['commit', '-q', '-am', 'merge by hand']);
    const merged = await head(a.dir);
    expect(await unsentOf(a)).toEqual([merged]);
    expect((await sync(a)).sent).toBe(1);
    expect(await read(a, 'wiki/index.md')).toBe('resolved by hand\n');
    await sync(b);
    expect(await read(b, 'wiki/index.md')).toBe('resolved by hand\n');
  });
});

describe('uncommitted files', () => {
  it('an uncommitted edit stays', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/x.md', 'from b\n');
    await sync(b);
    const before = await head(a.dir);
    await write(a, 'wiki/x.md', 'mine\n');

    const r = await sync(a);
    expect(r).toMatchObject({ outcome: 'dirty', moved: false, losses: [] });
    expect(await read(a, 'wiki/x.md')).toBe('mine\n');
    expect(await head(a.dir)).toBe(before);

    await git.run(a.dir, ['commit', '-q', '-am', 'mine']);
    expect((await sync(a)).outcome).toBe('ok');
    expect(await read(a, 'wiki/x.md')).not.toBeNull();
  });

  it('an untracked file the line also brings is never overwritten', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/new.md', 'from b\n');
    await sync(b);
    await write(a, 'wiki/new.md', 'mine\n');
    expect((await sync(a)).outcome).toBe('dirty');
    expect(await read(a, 'wiki/new.md')).toBe('mine\n');
  });

  it('an ignored file the line also brings is moved aside, never lost, and never stops the sync', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/ignored.md', 'from b\n');
    await sync(b);
    await write(a, 'wiki/ignored.md', 'mine\n');
    expect(await sync(a)).toMatchObject({ outcome: 'ok', moved: true });
    expect(await read(a, 'wiki/ignored.md')).toBe('from b\n');
    const kept = await asideFiles(a);
    expect(kept).toHaveLength(1);
    expect(kept[0].replace(/\\/g, '/')).toMatch(/\/wiki\/ignored\.md$/);
    expect(await fs.readFile(kept[0], 'utf8')).toBe('mine\n');
  });

  it('an ignored file with the same text stays where it is', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/ignored.md', 'same\n');
    await sync(b);
    await write(a, 'wiki/ignored.md', 'same\n');
    expect(await sync(a)).toMatchObject({ outcome: 'ok', moved: true });
    expect(await asideFiles(a)).toEqual([]);
  });

  it('an ignored file where the line puts a folder is moved aside', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/ignored-d/page.md', 'from b\n');
    await sync(b);
    await write(a, 'wiki/ignored-d', 'mine\n');
    expect(await sync(a)).toMatchObject({ outcome: 'ok', moved: true });
    expect(await read(a, 'wiki/ignored-d/page.md')).toBe('from b\n');
    expect(await asideFiles(a)).toHaveLength(1);
  });

  it('an ignored file goes back when the move fails', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/ignored.md', 'from b\n');
    await sync(b);
    await write(a, 'wiki/ignored.md', 'mine\n');
    const broken = {
      ...a,
      git: {
        run: (
          cwd: string,
          args: string[],
          o?: Parameters<GitClient['run']>[2],
        ) =>
          args[0] === 'reset'
            ? Promise.reject(new Error('disk on fire'))
            : git.run(cwd, args, o),
      },
    };
    await expect(
      syncFolder(broken, {
        me: { installId: 'a', keeper: false },
        now,
        mayStillSend: allow,
      }),
    ).rejects.toThrow('disk on fire');
    expect(await read(a, 'wiki/ignored.md')).toBe('mine\n');
    expect(await asideFiles(a)).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')(
    'a file put back never replaces what took its place, and every file is tried',
    async () => {
      const a = await starter();
      const b = await joiner('b');
      await git.run(b.dir, ['add', '-f', '--', '.']);
      await commit(b, 'wiki/ignored.md', 'from b\n');
      await commit(b, 'wiki/ignored2.md', 'from b 2\n');
      await sync(b);
      await write(a, 'wiki/ignored.md', 'mine\n');
      await write(a, 'wiki/ignored2.md', 'mine 2\n');
      const broken = hooked(a, async (args) => {
        if (!isKeep(args)) return;
        // a link to nowhere takes the first file's place
        await fs.symlink('nowhere', path.join(a.dir, 'wiki/ignored.md'));
        return new Error('disk on fire');
      });
      await expect(syncWith(broken)).rejects.toThrow('disk on fire');
      expect(
        (await fs.lstat(path.join(a.dir, 'wiki/ignored.md'))).isSymbolicLink(),
      ).toBe(true);
      expect(await read(a, 'wiki/ignored2.md')).toBe('mine 2\n');
      const kept = await asideFiles(a);
      expect(kept).toHaveLength(1);
      expect(await fs.readFile(kept[0], 'utf8')).toBe('mine\n');
    },
  );

  it('the look for ignored files reads only the paths the line changes', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/ignored.md', 'from b\n');
    await sync(b);
    await write(a, 'wiki/ignored-big/one.md', '1\n');
    await write(a, 'wiki/ignored-big/two.md', '2\n');
    const outputs: string[] = [];
    const watched: FolderBrain = {
      ...a,
      git: {
        run: async (cwd, args, o) => {
          const out = await git.run(cwd, args, o);
          if (args.includes('status')) outputs.push(out);
          return out;
        },
      },
    };
    expect((await syncWith(watched)).outcome).toBe('ok');
    expect(outputs.length).toBeGreaterThan(0);
    expect(outputs.join('')).not.toContain('ignored-big');
  });

  it('a file that differs only in case is in the way where git ignores case', async () => {
    const a = await starter();
    const b = await joiner('b');
    await git.run(a.dir, ['config', 'core.ignorecase', 'true']);
    await commit(b, 'wiki/Foo.md', 'from b\n');
    await sync(b);
    await write(a, 'wiki/foo.md', 'mine\n');
    expect((await sync(a)).outcome).toBe('dirty');
    expect(await read(a, 'wiki/foo.md')).toBe('mine\n');
  });

  it('a file deleted on disk that the line changes stays deleted', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/x.md', 'from b\n');
    await sync(b);
    await fs.rm(path.join(a.dir, 'wiki/x.md'));
    expect((await sync(a)).outcome).toBe('dirty');
    expect(await read(a, 'wiki/x.md')).toBeNull();
  });

  it('an untracked file where the line puts a folder stays', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/d/page.md', 'from b\n');
    await sync(b);
    await write(a, 'wiki/d', 'mine\n');
    expect((await sync(a)).outcome).toBe('dirty');
    expect(await read(a, 'wiki/d')).toBe('mine\n');
  });

  it('an edit to a page the line leaves alone does not stop the move', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/x.md', 'from b\n');
    await sync(b);
    await write(a, 'wiki/index.md', 'mine\n');
    await write(a, 'wiki/scratch.md', 'scratch\n');
    const r = await sync(a);
    expect(r).toMatchObject({ outcome: 'ok', moved: true });
    expect(await read(a, 'wiki/x.md')).toBe('from b\n');
    expect(await read(a, 'wiki/index.md')).toBe('mine\n');
    expect(await read(a, 'wiki/scratch.md')).toBe('scratch\n');
  });

  it('a failed move for any other reason throws', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/x.md', 'from b\n');
    await sync(b);
    const broken = {
      ...a,
      git: {
        run: (
          cwd: string,
          args: string[],
          o?: Parameters<GitClient['run']>[2],
        ) =>
          args[0] === 'reset'
            ? Promise.reject(new Error('disk on fire'))
            : git.run(cwd, args, o),
      },
    };
    await expect(
      syncFolder(broken, {
        me: { installId: 'a', keeper: false },
        now,
        mayStillSend: allow,
      }),
    ).rejects.toThrow('disk on fire');
  });
});

/** Whether this machine's temporary folder ignores case, as macOS and Windows disks do. */
const caseless = existsSync(os.tmpdir().toUpperCase());

describe('a move that fails half-way', () => {
  /** A's brain with `locked/y.md` and `wiki/gone.md`; B's line changes both, x.md, and adds wiki/new.md. */
  async function halfWay() {
    const a = await starter();
    await write(a, 'locked/y.md', 'y0\n');
    await git.run(a.dir, ['add', '--', 'locked/y.md']);
    await commit(a, 'wiki/gone.md', 'gone\n');
    await sync(a);
    const b = await joiner('b');
    await write(b, 'locked/y.md', 'y1\n');
    await write(b, 'wiki/new.md', 'new\n');
    await fs.rm(path.join(b.dir, 'wiki/gone.md'));
    await git.run(b.dir, ['add', '-A']);
    await commit(b, 'wiki/x.md', 'from b\n');
    await sync(b);
    return a;
  }
  // a folder git cannot write in makes the reset fail after it wrote other files; Windows has no such folder
  const locked = (a: FolderBrain, mode: number) =>
    fs.chmod(path.join(a.dir, 'locked'), mode);

  it.skipIf(process.platform === 'win32')(
    "puts back what it wrote, throws git's error, and the next sync moves",
    async () => {
      const a = await halfWay();
      const before = await head(a.dir);
      await locked(a, 0o555);
      try {
        await expect(sync(a)).rejects.toBeInstanceOf(GitError);
        expect(await head(a.dir)).toBe(before);
        expect(await read(a, 'wiki/x.md')).toBe('x0\n');
        expect(await read(a, 'wiki/gone.md')).toBe('gone\n');
        expect(await read(a, 'wiki/new.md')).toBeNull();
        expect(await read(a, 'locked/y.md')).toBe('y0\n');
        expect(await git.run(a.dir, ['status', '--porcelain'])).toBe('');
      } finally {
        await locked(a, 0o755);
      }
      expect(await sync(a)).toMatchObject({ outcome: 'ok', moved: true });
      expect(await read(a, 'wiki/x.md')).toBe('from b\n');
      expect(await read(a, 'locked/y.md')).toBe('y1\n');
      expect(await read(a, 'wiki/gone.md')).toBeNull();
    },
  );

  it.skipIf(process.platform === 'win32')(
    "leaves a person's file it did not write, and says dirty",
    async () => {
      const a = await halfWay();
      await locked(a, 0o555);
      const saving: FolderBrain = {
        ...a,
        git: {
          run: async (cwd, args, o) => {
            try {
              return await git.run(cwd, args, o);
            } catch (e) {
              // the person saves over a page the failed reset wrote
              if (isKeep(args)) await write(a, 'wiki/x.md', 'mine\n');
              throw e;
            }
          },
        },
      };
      try {
        expect((await syncWith(saving)).outcome).toBe('dirty');
        expect(await read(a, 'wiki/x.md')).toBe('mine\n');
        expect(await read(a, 'wiki/gone.md')).toBe('gone\n');
        expect(await read(a, 'wiki/new.md')).toBeNull();
      } finally {
        await locked(a, 0o755);
      }
    },
  );

  // a read-only folder makes the move fail (none on Windows); where the disk tells case apart there is no clash to undo
  it.skipIf(process.platform === 'win32' || !caseless)(
    'a page renamed only in case stays on a disk that ignores case',
    async () => {
      const a = await starter();
      await write(a, 'locked/y.md', 'y0\n');
      await git.run(a.dir, ['add', '--', 'locked/y.md']);
      await commit(a, 'wiki/Foo.md', 'foo\n');
      await sync(a);
      const b = await joiner('b');
      await write(b, 'locked/y.md', 'y1\n');
      await git.run(b.dir, ['add', '--', 'locked/y.md']);
      await git.run(b.dir, ['mv', 'wiki/Foo.md', 'wiki/foo.md']);
      await commit(b, 'wiki/x.md', 'from b\n');
      await sync(b);
      await locked(a, 0o555);
      try {
        await expect(sync(a)).rejects.toBeInstanceOf(GitError);
        expect(await git.run(a.dir, ['status', '--porcelain'])).toBe('');
        expect(await read(a, 'wiki/Foo.md')).toBe('foo\n');
      } finally {
        await locked(a, 0o755);
      }
      expect(await sync(a)).toMatchObject({ outcome: 'ok', moved: true });
      expect(await read(a, 'wiki/foo.md')).toBe('foo\n');
    },
  );

  it('a branch git cannot move leaves no page staged and gone', async () => {
    const a = await halfWay();
    // a lock a crashed git left: the reset writes the index and files, then cannot move the branch
    const lock = path.resolve(
      a.dir,
      (
        await git.run(a.dir, [
          'rev-parse',
          '--git-path',
          'refs/heads/main.lock',
        ])
      ).trim(),
    );
    await fs.writeFile(lock, '');
    await expect(sync(a)).rejects.toBeInstanceOf(GitError);
    expect(await git.run(a.dir, ['status', '--porcelain'])).toBe('');
    expect(await read(a, 'wiki/x.md')).toBe('x0\n');
    expect(await read(a, 'wiki/gone.md')).toBe('gone\n');
    expect(await read(a, 'wiki/new.md')).toBeNull();
    await fs.rm(lock);
    expect(await sync(a)).toMatchObject({ outcome: 'ok', moved: true });
    expect(await read(a, 'wiki/x.md')).toBe('from b\n');
  });
});

describe('history', () => {
  it('recorded commits stay', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(a, 'wiki/a.md', 'a\n');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(a);
    await sync(b);
    await sync(a);
    const merge = await head(a.dir);
    expect(
      (await git.run(a.dir, ['rev-list', '--parents', '-n1', merge]))
        .trim()
        .split(' '),
    ).toHaveLength(3);
    await commit(
      a,
      'brain/state.json',
      JSON.stringify({ lastSyncCommit: merge }),
    );
    await sync(a);
    await sync(b);
    await git.run(b.dir, ['cat-file', '-e', `${merge}^{commit}`]);
    expect(
      await git
        .run(b.dir, ['merge-base', '--is-ancestor', merge, 'HEAD'])
        .then(() => true),
    ).toBe(true);
    expect(await head(b.dir)).toBe(await head(a.dir));
  });

  it('a lost job comes back to its machine once, after a sync that worked', async () => {
    const a = await starter();
    const b = await joiner('b');
    const subject = 'Brain: capture sources/notes/a.md';
    await commit(a, 'wiki/x.md', 'a wins\n', { subject, at: T0 });
    const lost = await commit(b, 'wiki/x.md', 'b loses\n', {
      subject,
      at: T0 + 60,
    });
    await sync(a);
    const rb = await sync(b);
    expect(rb.outcome).toBe('ok');
    const message = await git.run(b.dir, ['log', '-1', '--format=%B']);
    expect(message).toContain(MERGE_MESSAGE);
    expect(rb.losses.map((l) => l.commit)).toEqual([lost]);
    expect((await sync(b)).losses).toEqual([]);
    // not this machine's, and A is no keeper
    expect((await sync(a)).losses).toEqual([]);
  });
});

describe('the folder', () => {
  it('an empty or missing folder changes nothing', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    await commit(a, 'wiki/a.md', 'a\n');
    const headA = await head(a.dir);
    const recordA = await readRecord(git, a.dir);

    const away = path.join(tmp, 'away');
    await fs.rename(path.join(shared, CHANGES_DIR), away);
    await expect(sync(a)).rejects.toThrow();
    expect(await head(a.dir)).toBe(headA);
    expect(await readRecord(git, a.dir)).toEqual(recordA);
    expect(await fs.readdir(shared)).toEqual([]);

    await fs.rm(shared, { recursive: true });
    await expect(sync(a)).rejects.toThrow();
    expect(await head(a.dir)).toBe(headA);

    await fs.mkdir(shared);
    await fs.rename(away, path.join(shared, CHANGES_DIR));
    expect(await sync(a)).toMatchObject({ outcome: 'ok', moved: true });
  });

  it('files gone but the marker there: counted as missing, nothing written; fillAgain repairs', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    await sync(a);
    const line = await head(a.dir);
    // somebody empties the folder, the marker stays
    for (const f of await files())
      await fs.rm(path.join(shared, CHANGES_DIR, f));
    const r = await sync(a);
    expect(r).toMatchObject({ outcome: 'ok', missing: 2, moved: false });
    expect(await files()).toEqual([]);

    const whole = await fillAgain(a);
    expect(whole.whole).toBe(true);
    expect(await files()).toEqual([whole.rel]);
    const d = await joiner('d');
    expect(await head(d.dir)).toBe(line);
    expect(await read(d, 'wiki/b.md')).toBe('b\n');
  });

  it('files still waiting are reported, not missing', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    const [, bFile] = await files();
    // a file cut short, as one OneDrive has not finished
    const p = path.join(shared, CHANGES_DIR, bFile);
    const data = await fs.readFile(p);
    await fs.writeFile(p, data.subarray(0, 40));
    const r = await sync(a);
    expect(r.outcome).toBe('ok');
    expect(r.missing).toBe(0);
    expect(r.waiting.map((w) => w.file.rel)).toEqual([bFile]);
  });

  it('a marker of another brain throws before anything is sent', async () => {
    const a = await starter();
    await commit(a, 'wiki/a.md', 'a\n');
    const other = path.join(tmp, 'other');
    await fs.mkdir(path.join(other, CHANGES_DIR), { recursive: true });
    await fs.writeFile(
      path.join(other, CHANGES_DIR, MARKER),
      JSON.stringify({ format: 1, ...info, root: 'f'.repeat(40) }),
    );
    let asked = false;
    await expect(
      sync(
        { ...a, folder: other },
        {
          mayStillSend: async () => {
            asked = true;
            return true;
          },
        },
      ),
    ).rejects.toThrow();
    expect(asked).toBe(false);
    expect(await files(other)).toEqual([]);
  });

  it('the 201st file makes a starting point', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    await sync(a);
    const count = (await files()).length;
    for (const x of [a, b]) {
      const r = await readRecord(git, x.dir);
      await writeRecord(git, x.dir, { ...r, filesAtLastWhole: count - 201 });
    }
    // a member writes none
    await sync(b);
    expect(await files()).toHaveLength(count);

    await sync(a, { keeper: true });
    const after = await listChangeFiles(shared);
    expect(after).toHaveLength(count + 1);
    const whole = after.filter((f) => f.whole && f.installDir === 'a');
    expect(whole).toHaveLength(2);
    expect(whole.map((f) => f.tip)).toContain((await head(a.dir)).slice(0, 12));

    await sync(a, { keeper: true });
    expect(await listChangeFiles(shared)).toHaveLength(count + 1);
  });

  it('a starting point that fails does not undo or hide the sync', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    const count = (await files()).length;
    const r = await readRecord(git, a.dir);
    await writeRecord(git, a.dir, { ...r, filesAtLastWhole: count - 201 });
    const broken = {
      ...a,
      git: {
        run: (
          cwd: string,
          args: string[],
          o?: Parameters<GitClient['run']>[2],
        ) =>
          args[0] === 'bundle' && args[1] === 'create'
            ? Promise.reject(new Error('no room'))
            : git.run(cwd, args, o),
      },
    };
    const got = await syncFolder(broken, {
      me: { installId: 'a', keeper: true },
      now,
      mayStillSend: allow,
    });
    expect(got).toMatchObject({ outcome: 'ok', moved: true });
    expect(got.wholeError).toContain('no room');
    expect(await read(a, 'wiki/b.md')).toBe('b\n');
    expect(await files()).toHaveLength(count);
    // tried again at the next sync
    expect((await sync(a, { keeper: true })).wholeError).toBeUndefined();
    expect(await files()).toHaveLength(count + 1);
  });

  it('under the limit the keeper writes no starting point', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    await sync(a, { keeper: true });
    expect(await files()).toHaveLength(2);
  });
});

describe('startFolder', () => {
  it('writes the whole first file, then the marker', async () => {
    const a = await starter();
    const marker = await readMarker(shared);
    expect(marker).toMatchObject({ format: 1, ...info, root: a.root });
    expect(a.root).toBe(await head(a.dir));
    const list = await listChangeFiles(shared);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ installDir: 'a', seq: 1, whole: true });
  });

  it('starts clean, and with the protections of a share', async () => {
    const a = await starter();
    const second = path.join(tmp, 'second');
    await fs.mkdir(second);
    await startFolder({ ...a, folder: second }, info);
    const list = await listChangeFiles(second);
    expect(list.map((f) => f.seq)).toEqual([1]);
    const record = await readRecord(git, a.dir);
    expect(record.read).toEqual([list[0].rel]);
    expect(record.lastSeq).toBe(1);
    expect(await headsOf(a)).toEqual([a.root]);
    const config = async (k: string) =>
      (await git.run(a.dir, ['config', '--local', k])).trim();
    expect(await config('core.symlinks')).toBe('false');
    expect(await config('fetch.fsckObjects')).toBe('true');
  });

  it('a start that fails puts the old heads and record back', async () => {
    const a = await starter();
    const record = await readRecord(git, a.dir);
    const heads = await headsOf(a);
    const second = path.join(tmp, 'second');
    // the install's own folder cannot be made: a file has its name
    await fs.mkdir(path.join(second, CHANGES_DIR), { recursive: true });
    await fs.writeFile(path.join(second, CHANGES_DIR, 'a'), 'in the way');
    await expect(startFolder({ ...a, folder: second }, info)).rejects.toThrow();
    expect(await readRecord(git, a.dir)).toEqual(record);
    expect(await headsOf(a)).toEqual(heads);
  });

  it('a marker that cannot be written puts the old heads and record back', async () => {
    const a = await starter();
    // a record no start writes: a file of the first folder still waits
    await writeRecord(git, a.dir, {
      ...(await readRecord(git, a.dir)),
      waiting: { 'b/000001-aaaaaaaaaaaa.bundle': now.toISOString() },
    });
    const record = await readRecord(git, a.dir);
    const heads = await headsOf(a);
    const second = path.join(tmp, 'second');
    await fs.mkdir(second);
    // another start's marker lands once the first file is written
    const OUT = 'refs/shellie/out';
    const raced = hooked(a, async (args) => {
      if (args[0] === 'update-ref' && args[1] === '-d' && args[2] === OUT)
        await fs.writeFile(path.join(second, CHANGES_DIR, MARKER), '{}');
    });
    await expect(
      startFolder({ ...raced, folder: second }, info),
    ).rejects.toThrow(/marker/);
    expect(await readRecord(git, a.dir)).toEqual(record);
    expect(await headsOf(a)).toEqual(heads);
  });

  it('rejects a commit with a parent', async () => {
    const a = await starter();
    await commit(a, 'wiki/a.md', 'a\n');
    const fresh = path.join(tmp, 'fresh');
    await fs.mkdir(fresh);
    await expect(
      startFolder({ ...a, folder: fresh, work: path.join(tmp, 'w2') }, info),
    ).rejects.toThrow();
    expect(await fs.readdir(fresh)).toEqual([]);
  });

  it('rejects a folder with a marker before writing anything', async () => {
    await starter();
    const before = await files();
    const dir = path.join(tmp, 'z');
    await fs.mkdir(dir);
    await git.run(dir, ['init', '-q', '-b', 'main']);
    await git.run(dir, [
      '-c',
      'user.name=z',
      '-c',
      'user.email=z@install.shellie',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'z',
    ]);
    await expect(
      startFolder(
        {
          git,
          dir,
          folder: shared,
          work: path.join(tmp, 'z-work'),
          installDir: 'z',
        },
        info,
      ),
    ).rejects.toThrow();
    expect(await files()).toEqual(before);
  });
});

describe('joinFolder', () => {
  it('join: HEAD is the line on main, a clean tree, the git way protections', async () => {
    const a = await starter();
    await commit(a, 'wiki/a.md', 'a\n');
    await sync(a);
    const b = await joiner('b');
    expect(await head(b.dir)).toBe(await head(a.dir));
    expect((await git.run(b.dir, ['symbolic-ref', 'HEAD'])).trim()).toBe(
      'refs/heads/main',
    );
    expect(
      (
        await git.run(b.dir, ['status', '--porcelain', '--untracked-files=all'])
      ).trim(),
    ).toBe('');
    const config = async (k: string) =>
      (await git.run(b.dir, ['config', '--local', k])).trim();
    expect(await config('core.autocrlf')).toBe('false');
    expect(await config('core.symlinks')).toBe('false');
    expect(await config('core.longpaths')).toBe('true');
    expect(await config('fetch.fsckObjects')).toBe('true');
    expect(await read(b, 'wiki/a.md')).toBe('a\n');
  });

  it('refuses a folder that already holds something', async () => {
    await starter();
    const dir = path.join(tmp, 'full');
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'keep.txt'), 'mine');
    await expect(
      joinFolder(git, { folder: shared, dir, work: path.join(tmp, 'w'), now }),
    ).rejects.toThrow();
    expect(await fs.readdir(dir)).toEqual(['keep.txt']);
  });

  it('joins with what there is when a file waits', async () => {
    const a = await starter();
    const b = await joiner('b');
    await commit(b, 'wiki/b.md', 'b\n');
    await sync(b);
    const [, bFile] = await files();
    const p = path.join(shared, CHANGES_DIR, bFile);
    await fs.writeFile(p, (await fs.readFile(p)).subarray(0, 40));
    const c = await joiner('c');
    expect(await head(c.dir)).toBe(a.root);
  });

  it('says the files have not arrived when no line can be made, and leaves nothing', async () => {
    await starter();
    for (const f of await files()) {
      const p = path.join(shared, CHANGES_DIR, f);
      await fs.writeFile(p, (await fs.readFile(p)).subarray(0, 40));
    }
    const dir = path.join(tmp, 'c');
    await expect(
      joinFolder(git, { folder: shared, dir, work: path.join(tmp, 'w'), now }),
    ).rejects.toThrow(/not arrived/);
    await expect(fs.stat(dir)).rejects.toThrow();

    // an empty folder that was there stays, empty
    await fs.mkdir(dir);
    await expect(
      joinFolder(git, { folder: shared, dir, work: path.join(tmp, 'w'), now }),
    ).rejects.toThrow(/not arrived/);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it('opens only the newest starting point', async () => {
    const a = await starter();
    await commit(a, 'wiki/a.md', 'a\n');
    await sync(a);
    await fillAgain(a);
    const opened: string[] = [];
    const counting = {
      run: (
        cwd: string,
        args: string[],
        o?: Parameters<GitClient['run']>[2],
      ) => {
        if (args.includes('fetch'))
          opened.push(...args.filter((x) => x.endsWith('.bundle')));
        return git.run(cwd, args, o);
      },
    };
    const dir = path.join(tmp, 'c');
    await joinFolder(counting, {
      folder: shared,
      dir,
      work: path.join(tmp, 'c-work'),
      now,
    });
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/-all\.bundle$/);
    expect(await head(dir)).toBe(await head(a.dir));
  });

  it('refuses a line that is not a brain, and leaves nothing', async () => {
    await starter(shared, { brain: false });
    const dir = path.join(tmp, 'c');
    const work = path.join(tmp, 'c-work');
    await expect(
      joinFolder(git, { folder: shared, dir, work, now }),
    ).rejects.toThrow(/not a brain/);
    await expect(fs.stat(dir)).rejects.toThrow();
    await expect(fs.stat(work)).rejects.toThrow();
  });

  it('refuses a folder without a marker', async () => {
    const dir = path.join(tmp, 'c');
    await expect(
      joinFolder(git, { folder: shared, dir, work: path.join(tmp, 'w'), now }),
    ).rejects.toThrow();
    await expect(fs.stat(dir)).rejects.toThrow();
  });
});
