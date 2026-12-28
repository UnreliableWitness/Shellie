import fs from 'node:fs/promises';
import { AZURE_DIR } from '../../../shared/brainAzure';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrainSchema,
  type BrainJob,
  type BrainJobKind,
} from '../../../shared/brain';
import type { RunInput } from '../runRecorder';
import { GitAuthError, GitClient } from '../../services/GitClient';
import { BrainStore } from '../BrainStore';
import { commitJobOutput, OUTSIDE_EDIT_MESSAGE } from '../brainHandlers';
import { onBrainGitIdle, withBrainGit } from '../gitMutex';
import { scaffoldBrain } from '../scaffold';
import { scrubBrain } from '../scrub';
import { acquireLock, readState, releaseLock, writeState } from '../state';
import { SQUASH_MESSAGE } from '../brainCommits';
import { copyTemplate } from '../../test-helpers/gitTemplate';
import { BrainSync, RAN_AGAIN, type SyncRunner } from './BrainSync';
import { writeOrigin } from './files';
import { unsentSecretFile } from './secretScan';
import { noTidying } from '../../test-helpers/noTidying';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;

let root: string;
let server: string;
let a: string;
let b: string;
let brains: BrainStore;
let changed: string[];
let offs: (() => void)[];

const write = async (dir: string, rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await fs.writeFile(path.join(dir, rel), text);
};
const exists = (dir: string, rel: string) =>
  fs.access(path.join(dir, rel)).then(
    () => true,
    () => false,
  );
const commit = async (
  dir: string,
  message: string,
  env?: Record<string, string>,
) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message], { env });
};
const pushB = () => git.run(b, ['push', '-q', 'origin', 'main']);
const head = async (dir: string) =>
  (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
const serverHead = async () =>
  (await git.run(root, ['--git-dir', server, 'rev-parse', 'main'])).trim();
const serverLog = () =>
  git.run(root, ['--git-dir', server, 'log', '-p', '--all']);
const PAGE = (line: string) =>
  `---\ntype: topic\n---\n# X\n\none\n${line}\nthree\n`;

/** A runner that records what is queued and failed, never running anything. */
function fakeRunner() {
  const list: BrainJob[] = [];
  const queued: [BrainJobKind, string | null, unknown][] = [];
  const failed: [string, string][] = [];
  const state = { busy: false };
  let n = 0;
  const runner: SyncRunner = {
    enqueue: (brainId, kind, source = null, opts) => {
      queued.push([kind, source, opts ?? {}]);
      const job = record(brainId, kind, source, 'queued', opts?.replays ?? 0);
      if (opts?.target) job.target = opts.target;
      list.unshift(job);
      return job;
    },
    jobs: () => [...list],
    running: () => state.busy,
    fail: (_id, jobId, error) => {
      failed.push([jobId, error]);
      return true;
    },
    release: () => undefined,
  };
  function record(
    brainId: string,
    kind: BrainJobKind,
    source: string | null,
    status: BrainJob['status'],
    replays: number,
  ): BrainJob {
    return {
      id: `j${++n}`,
      brainId,
      kind,
      source,
      status,
      startedAt: null,
      endedAt: null,
      sessionId: null,
      result: null,
      error: null,
      background: false,
      agent: 'claude',
      model: null,
      replays,
    };
  }
  /** A job that ran already, as the runner's list keeps it. */
  const ran = (kind: BrainJobKind, source: string | null, replays: number) => {
    const job = record('a', kind, source, 'done', replays);
    list.unshift(job);
    return job;
  };
  return { runner, queued, failed, ran, state };
}

let fake: ReturnType<typeof fakeRunner>;

function sync(
  over: Partial<ConstructorParameters<typeof BrainSync>[0]> = {},
): BrainSync {
  return new BrainSync({
    brains,
    git,
    runner: () => fake.runner,
    changed: (id) => changed.push(id),
    commitOutsideEdits: (id) =>
      commitJobOutput(
        git,
        brains.get(id)?.path ?? '',
        OUTSIDE_EDIT_MESSAGE,
        'Acme',
      ),
    pushDelayMs: 20,
    ...over,
  });
}

const sharing = () => brains.get('a')?.sharing;

/** A brain on a server (`server.git`, from `seed`) and two clones of it, A and B: built once, copied per test. */
async function serverAndTwoClones(root: string) {
  const seed = path.join(root, 'seed');
  const server = path.join(root, 'server.git');
  await scaffoldBrain(git, seed, 'Acme');
  await writeOrigin(seed, {
    format: 1,
    organizationUrl: 'https://dev.azure.com/o',
    project: 'p',
    name: 'Acme',
    keeper: { installId: 'keeper-1', name: 'Dries' },
    sharedAt: '2026-11-13T09:00:00.000Z',
  });
  await write(seed, 'wiki/x.md', PAGE('two'));
  await commit(seed, 'Brain: capture sources/seed.md');
  await git.run(root, ['init', '-q', '--bare', '-b', 'main', server]);
  await noTidying(server);
  await git.run(seed, ['remote', 'add', 'origin', server]);
  await git.run(seed, ['push', '-q', 'origin', 'main']);
  for (const dir of [path.join(root, 'a'), path.join(root, 'b')]) {
    await git.run(root, [
      'clone',
      '-q',
      '-c',
      'core.autocrlf=false',
      server,
      dir,
    ]);
    await git.run(dir, ['config', 'user.name', 'Shellie']);
    await git.run(dir, ['config', 'user.email', 'shellie@localhost']);
  }
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-sync-'));
  await copyTemplate('server and two clones', root, serverAndTwoClones);
  server = path.join(root, 'server.git');
  a = path.join(root, 'a');
  b = path.join(root, 'b');
  brains = new BrainStore(path.join(root, 'brains.json'));
  await brains.load();
  await brains.add(
    BrainSchema.parse({
      id: 'a',
      name: 'Acme',
      connectionId: 'c',
      project: 'p',
      path: a,
      createdAt: '2026-11-13T09:00:00.000Z',
      sharing: {
        home: 'company',
        remoteUrl: server,
        repositoryId: 'r',
        homeOrganizationUrl: 'https://dev.azure.com/o',
        homeProject: 'p',
        joinedAt: '2026-11-13T09:00:00.000Z',
        lastPullAt: null,
        lastPushAt: null,
        status: 'ok',
        heldFile: null,
      },
    }),
  );
  fake = fakeRunner();
  changed = [];
  offs = [];
});

