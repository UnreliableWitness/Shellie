import {
  promises as fsp,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { includesOf } from './gitAnswers';
import { GitClient } from './GitClient';

afterAll(cleanupTempRepos);

let client: GitClient;
let asked: string[];
/** The git commands really run since the last call. */
const ran = () => asked.splice(0);

beforeEach(() => {
  client = new GitClient();
  asked = [];
  const inner = client as unknown as {
    runGit: (cwd: string, args: string[], o: object) => Promise<string>;
  };
  const real = inner.runGit.bind(client);
  inner.runGit = (cwd, args, o) => {
    asked.push(args.join(' '));
    return real(cwd, args, o);
  };
});

describe('GitClient: answers kept while their files are unchanged', () => {
  it('asks for the remotes once, and again after the settings changed', async () => {
    const repo = makeRepo();
    expect(await client.remotes(repo)).toEqual([]);
    expect(await client.remoteUrl(repo, 'origin')).toBeNull();
    ran();
    expect(await client.remotes(repo)).toEqual([]);
    expect(await client.remoteUrl(repo, 'origin')).toBeNull();
    expect(ran()).toEqual([]);
    git(repo, 'remote', 'add', 'origin', 'https://a.example/x.git');
    expect(await client.remotes(repo)).toEqual(['origin']);
    expect(await client.remoteUrl(repo, 'origin')).toBe(
      'https://a.example/x.git',
    );
    git(repo, 'remote', 'set-url', 'origin', 'https://b.example/x.git');
    expect(await client.remoteUrl(repo, 'origin')).toBe(
      'https://b.example/x.git',
    );
    ran();
    await client.remoteUrl(repo, 'origin');
    expect(ran()).toEqual([]);
  });

  it('sees a change in a settings file the repository includes', async () => {
    const repo = makeRepo();
    git(repo, 'remote', 'add', 'origin', 'x:repo');
    const extra = path.join(repo, '.git', 'extra');
    git(repo, 'config', 'include.path', 'extra');
    expect(await client.remoteUrl(repo, 'origin')).toBe('x:repo');
    writeFileSync(extra, '[url "https://a.example/"]\n\tinsteadOf = x:\n');
    expect(await client.remoteUrl(repo, 'origin')).toBe(
      'https://a.example/repo',
    );
  });

  it('shares one git between askers of the same moment', async () => {
    const repo = makeRepo();
    await Promise.all([1, 2, 3].map(() => client.toplevel(repo)));
    expect(ran()).toHaveLength(1);
  });

  it('follows a commit, a new branch, a packed and a deleted one', async () => {
    const repo = makeRepo();
    const head = () => client.run(repo, ['rev-parse', 'HEAD']);
    const first = await head();
    expect(await head()).toBe(first);
    expect(await client.branchExists(repo, 'feat/a')).toBe(false);
    expect(await client.branchExists(repo, 'feat/a')).toBe(false);
    expect(ran()).toHaveLength(2);
    commitFile(repo, 'a.txt', 'a');
    expect((await head()).trim()).toBe(git(repo, 'rev-parse', 'HEAD').trim());
    git(repo, 'branch', 'feat/a');
    expect(await client.branchExists(repo, 'feat/a')).toBe(true);
    git(repo, 'pack-refs', '--all');
    expect(await client.branchExists(repo, 'feat/a')).toBe(true);
    git(repo, 'branch', '-D', 'feat/a');
    expect(await client.branchExists(repo, 'feat/a')).toBe(false);
    git(repo, 'checkout', '-q', '-b', 'other');
    expect(await client.currentBranch(repo)).toBe('other');
    git(repo, 'checkout', '-q', '--detach');
    expect(await client.currentBranch(repo)).toBeNull();
  });

  it('asks whether a commit is there once, and again when git dropped objects', async () => {
    const repo = makeRepo();
    commitFile(repo, 'a.txt', 'a');
    const sha = git(repo, 'rev-parse', 'HEAD').trim();
    const o = { baseRef: 'main', baseSha: sha };
    expect(await client.resolveBase(repo, o)).toBe(sha);
    expect(await client.resolveBase(repo, o)).toBe(sha);
    expect(ran()).toHaveLength(1);
    git(repo, 'reset', '-q', '--hard', 'HEAD~1');
    git(repo, 'reflog', 'expire', '--expire=now', '--all');
    rmSync(path.join(repo, '.git', 'ORIG_HEAD'), { force: true });
    git(repo, 'prune', '--expire=now');
    expect(await client.commitExists(repo, sha)).toBe(false);
  });

  /** Asks while git is held back, changes something before git runs and undoes it after; then asks again. */
  async function whileAsked<T>(
    ask: () => Promise<T>,
    change: () => void,
    undo: () => void,
  ): Promise<T> {
    const inner = client as unknown as {
      runGit: (...a: unknown[]) => Promise<string>;
    };
    const run = inner.runGit;
    let start!: () => void;
    let held!: () => void;
    const go = new Promise<void>((r) => (start = r));
    const waiting = new Promise<void>((r) => (held = r));
    inner.runGit = async (...a) => {
      held();
      await go;
      return run(...a);
    };
    const first = ask();
    await waiting;
    change();
    start();
    await first;
    undo();
    inner.runGit = run;
    return ask();
  }

  it('keeps no answer from a moment between, when all is back as it was', async () => {
    const repo = makeRepo();
    commitFile(repo, 'a.txt', 'a');
    git(repo, 'branch', 'feat/x');
    const sha = git(repo, 'rev-parse', 'HEAD').trim();
    // A rebase does this: off the branch and back on it.
    expect(
      await whileAsked(
        () => client.currentBranch(repo),
        () => git(repo, 'checkout', '-q', '--detach'),
        () => git(repo, 'checkout', '-q', 'main'),
      ),
    ).toBe('main');
    expect(
      await whileAsked(
        async () => (await client.run(repo, ['rev-parse', 'HEAD'])).trim(),
        () => git(repo, 'reset', '-q', '--hard', 'HEAD~1'),
        () => git(repo, 'reset', '-q', '--hard', sha),
      ),
    ).toBe(sha);
    expect(
      await whileAsked(
        () => client.branchExists(repo, 'feat/x'),
        () => git(repo, 'branch', '-D', 'feat/x'),
        () => git(repo, 'branch', 'feat/x', sha),
      ),
    ).toBe(true);
    for (const name of ['tmp', 'deep/er/tmp'])
      expect(
        await whileAsked(
          () => client.branchExists(repo, name),
          () => git(repo, 'branch', name),
          () => git(repo, 'branch', '-D', name),
        ),
      ).toBe(false);
  });

  it('keeps its answers while only the index is looked at', async () => {
    const repo = makeRepo();
    addOrigin(repo);
    const ask = () =>
      client.run(repo, ['rev-list', '--count', 'origin/main..HEAD']);
    await ask();
    writeFileSync(path.join(repo, 'new.txt'), 'x');
    git(repo, 'add', 'new.txt');
    ran();
    await ask();
    expect(ran()).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')(
    'follows the repository a linked folder is really in',
    async () => {
      const outer = makeRepo();
      const inner = makeRepo();
      mkdirSync(path.join(inner, 'sub'));
      const link = path.join(outer, 'ln');
      symlinkSync(path.join(inner, 'sub'), link);
      expect(await client.currentBranch(link)).toBe('main');
      git(inner, 'checkout', '-q', '-b', 'moved');
      expect(await client.currentBranch(link)).toBe('moved');
    },
  );

  it('does not answer for a folder that is gone', async () => {
    const repo = makeRepo();
    const sub = path.join(repo, 'sub');
    mkdirSync(sub);
    expect(await client.toplevel(sub)).toBe(repo);
    rmSync(sub, { recursive: true });
    expect(await client.toplevel(sub)).toBeNull();
  });

  it('runs a call with its own environment, and anything that changes something', async () => {
    const repo = makeRepo();
    for (let i = 0; i < 2; i++) {
      await client.run(repo, ['remote'], { env: { A: '1' } });
      await client.run(repo, ['worktree', 'prune']);
    }
    expect(ran()).toHaveLength(4);
  });
});

describe('GitClient.summary', () => {
  const task = () => {
    const repo = makeRepo();
    addOrigin(repo);
    const wt = path.join(path.dirname(repo), 'wt');
    git(repo, 'worktree', 'add', '-q', '--no-track', '-b', 'feat/s', wt);
    return { repo, wt };
  };

  it('counts the commits since the base again only when a ref moved', async () => {
    const { repo, wt } = task();
    const ahead = async () => (await client.summary(wt, 'origin/main')).ahead;
    expect(await ahead()).toBe(0);
    ran();
    expect(await ahead()).toBe(0);
    expect(ran()).toEqual([expect.stringContaining('status')]);
    commitFile(wt, 'a.txt', 'a');
    expect(await ahead()).toBe(1);
    // The base moves in the main checkout: another folder, the same refs.
    git(repo, 'update-ref', 'refs/remotes/origin/main', 'feat/s');
    expect(await ahead()).toBe(0);
  });

  it('runs no git while the watchers and the refs stand still', async () => {
    const { repo, wt } = task();
    const at = (seen: string | null) => client.summary(wt, 'origin/main', seen);
    await at('1');
    await at('1');
    ran();
    const kept = await at('1');
    expect(ran()).toEqual([]);
    writeFileSync(path.join(wt, 'new.txt'), 'x');
    expect((await at('2')).files).toEqual([{ status: '?', path: 'new.txt' }]);
    expect(kept.files).toEqual([]);
    await at('2');
    ran();
    // A push from anywhere changes the refs, not the worktree.
    git(wt, 'push', '-q', '-u', 'origin', 'feat/s');
    ran();
    await at('2');
    expect(ran()).toEqual([expect.stringContaining('status')]);
    // Not watched: always asked.
    await at(null);
    expect(ran()).toEqual([expect.stringContaining('status')]);
    git(repo, 'fetch', '-q');
  });

  it('asks again after half a minute, whatever the watchers say', async () => {
    const { wt } = task();
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(1_000_000);
      for (let i = 0; i < 3; i++) await client.summary(wt, 'origin/main', '1');
      ran();
      now.mockReturnValue(1_000_000 + 30_000);
      await client.summary(wt, 'origin/main', '1');
      expect(ran()).toEqual([expect.stringContaining('status')]);
    } finally {
      now.mockRestore();
    }
  });
});

describe('includesOf', () => {
  it('names the included files, and says when it cannot tell', () => {
    const file = path.resolve('/r/.git/config');
    expect(includesOf(file, '[core]\n\tpath = x\n')).toEqual([]);
    expect(
      includesOf(
        file,
        '[include]\n\tpath = a\n[includeIf "gitdir:~/w/"]\n\tpath = "b c"\n',
      ),
    ).toEqual([path.resolve('/r/.git/a'), path.resolve('/r/.git/b c')]);
    expect(includesOf(file, '[include] path = %(prefix)/x\n')).toBeNull();
    expect(
      includesOf(file, '[includeIf "onbranch:main"]\n\tpath = a\n'),
    ).toBeNull();
  });
});

describe('a home drive on a network that does not answer', () => {
  const drive = path.resolve('/no-such-home-drive');
  let looks: string[];

  beforeEach(() => {
    vi.stubEnv('HOMEDRIVE', drive);
    vi.stubEnv('HOMEPATH', `${path.sep}me`);
    looks = [];
    const real = fsp.stat;
    vi.spyOn(fsp, 'stat').mockImplementation(((
      ...args: Parameters<typeof fsp.stat>
    ) => {
      if (!String(args[0]).startsWith(drive)) return real(...args);
      looks.push(String(args[0]));
      return new Promise(() => {});
    }) as typeof fsp.stat);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('is not looked at when HOME says where the home folder is, as git does not either', async () => {
    const repo = makeRepo();
    vi.stubEnv('HOME', path.dirname(repo));
    expect(await client.remotes(repo)).toEqual([]);
    ran();
    expect(await client.remotes(repo)).toEqual([]);
    expect(ran()).toEqual([]);
    expect(looks).toEqual([]);
  });

  it('is looked at once, not by every question, and git is asked meanwhile', async () => {
    const repo = makeRepo();
    vi.stubEnv('HOME', '');
    const answers = await Promise.all([
      client.remotes(repo),
      client.remoteUrl(repo, 'origin'),
      client.run(repo, ['config', '--get', 'core.bare']),
    ]);
    expect(answers[0]).toEqual([]);
    ran();
    expect(await client.remotes(repo)).toEqual([]);
    expect(ran()).toEqual(['remote']);
    expect(looks).toHaveLength(1);
  });
});
