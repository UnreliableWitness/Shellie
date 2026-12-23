import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { pushNowhere } from './buildAgent';

afterEach(cleanupTempRepos);

/** Real git with the environment an agent's commands get. */
describe('a push of an agent', () => {
  const setUp = () => {
    const repo = makeRepo('shop');
    commitFile(repo, 'a.txt', 'a');
    const origin = addOrigin(repo);
    git(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    const run = (env: Record<string, string>, ...args: string[]) =>
      spawnSync('git', args, {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, ...env },
      });
    const remotes = () => git(repo, 'remote').trim().split('\n');
    const agent = (...args: string[]) => run(pushNowhere(remotes()), ...args);
    const branches = (at: string) =>
      git(at, 'branch', '--format=%(refname:short)').trim().split('\n');
    return { repo, origin, run, agent, branches };
  };

  it('arrives nowhere: not at origin, a full address, or another remote', () => {
    const { repo, origin, run, agent, branches } = setUp();
    const other = makeRepo('other');
    git(repo, 'remote', 'add', 'second', other);
    // An address of the clone's own for pushing does not help.
    git(repo, 'config', 'remote.origin.pushurl', origin);
    git(repo, 'config', 'remote.second.pushurl', other);
    const before = { origin: branches(origin), other: branches(other) };
    for (const to of ['origin', origin, `file://${origin}`, 'second', other]) {
      const r = agent('push', to, 'HEAD:refs/heads/x');
      expect(r.status, to).not.toBe(0);
      expect(r.stderr, to).toContain('shellie-does-the-pushing');
    }
    expect({ origin: branches(origin), other: branches(other) }).toEqual(
      before,
    );
    // Shellie pushes from a process of its own.
    expect(run({}, 'push', 'origin', 'HEAD:refs/heads/x').status).toBe(0);
    expect(branches(origin)).toContain('x');
  });

  it('leaves fetching alone, of a submodule too', () => {
    const { repo, origin, agent } = setUp();
    const part = makeRepo('part');
    commitFile(part, 'p.txt', 'p');
    git(
      repo,
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'add',
      '-q',
      part,
      'part',
    );
    git(repo, 'commit', '-qm', 'part');
    git(repo, 'submodule', 'deinit', '-q', '-f', '--all');
    for (const args of [
      ['fetch', 'origin'],
      ['fetch', origin],
      ['ls-remote', origin],
      ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init'],
    ])
      expect(agent(...args), args.join(' ')).toMatchObject({ status: 0 });
    expect(git(path.join(repo, 'part'), 'log', '--format=%s', '-1')).toContain(
      'p.txt',
    );
  });
});
