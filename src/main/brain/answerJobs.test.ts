import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrainJob } from '../../shared/brain';
import { GitClient } from '../services/GitClient';
import { answerJobs } from './answerJobs';
import type { JobRights } from './jobs';
import { snapshot, type Snapshot } from './ontology/hooks';

const git = new GitClient();
const rights: JobRights = {
  claudeTools: '',
  claudeFlags: [],
  opencodePermission: {},
};
let dir: string;
const file = () => path.join(dir, 'wiki', 'a.md');

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-answer-jobs-'));
  await git.run(dir, ['init', '-q', '-b', 'main']);
  await git.run(dir, ['config', 'user.name', 'T']);
  await git.run(dir, ['config', 'user.email', 't@localhost']);
  await fs.mkdir(path.join(dir, 'wiki'));
  await fs.writeFile(file(), 'before\n');
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', 'x']);
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const job = (id: string, kind: BrainJob['kind'] = 'link') =>
  ({ id, brainId: 'b1', kind, result: 'the answer' }) as BrainJob;

const prepared = async (j: BrainJob) => {
  const jobs = answerJobs<{ brain: Snapshot; rights: JobRights }>({
    git,
    kind: 'link',
    stash: 'refused',
    notPrepared: 'Not prepared.',
  });
  jobs.set(j, { brain: await snapshot(git, dir, []), rights });
  return jobs;
};

describe('answerJobs', () => {
  it('gives the rights of its own kind, keeps what the commit says, and forgets the job', async () => {
    const j = job('j1');
    const jobs = await prepared(j);
    expect(jobs.rights(j)).toBe(rights);
    expect(jobs.rights(job('j1', 'relate'))).toBeUndefined();
    await jobs.commit(j, async () => ({ action: 'kept' }));
    expect(j.result).toBe('the answer');
    expect(jobs.rights(j)).toBeUndefined();
    expect(jobs.forget(j)).toEqual({ action: 'kept' });
    expect(jobs.forget(j)).toBeNull();
    await expect(jobs.commit(j, async () => ({}))).rejects.toThrow(
      'Not prepared.',
    );
  });

  it('keeps nothing of a refused answer', async () => {
    const j = job('j1');
    const jobs = await prepared(j);
    await expect(
      jobs.commit(j, async () => {
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(j.result).toBeNull();
    expect(jobs.forget(j)).toBeNull();
  });

  it('discard puts back what the run changed, once', async () => {
    const jobs = await prepared(job('j1'));
    await fs.writeFile(file(), 'by the run\n');
    await jobs.discard('another');
    expect(await fs.readFile(file(), 'utf8')).toBe('by the run\n');
    await jobs.discard('b1');
    expect(await fs.readFile(file(), 'utf8')).toBe('before\n');
    await fs.writeFile(file(), 'by a person\n');
    await jobs.discard('b1');
    expect(await fs.readFile(file(), 'utf8')).toBe('by a person\n');
  });
});