afterEach(async () => {
  offs.forEach((off) => off());
  await fs.rm(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
});

describe('BrainSync', () => {
  it('brings a link a colleague committed in as a plain file, also in a brain joined before', async () => {
    const text = path.join(root, 'target.txt');
    await fs.writeFile(text, '/etc/hosts');
    const id = (await git.run(b, ['hash-object', '-w', text])).trim();
    await git.run(b, [
      'update-index',
      '--add',
      '--cacheinfo',
      `120000,${id},sources/spec.pdf`,
    ]);
    await git.run(b, ['commit', '-q', '-m', 'Brain: add']);
    await git.run(b, ['push', '-q', 'origin', 'HEAD:main']);
    await git
      .run(a, ['config', '--unset', 'core.symlinks'])
      .catch(() => undefined);
    await sync().pull('a');
    const file = path.join(a, 'sources/spec.pdf');
    expect((await fs.lstat(file)).isFile()).toBe(true);
    expect(await fs.readFile(file, 'utf8')).toBe('/etc/hosts');
    expect((await git.run(a, ['status', '--porcelain'])).trim()).toBe('');
  });

  /** The git commands started while `fn` ran, by name. */
  const gitsOf = async (fn: () => Promise<void>): Promise<string[]> => {
    const run = vi.spyOn(git, 'run');
    try {
      await fn();
      return run.mock.calls.map(([, args]) =>
        args.find((x) => /^[a-z]/.test(x) && !x.includes('='))!,
      );
    } finally {
      run.mockRestore();
    }
  };

  it('a pull that finds nothing new asks git only for edits and the fetch, and a push after it nothing', async () => {
    const s = sync({ installId: 'keeper-1' });
    offs.push(onBrainGitIdle((dir) => s.afterGit(dir)));
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await s.pull('a');
    await s.push('a');
    // The first look after a commit goes the whole way; the second finds HEAD where the first left it.
    await s.pull('a');
    await new Promise((r) => setTimeout(r, 100));
    await s.push('a');
    const before = sharing()?.lastPullAt;
    await new Promise((r) => setTimeout(r, 5));
    const gits = await gitsOf(async () => {
      await s.pull('a');
      await s.push('a');
      await new Promise((r) => setTimeout(r, 100));
    });
    // The fetch: the remotes, the address, the ssh command, the fetch itself.
    expect(gits).toEqual(['status', 'remote', 'remote', 'config', 'fetch']);
    expect(sharing()?.status).toBe('ok');
    expect(sharing()?.lastPullAt).not.toBe(before);
  });

  it('a git turn that committed nothing starts no git for its push', async () => {
    const s = sync();
    expect(await gitsOf(() => s.push('a'))).toEqual([]);
  });

  it('an outside edit is committed and sent also after pulls that found nothing', async () => {
    const s = sync();
    await s.pull('a');
    await s.push('a');
    await s.pull('a');
    await write(a, 'wiki/new.md', PAGE('by hand'));
    await s.pull('a');
    await s.push('a');
    expect(await git.run(a, ['status', '--porcelain'])).toBe('');
    expect(await git.run(a, ['show', 'HEAD:index.md'])).toContain('new');
    expect(await serverHead()).toBe(await head(a));
  });

  it('an edited Azure overview, which the index lists, is looked at in full again', async () => {
    const s = sync();
    await s.pull('a');
    await s.push('a');
    await s.pull('a');
    const pull = async () => void (await s.pull('a'));
    const idle = await gitsOf(pull);
    await write(a, 'not-in-the-index.txt', 'x\n');
    expect(await gitsOf(pull)).toEqual(idle);
    await write(a, `${AZURE_DIR}/prod/overview.md`, '# Prod\n');
    expect((await gitsOf(pull)).length).toBeGreaterThan(idle.length);
  });

  it('the keeper still finds a source that arrives after pulls that found nothing', async () => {
    const s = sync({ installId: 'keeper-1' });
    await s.pull('a');
    await s.push('a');
    await s.pull('a');
    expect(fake.queued).toEqual([]);
    await git.run(b, ['pull', '-q', 'origin', 'main']);
    await write(b, 'sources/late.md', 'from B\n');
    const old = '2026-01-01T09:00:00Z';
    await commit(b, 'Brain: add source late.md', {
      GIT_AUTHOR_DATE: old,
      GIT_COMMITTER_DATE: old,
    });
    await pushB();
    await s.pull('a');
    expect(fake.queued).toEqual([
      ['capture', 'sources/late.md', { background: true }],
    ]);
  });

  it('a pull clears its unreachable status when nothing is new', async () => {
    const s = sync();
    await s.pull('a');
    await s.push('a');
    await brains.patch('a', {
      sharing: { ...sharing()!, status: 'unreachable' },
    });
    await s.pull('a');
    expect(sharing()?.status).toBe('ok');
  });

  it('pushes a commit to the server within the debounce', async () => {
    const s = sync();
    offs.push(onBrainGitIdle((dir) => s.afterGit(dir)));
    await withBrainGit(a, async () => {
      await write(a, 'sources/n.md', 'a note\n');
      await commit(a, 'Brain: add source n.md');
    });
    const local = await head(a);
    await vi.waitFor(async () => expect(await serverHead()).toBe(local), {
      timeout: 3000,
    });
    await vi.waitFor(() => expect(sharing()?.lastPushAt).not.toBeNull());
    expect(sharing()?.status).toBe('ok');
    expect(changed).toContain('a');
  });

  it('a shared brain push never names a dream branch', async () => {
    // A dream's brain worktree: a local branch with a commit of its own, checked out next to the brain.
    const wt = path.join(root, 'dream-brain');
    await git.run(a, ['worktree', 'add', '-q', '-b', 'dream/2026-12-02-1', wt]);
    await write(wt, 'wiki/d.md', PAGE('dream'));
    await commit(wt, 'Brain: dream: a page');
    await write(a, 'sources/a.md', 'from A\n');
    await commit(a, 'Brain: add source a.md');
    const push = vi.spyOn(git, 'push');
    try {
      await sync().push('a');
      expect(push).toHaveBeenCalled();
      for (const args of push.mock.calls)
        expect(JSON.stringify(args)).not.toContain('dream/');
      expect(push.mock.calls[0].slice(1, 3)).toEqual([
        'origin',
        `${await head(a)}:refs/heads/main`,
      ]);
    } finally {
      push.mockRestore();
    }
    expect(await serverHead()).toBe(await head(a));
    const refs = await git.run(root, [
      '--git-dir',
      server,
      'for-each-ref',
      '--format=%(refname)',
    ]);
    expect(refs).not.toContain('dream/');
  });

  it('merges and pushes again when the server rejects the push', async () => {
    await write(b, 'sources/b.md', 'from B\n');
    await commit(b, 'Brain: add source b.md');
    await pushB();
    await write(a, 'sources/a.md', 'from A\n');
    await commit(a, 'Brain: add source a.md');
    await sync().push('a');
    expect(await serverHead()).toBe(await head(a));
    expect(await exists(a, 'sources/b.md')).toBe(true);
    const parents = (await git.run(a, ['log', '-1', '--format=%P']))
      .trim()
      .split(' ');
    expect(parents).toHaveLength(2);
    expect(sharing()?.status).toBe('ok');
    expect(sharing()?.lastPullAt).not.toBeNull();
  });

  it('queues a clashing capture again at the front, with one replay', async () => {
    fake.ran('capture', 'sources/a.md', 0);
    await write(a, 'wiki/x.md', PAGE('TWO by A'));
    await commit(a, 'Brain: capture sources/a.md');
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    await sync().push('a');
    expect(fake.queued).toEqual([
      ['capture', 'sources/a.md', { front: true, replays: 1 }],
    ]);
    expect(await serverHead()).toBe(await head(a));
  });

  it('a job queued again after a clash keeps who queued it and why', async () => {
    fake.ran('capture', 'sources/a.md', 0).byHand = true;
    fake.ran('sync', null, 0).cause = 'refresh';
    await write(a, 'wiki/x.md', PAGE('TWO by A'));
    await commit(a, 'Brain: capture sources/a.md');
    await write(a, 'wiki/y.md', PAGE('Y by A'));
    await commit(a, 'Brain: sync');
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await write(b, 'wiki/y.md', PAGE('Y by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    await sync().push('a');
    expect(fake.queued).toEqual(
      expect.arrayContaining([
        ['capture', 'sources/a.md', { front: true, replays: 1, byHand: true }],
        ['sync', null, { front: true, replays: 1, cause: 'refresh' }],
      ]),
    );
    expect(fake.queued).toHaveLength(2);
  });

  it('queues a clashing write again by its target', async () => {
    await write(a, 'reads/r.md', 'A\n');
    await commit(a, 'Brain: write reads/r.md');
    await write(b, 'reads/r.md', 'B\n');
    await commit(b, 'Brain: write reads/r.md');
    await pushB();
    await sync().push('a');
    expect(fake.queued).toEqual([
      ['write', null, { front: true, target: 'reads/r.md', replays: 1 }],
    ]);
  });

  it('fails the job on its second clash instead of running it again', async () => {
    const job = fake.ran('capture', 'sources/a.md', 1);
    await write(a, 'wiki/x.md', PAGE('TWO by A'));
    await commit(a, 'Brain: capture sources/a.md');
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    await sync().push('a');
    expect(fake.queued).toEqual([]);
    expect(fake.failed).toEqual([[job.id, RAN_AGAIN]]);
    expect(RAN_AGAIN).toBe(
      'Ran again: a colleague changed the brain at the same time',
    );
  });

  it('holds a push with a secret; a scrub folds the unsent commits so the secret never reaches the server', async () => {
    const before = await serverHead();
    await write(a, 'sources/s.md', `token ${TOKEN}\n`);
    await commit(a, 'Brain: add source s.md');
    const secret = await head(a);
    await writeState(a, (st) => ({ ...st, lastSyncCommit: secret }));
    await write(
      a,
      'brain/reads.json',
      JSON.stringify({
        reads: { 'reads/r.md': { at: 'x', commit: secret, pages: {} } },
      }),
    );
    await commit(a, 'Brain: sync');
    await sync().push('a');
    expect(await serverHead()).toBe(before);
    expect(sharing()).toMatchObject({
      status: 'held',
      heldFile: 'sources/s.md',
    });
    await scrubBrain(git, a, [TOKEN]);
    // The scrub's commit takes the line out, but the first commit still adds it: still held.
    await sync().push('a');
    expect(await serverHead()).toBe(before);
    expect(sharing()?.status).toBe('held');
    expect(await sync().squashUnsent('a')).toBe(true);
    const subjects = (
      await git.run(a, ['log', '--format=%s', `${before}..HEAD`])
    )
      .trim()
      .split('\n');
    expect(subjects).toEqual([SQUASH_MESSAGE]);
    expect((await git.run(a, ['rev-parse', 'HEAD~1'])).trim()).toBe(before);
    // The records point before the fold, so /sync and the long reads read the folded changes again.
    expect((await readState(a)).state?.lastSyncCommit).toBe(before);
    const reads = JSON.parse(
      await fs.readFile(path.join(a, 'brain', 'reads.json'), 'utf8'),
    ) as { reads: Record<string, { commit: string }> };
    expect(reads.reads['reads/r.md'].commit).toBe(before);
    expect(await git.run(a, ['status', '--porcelain'])).toBe('');
    await sync().push('a');
    expect(await serverHead()).toBe(await head(a));
    expect(sharing()).toMatchObject({ status: 'ok', heldFile: null });
    expect(await serverLog()).not.toContain(TOKEN);
  });

  it("folds on top of the server commit the brain holds, so a fetched colleague's change is not undone", async () => {
    await write(a, 'sources/s.md', `token ${TOKEN}\n`);
    await commit(a, 'Brain: add source s.md');
    await sync().push('a');
    expect(sharing()?.status).toBe('held');
    await write(b, 'sources/b.md', 'from B\n');
    await commit(b, 'Brain: add source b.md');
    await pushB();
    // Fetched, not merged: as when a scrub lands between a pull's fetch and its merge.
    await git.run(a, ['fetch', '-q', 'origin']);
    await scrubBrain(git, a, [TOKEN]);
    expect(await sync().squashUnsent('a')).toBe(true);
    await sync().push('a');
    expect(await serverHead()).toBe(await head(a));
    const onServer = await git.run(root, [
      '--git-dir',
      server,
      'show',
      'main:sources/b.md',
    ]);
    expect(onServer).toBe('from B\n');
    expect(await serverLog()).not.toContain(TOKEN);
    expect(sharing()).toMatchObject({ status: 'ok', heldFile: null });
  });

  it('does not fold while the brain lock is held', async () => {
    await write(a, 'sources/s.md', `token ${TOKEN}\n`);
    await commit(a, 'Brain: add source s.md');
    const before = await head(a);
    expect(await acquireLock(a)).toBe(true);
    try {
      expect(await sync().squashUnsent('a')).toBe(false);
      expect(await head(a)).toBe(before);
    } finally {
      await releaseLock(a);
    }
  });

  // With core.quotepath off git quotes only a quote, a backslash or a control character: none can be in a Windows file name.
  it.skipIf(process.platform === 'win32')(
    'scans a file whose name git quotes',
    async () => {
      const before = await serverHead();
      await write(a, 'sources/a"b.md', `token ${TOKEN}\n`);
      await commit(a, 'Brain: add source a"b.md');
      await sync().push('a');
      expect(await serverHead()).toBe(before);
      expect(sharing()).toMatchObject({
        status: 'held',
        heldFile: 'sources/a"b.md',
      });
    },
  );

  it('scans each commit by itself', async () => {
    const before = await serverHead();
    await write(
      a,
      'sources/big.md',
      `${'filler line\n'.repeat(40)}token ${TOKEN}\n`,
    );
    await write(a, 'sources/small.md', 'a note\n');
    await commit(a, 'Brain: add source big.md');
    // A later commit taking the line out does not clear the earlier one.
    await write(a, 'sources/big.md', 'short now\n');
    await commit(a, 'Brain: scrub');
    await sync().push('a');
    expect(await serverHead()).toBe(before);
    expect(sharing()).toMatchObject({
      status: 'held',
      heldFile: 'sources/big.md',
    });
  });

  it('holds the push when the scan itself fails, never sending unscanned commits', async () => {
    const before = await serverHead();
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    // A git that cannot start: not a server error.
    await sync({
      scanUnsent: (dir, range, clean) =>
        unsentSecretFile(dir, range, clean, {
          git: path.join(dir, 'no-such-git'),
        }),
    }).push('a');
    expect(await serverHead()).toBe(before);
    expect(sharing()).toMatchObject({
      status: 'held',
      heldFile: null,
      heldReason: 'unchecked',
    });
    // Once the scan works again the push goes through.
    await sync().push('a');
    expect(await serverHead()).toBe(await head(a));
    expect(sharing()).toMatchObject({ status: 'ok', heldReason: null });
  });

  it('pushes the commit it scanned, not one made while it scanned', async () => {
    let raced = false;
    const racing: typeof unsentSecretFile = async (dir, range, clean) => {
      const out = await unsentSecretFile(dir, range, clean);
      if (!raced) {
        raced = true;
        await write(a, 'sources/late.md', `late ${TOKEN}\n`);
        await commit(a, 'Brain: add source late.md');
      }
      return out;
    };
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    const scanned = await head(a);
    await sync({ scanUnsent: racing }).push('a');
    expect(await serverHead()).toBe(scanned);
    expect(await head(a)).not.toBe(scanned);
    expect(await serverLog()).not.toContain(TOKEN);
  });

  it('skips a pull while a job of its runner runs, even past the stale lock hour', async () => {
    await write(b, 'sources/b.md', 'from B\n');
    await commit(b, 'Brain: add source b.md');
    await pushB();
    const before = await head(a);
    fake.state.busy = true;
    await sync().pull('a');
    expect(await head(a)).toBe(before);
    expect(await exists(a, 'brain/lock')).toBe(false);
    fake.state.busy = false;
    await sync().pull('a');
    expect(await exists(a, 'sources/b.md')).toBe(true);
  });

  it('commits outside edits before a pull of its own, then merges', async () => {
    await write(b, 'sources/b.md', 'from B\n');
    await commit(b, 'Brain: add source b.md');
    await pushB();
    await write(a, 'wiki/x.md', PAGE('TWO by hand'));
    await sync().pull('a');
    const subjects = (await git.run(a, ['log', '--format=%s', '-3']))
      .trim()
      .split('\n');
    expect(subjects).toContain(OUTSIDE_EDIT_MESSAGE);
    expect(await exists(a, 'sources/b.md')).toBe(true);
    expect(await git.run(a, ['status', '--porcelain'])).toBe('');
    expect(sharing()?.lastPullAt).not.toBeNull();
  });

  it('queues a capture of the source note kept for a clashing outside edit, on this machine', async () => {
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    await write(a, 'wiki/x.md', PAGE('TWO by hand'));
    await sync().pull('a');
    const notes = (await fs.readdir(path.join(a, 'sources', 'notes'))).map(
      (n) => `sources/notes/${n}`,
    );
    expect(notes).toHaveLength(1);
    expect(fake.queued).toContainEqual(['capture', notes[0], {}]);
  });

  it('skips a pull while a job holds the lock, and pulls when the job says it holds it', async () => {
    await write(b, 'sources/b.md', 'from B\n');
    await commit(b, 'Brain: add source b.md');
    await pushB();
    const before = await head(a);
    expect(await acquireLock(a)).toBe(true);
    try {
      await sync().pull('a');
      expect(await head(a)).toBe(before);
      expect(await exists(a, 'sources/b.md')).toBe(false);
      expect(await git.run(a, ['status', '--porcelain'])).toBe('');
      expect(sharing()?.lastPullAt).toBeNull();
      await sync().pull('a', { lockHeld: true });
      expect(await exists(a, 'sources/b.md')).toBe(true);
    } finally {
      await releaseLock(a);
    }
  });

  it('keeps commits while the server is away, then merges once and queues only the clashing job', async () => {
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    const away = `${server}-away`;
    await fs.rename(server, away);
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await write(a, 'wiki/x.md', PAGE('TWO by A'));
    await commit(a, 'Brain: capture sources/n.md');
    await write(a, 'sources/m.md', 'another\n');
    await commit(a, 'Brain: add source m.md');
    await write(a, 'reads/r.md', 'a read\n');
    await commit(a, 'Brain: write reads/r.md');
    const local = await head(a);
    const s = sync();
    await s.push('a');
    expect(sharing()?.status).toBe('unreachable');
    expect(await head(a)).toBe(local);
    await fs.rename(away, server);
    await s.push('a');
    const merges = (
      await git.run(a, ['rev-list', '--merges', `${local}..HEAD`])
    ).trim();
    expect(merges.split('\n')).toHaveLength(1);
    expect(fake.queued).toEqual([
      ['capture', 'sources/n.md', { front: true, replays: 1 }],
    ]);
    expect(await serverHead()).toBe(await head(a));
    expect(sharing()?.status).toBe('ok');
  });

  it('says unauthorized when the server refuses the sign-in', async () => {
    class NoSignIn extends GitClient {
      override async push(): Promise<void> {
        throw new GitAuthError('denied', 'Authentication failed', {
          host: 'dev.azure.com',
          connectionId: null,
          path: a,
        });
      }
    }
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await sync({ git: new NoSignIn() }).push('a');
    expect(sharing()?.status).toBe('unauthorized');
  });

  describe("a brain signed in through Shellie's GitHub sign-in", () => {
    class NoSignIn extends GitClient {
      refuse = true;
      override async push(...args: Parameters<GitClient['push']>) {
        if (this.refuse)
          throw new GitAuthError('denied', 'Authentication failed', {
            host: 'github.com',
            connectionId: null,
            path: a,
          });
        return super.push(...args);
      }
    }
    const asShellie = async () => {
      const cur = brains.get('a')!;
      await brains.patch('a', {
        sharing: {
          ...cur.sharing!,
          signIn: { kind: 'shellie', user: 'anna-x' },
        },
      });
      await write(a, 'sources/n.md', 'a note\n');
      await commit(a, 'Brain: add source n.md');
    };

    it('an ended sign-in is flagged', async () => {
      await asShellie();
      const asked: string[] = [];
      await sync({
        git: new NoSignIn(),
        signInEnded: async (b) => {
          asked.push(b.id);
          return true;
        },
      }).push('a');
      expect(asked).toEqual(['a']);
      expect(sharing()).toMatchObject({
        status: 'unauthorized',
        signInEnded: true,
      });
    });

    it('a sign-in GitHub still takes is not flagged as ended', async () => {
      await asShellie();
      await sync({
        git: new NoSignIn(),
        signInEnded: async () => false,
      }).push('a');
      expect(sharing()).toMatchObject({
        status: 'unauthorized',
        signInEnded: false,
      });
    });

    it('a good sync clears the flag', async () => {
      await asShellie();
      const git = new NoSignIn();
      const s = sync({ git, signInEnded: async () => true });
      await s.push('a');
      expect(sharing()?.signInEnded).toBe(true);
      git.refuse = false;
      await s.push('a');
      expect(sharing()).toMatchObject({ status: 'ok', signInEnded: false });
    });

    it('says the sign-in ended when git only says it cannot find the repo, and keeps saying so', async () => {
      // The sign-in is gone, so git answers as it is on the machine: another account, "repository not found".
      await asShellie();
      const away = `${server}-away`;
      await fs.rename(server, away);
      try {
        let asked = 0;
        const s = sync({
          signInEnded: async () => {
            asked += 1;
            return true;
          },
        });
        await s.pull('a');
        expect(asked).toBe(1);
        expect(sharing()).toMatchObject({
          status: 'unauthorized',
          signInEnded: true,
        });
        await s.pull('a');
        expect(sharing()).toMatchObject({
          status: 'unauthorized',
          signInEnded: true,
        });
        // An ended sign-in is not asked about again.
        expect(asked).toBe(1);
      } finally {
        await fs.rename(away, server);
      }
    });

    it('an unreachable server does not end a sign-in that is still good', async () => {
      await asShellie();
      const git = new NoSignIn();
      const s = sync({ git, signInEnded: async () => true });
      await s.push('a');
      const away = `${server}-away`;
      await fs.rename(server, away);
      try {
        // Offline: nothing is known, the note stays.
        await sync({ signInEnded: async () => null }).pull('a');
        expect(sharing()?.signInEnded).toBe(true);
      } finally {
        await fs.rename(away, server);
      }
    });

    it('is asked once while the server stays away, and leaves a sign-in that cannot tell alone', async () => {
      await write(a, 'sources/n.md', 'a note\n');
      await commit(a, 'Brain: add source n.md');
      let asked = 0;
      const s = sync({
        git: new NoSignIn(),
        signInEnded: async () => {
          asked += 1;
          return null;
        },
      });
      await s.push('a');
      await s.push('a');
      expect(asked).toBe(1);
      expect(sharing()?.status).toBe('unauthorized');
      expect(sharing()?.signInEnded).toBeUndefined();
    });
  });

  it("the keeper captures a colleague's source uncaptured for over an hour, not a newer one, the mirror or the Azure files", async () => {
    const now = new Date('2026-11-13T12:00:00Z');
    const ago = (min: number) =>
      new Date(now.getTime() - min * 60_000).toISOString();
    await write(b, 'sources/old.md', 'old\n');
    await commit(b, 'Brain: add source old.md', {
      GIT_COMMITTER_DATE: ago(61),
    });
    await write(b, 'sources/new.md', 'new\n');
    await commit(b, 'Brain: add source new.md', {
      GIT_COMMITTER_DATE: ago(59),
    });
    await write(b, 'sources/wiki/page.md', 'mirror\n');
    await commit(b, 'Brain: refresh wiki mirror (+1 ~0 -0)', {
      GIT_COMMITTER_DATE: ago(120),
    });
    await write(b, 'sources/azure/prod/overview.md', '# Azure: prod\n');
    await commit(b, 'Brain: Azure read', { GIT_COMMITTER_DATE: ago(120) });
    await pushB();
    await sync({ installId: 'someone-else', now: () => now }).pull('a');
    expect(fake.queued).toEqual([]);
    const keeper = sync({ installId: 'keeper-1', now: () => now });
    await keeper.pull('a');
    expect(fake.queued).toEqual([
      ['capture', 'sources/old.md', { background: true }],
    ]);
    await keeper.pull('a');
    expect(fake.queued).toHaveLength(1);
  });
});

describe('BrainSync telemetry', () => {
  let sent: [string, unknown][];
  const tracked = (
    over: Partial<ConstructorParameters<typeof BrainSync>[0]> = {},
  ) => sync({ event: (n, p) => sent.push([n, p]), ...over });
  beforeEach(() => {
    sent = [];
  });

  it('sends one brain.sync for a push, with only the home, host, outcome and replays', async () => {
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await tracked().push('a');
    expect(sent).toEqual([
      [
        'brain.sync',
        { home: 'company', host: 'other', outcome: 'pushed', replays: 0 },
      ],
    ]);
  });

  it("says what kind of host the brain's repo is on, and never its address", async () => {
    await brains.patch('a', {
      sharing: {
        ...brains.get('a')!.sharing!,
        remoteUrl: 'https://github.com/acme/harbor-brain.git',
      },
    });
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await tracked().push('a');
    expect(sent).toEqual([
      [
        'brain.sync',
        { home: 'company', host: 'github', outcome: 'pushed', replays: 0 },
      ],
    ]);
  });

  it('sends nothing for a pull or push with nothing to do', async () => {
    const s = tracked();
    // The first pull commits the clone's outside edits; that commit goes out once.
    await s.pull('a');
    await s.push('a');
    sent = [];
    await s.pull('a');
    await s.push('a');
    expect(sent).toEqual([]);
  });

  it('sends merged for a pull that brought changes, with the jobs queued again', async () => {
    fake.ran('capture', 'sources/a.md', 0);
    await write(a, 'wiki/x.md', PAGE('TWO by A'));
    await commit(a, 'Brain: capture sources/a.md');
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    await tracked().pull('a');
    expect(sent).toEqual([
      [
        'brain.sync',
        { home: 'company', host: 'other', outcome: 'merged', replays: 1 },
      ],
    ]);
  });

  it('sends one event for a push that merged first, counting its replays', async () => {
    fake.ran('capture', 'sources/a.md', 0);
    await write(a, 'wiki/x.md', PAGE('TWO by A'));
    await commit(a, 'Brain: capture sources/a.md');
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    await tracked().push('a');
    expect(sent).toEqual([
      [
        'brain.sync',
        { home: 'company', host: 'other', outcome: 'pushed', replays: 1 },
      ],
    ]);
  });

  it('sends held for a push with a secret', async () => {
    await write(a, 'sources/s.md', `token ${TOKEN}\n`);
    await commit(a, 'Brain: add source s.md');
    await tracked().push('a');
    expect(sent).toEqual([
      [
        'brain.sync',
        { home: 'company', host: 'other', outcome: 'held', replays: 0 },
      ],
    ]);
  });

  it('sends unreachable and unauthorized for a server that fails', async () => {
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    const away = `${server}-away`;
    await fs.rename(server, away);
    await tracked().pull('a');
    await fs.rename(away, server);
    class NoSignIn extends GitClient {
      override async push(): Promise<void> {
        throw new GitAuthError('denied', 'Authentication failed', {
          host: 'dev.azure.com',
          connectionId: null,
          path: a,
        });
      }
    }
    await tracked({ git: new NoSignIn() }).push('a');
    expect(sent).toEqual([
      [
        'brain.sync',
        { home: 'company', host: 'other', outcome: 'unreachable', replays: 0 },
      ],
      [
        'brain.sync',
        { home: 'company', host: 'other', outcome: 'unauthorized', replays: 0 },
      ],
    ]);
  });
});

describe('BrainSync run log', () => {
  let recorded: RunInput[];
  const logged = (
    over: Partial<ConstructorParameters<typeof BrainSync>[0]> = {},
  ) => sync({ runs: { record: (r) => recorded.push(r) }, ...over });
  beforeEach(() => {
    recorded = [];
  });

  it('logs a push that sent commits as a team run, with how many it sent', async () => {
    const s = logged();
    // The first pull commits the clone's outside edits; that commit goes out with the next push.
    await s.pull('a');
    await s.push('a');
    recorded = [];
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await write(a, 'sources/m.md', 'another\n');
    await commit(a, 'Brain: add source m.md');
    await s.push('a');
    expect(recorded).toEqual([
      {
        brainId: 'a',
        channel: 'team',
        outcome: 'changed',
        startedAt: expect.any(String),
        byHand: false,
        counts: { sent: 2 },
      },
    ]);
  });

  it('logs a pull that brought commits in', async () => {
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    await logged().pull('a');
    expect(recorded).toEqual([
      expect.objectContaining({
        channel: 'team',
        outcome: 'changed',
        byHand: false,
        counts: { received: 1 },
      }),
    ]);
  });

  it('a pull and a push started by hand (Sync now) are logged by hand', async () => {
    const s = logged();
    await write(b, 'wiki/x.md', PAGE('TWO by B'));
    await commit(b, 'Brain: capture sources/b.md');
    await pushB();
    await s.pull('a', { byHand: true });
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await s.push('a', { byHand: true });
    expect(recorded.map((r) => [r.counts, r.byHand])).toEqual([
      [{ received: 1 }, true],
      [expect.objectContaining({ sent: expect.any(Number) }), true],
    ]);
  });

  it('a pull or push with nothing new records nothing', async () => {
    const s = logged();
    await s.pull('a');
    await s.push('a');
    recorded = [];
    await s.pull('a');
    await s.push('a');
    expect(recorded).toEqual([]);
  });

  it('logs a pull and a push that failed', async () => {
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    const away = `${server}-away`;
    await fs.rename(server, away);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await logged().pull('a');
    await logged().push('a');
    error.mockRestore();
    await fs.rename(away, server);
    expect(recorded).toEqual([
      expect.objectContaining({
        channel: 'team',
        outcome: 'failed',
        counts: {},
      }),
      expect.objectContaining({
        channel: 'team',
        outcome: 'failed',
        counts: {},
      }),
    ]);
  });

  it('logs a failing sync at most once per brain, day and direction, with a stable id', async () => {
    let clock = new Date(2026, 11, 13, 9, 0);
    const s = logged({ now: () => clock });
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    const away = `${server}-away`;
    await fs.rename(server, away);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await s.pull('a');
    await s.push('a');
    clock = new Date(2026, 11, 13, 9, 15);
    await s.pull('a');
    await s.push('a');
    // A good pull in between does not start the day again.
    await fs.rename(away, server);
    await s.pull('a');
    await fs.rename(server, away);
    await s.pull('a');
    clock = new Date(2026, 11, 14, 9, 0);
    await s.pull('a');
    error.mockRestore();
    await fs.rename(away, server);
    const failed = recorded.filter((r) => r.outcome === 'failed');
    expect(failed.map((r) => r.id)).toEqual([
      'team-pull-failed-a-2026-12-13',
      'team-push-failed-a-2026-12-13',
      'team-pull-failed-a-2026-12-14',
    ]);
  });

  it('a record that throws does not fail the sync', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await logged({
      runs: {
        record: () => {
          throw new Error('disk full');
        },
      },
    }).push('a');
    expect(sharing()?.lastPushAt).not.toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  describe('a brain whose home is a Teams folder', () => {
    it('never touches git for it', async () => {
      const f = path.join(root, 'f');
      await fs.mkdir(f);
      await brains.add(
        BrainSchema.parse({
          id: 'f',
          name: 'Folder',
          connectionId: 'c',
          project: 'p',
          path: f,
          createdAt: '2026-12-18T09:00:00.000Z',
          sharing: {
            home: 'folder',
            remoteUrl: '',
            repositoryId: '',
            homeOrganizationUrl: 'https://dev.azure.com/o',
            homeProject: 'p',
            joinedAt: '2026-12-18T09:00:00.000Z',
            lastPullAt: null,
            lastPushAt: null,
            status: 'ok',
            heldFile: null,
          },
        }),
      );
      const calls: string[] = [];
      const spy = new Proxy(git, {
        get: (target, key, recv) => {
          const v = Reflect.get(target, key, recv) as unknown;
          return typeof v === 'function'
            ? (...args: unknown[]) => {
                const dir = args[0];
                if (typeof dir === 'string' && dir.startsWith(f))
                  calls.push(String(key));
                return (v as (...a: unknown[]) => unknown).apply(target, args);
              }
            : v;
        },
      });
      const s = sync({ git: spy });
      await s.pull('f');
      await s.push('f');
      expect(await s.squashUnsent('f')).toBe(false);
      s.afterGit(f);
      const stop = s.start();
      await new Promise((r) => setTimeout(r, 100));
      stop();
      expect(calls).toEqual([]);
      expect(brains.get('f')?.sharing?.status).toBe('ok');
      expect(brains.get('f')?.sharing?.lastPullAt).toBeNull();
    });
  });
});
