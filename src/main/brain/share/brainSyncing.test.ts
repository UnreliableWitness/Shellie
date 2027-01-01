import { noCodexDeps } from '../../test-helpers/codex';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrainSchema, type BrainJob } from '../../../shared/brain';
import { GitClient } from '../../services/GitClient';
import { BrainStore } from '../BrainStore';
import { withBrainGit } from '../gitMutex';
import { BrainJobRunner, type BrainJobDeps } from '../jobs';
import { BrainSync } from './BrainSync';
import { createBrainSyncing } from './brainSyncing';
import { FolderSync } from './folder/FolderSync';
import { MarkerReads } from './folder/markers';

let tmp: string;
let brains: BrainStore;
let runner: BrainJobRunner;
let syncing: ReturnType<typeof createBrainSyncing>;
let claude: (o: { signal?: AbortSignal }) => Promise<string>;

const answer = JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'ok',
  session_id: 's',
});
const brain = (id: string, home: 'folder' | 'repo' | null) =>
  BrainSchema.parse({
    id,
    name: id,
    connectionId: 'c',
    project: 'p',
    path: path.join(tmp, id),
    createdAt: '2026-12-18T09:00:00.000Z',
    sharing: home && {
      home,
      remoteUrl: '',
      repositoryId: '',
      homeOrganizationUrl: '',
      homeProject: '',
      joinedAt: '2026-12-18T09:00:00.000Z',
      lastPullAt: null,
      lastPushAt: null,
      status: 'ok',
      heldFile: null,
      ...(home === 'folder' && {
        folder: { path: path.join(tmp, 'shared'), id: 'x', installDir: 'a' },
      }),
    },
  });

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-syncing-')),
  );
  brains = new BrainStore(path.join(tmp, 'brains.json'));
  await brains.load();
  for (const [id, home] of [
    ['f', 'folder'],
    ['g', 'repo'],
  ] as const) {
    await brains.add(brain(id, home));
    await fs.mkdir(path.join(tmp, id, 'brain'), { recursive: true });
  }
  syncing = createBrainSyncing({
    brains,
    git: new GitClient(),
    runner: () => runner,
    changed: () => undefined,
    commitOutsideEdits: async () => undefined,
    oneDrive: async () => ({ installed: true, running: true, accounts: [] }),
    workDir: (id) => path.join(tmp, 'brain-work', id),
    personName: () => 'Anna',
    markers: new MarkerReads(),
  });
  claude = async () => answer;
  runner = new BrainJobRunner({
    platform: {
      claudeCommand: () => ({ command: 'claude', args: [], env: {} }),
      codexCommand: noCodexDeps.codexCommand,
      opencodeCommand: () => ({ command: 'opencode', args: [], env: {} }),
    },
    run: ((_cmd, o) => claude(o)) as BrainJobDeps['run'],
    env: () => ({}),
    usedToday: () => 0,
    cap: () => 500_000,
    brainDir: (id) => path.join(tmp, id),
    model: () => 'sonnet',
    agent: () => 'claude',
    opencodeModel: () => null,
    ...noCodexDeps,
    ready: () => true,
    onChange: () => undefined,
    commit: async () => undefined,
    beforeJob: (id) => syncing.beforeJob(id),
    afterJob: (j) => {
      syncing.jobEnded(j);
      throw new Error('another hook is in trouble');
    },
  });
});
afterEach(async () => {
  syncing.stop();
  runner.stop();
  vi.restoreAllMocks();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 });
});

it('a job syncs its brain the way it is shared, with the lock it holds', async () => {
  const folder = vi.spyOn(FolderSync.prototype, 'pull').mockResolvedValue();
  const git = vi.spyOn(BrainSync.prototype, 'pull').mockResolvedValue();
  runner.enqueue('f', 'lint');
  runner.enqueue('g', 'lint');
  await vi.waitFor(() =>
    expect(['f', 'g'].map((id) => runner.jobs(id)[0].status)).toEqual([
      'done',
      'done',
    ]),
  );
  expect(folder.mock.calls).toEqual([['f', { lockHeld: true }]]);
  expect(git.mock.calls).toEqual([['g', { lockHeld: true }]]);
});

it('each job that ends, done, failed or stopped, is told at once with the job itself, whatever the other hooks do', async () => {
  vi.spyOn(FolderSync.prototype, 'pull').mockResolvedValue();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const told: [BrainJob, string][] = [];
  vi.spyOn(FolderSync.prototype, 'jobEnded').mockImplementation(async (j) => {
    told.push([j, j.status]);
  });
  const done = runner.enqueue('f', 'lint');
  await vi.waitFor(() => expect(told).toHaveLength(1));
  claude = () => Promise.reject(new Error('claude is in trouble'));
  const failed = runner.enqueue('f', 'digest');
  await vi.waitFor(() => expect(told).toHaveLength(2));
  claude = (o) =>
    new Promise((_, reject) =>
      o.signal?.addEventListener('abort', () => reject(new Error('stopped'))),
    );
  const stopped = runner.enqueue('f', 'lint');
  await vi.waitFor(() => expect(stopped.status).toBe('running'));
  runner.stopJob('f', stopped.id);
  await vi.waitFor(() => expect(told).toHaveLength(3));
  expect(told.map((t) => t[1])).toEqual(['done', 'failed', 'stopped']);
  expect([done, failed, stopped].map((j) => j.id)).toEqual(
    told.map((t) => t[0].id),
  );
});

it('hears of a git write once per way, and of none after the stop, which stops both and waits for neither', async () => {
  const after = [FolderSync, BrainSync].map((c) =>
    vi.spyOn(c.prototype, 'afterGit').mockReturnValue(undefined),
  );
  const stopped: string[] = [];
  const hangs = () => new Promise<never>(() => undefined);
  vi.spyOn(FolderSync.prototype, 'pull').mockImplementation(hangs);
  vi.spyOn(FolderSync.prototype, 'start').mockReturnValue(() => {
    stopped.push('folder');
  });
  vi.spyOn(BrainSync.prototype, 'start').mockReturnValue(() => {
    stopped.push('git');
  });
  syncing.start();
  void syncing.sync.pull('f');
  await withBrainGit(path.join(tmp, 'f'), async () => undefined);
  await vi.waitFor(() => expect(after[0]).toHaveBeenCalledTimes(1));
  expect(after[1]).toHaveBeenCalledTimes(1);
  expect(syncing.stop()).toBeUndefined();
  expect(stopped.sort()).toEqual(['folder', 'git']);
  await withBrainGit(path.join(tmp, 'f'), async () => undefined);
  await new Promise((r) => setImmediate(r));
  expect(after[0]).toHaveBeenCalledTimes(1);
});
