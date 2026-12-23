import { describe, expect, it } from 'vitest';
import type { GitRun } from '../services/gitRun';
import { createGitHost } from './host';
import type { FromGitHost } from './protocol';

const job = { command: 'git', args: ['status'], cwd: '/r', env: {} };
const settle = () => new Promise((r) => setImmediate(r));

describe('createGitHost', () => {
  it('says it is ready before anything else', () => {
    const posted: FromGitHost[] = [];
    createGitHost((m) => posted.push(m));
    expect(posted).toEqual([{ t: 'ready' }]);
  });

  it('reports a start that blocked for a second or more, and no other', async () => {
    const posted: FromGitHost[] = [];
    let clock = 0;
    let blocks = 4900;
    const run: GitRun = () => {
      clock += blocks;
      return Promise.resolve('out');
    };
    const handle = createGitHost(
      (m) => posted.push(m),
      run,
      () => clock,
    );
    handle({ t: 'run', n: 1, job });
    blocks = 100;
    handle({ t: 'run', n: 2, job });
    await settle();
    expect(posted.filter((m) => m.t === 'slowStart')).toEqual([
      { t: 'slowStart', n: 1, ms: 4900 },
    ]);
    expect(posted.filter((m) => m.t === 'done')).toHaveLength(2);
  });

  it('posts how long each start took, before the command is done', async () => {
    const posted: FromGitHost[] = [];
    let clock = 0;
    const run: GitRun = () => {
      clock += 70;
      return Promise.resolve('out');
    };
    const handle = createGitHost(
      (m) => posted.push(m),
      run,
      () => clock,
    );
    handle({ t: 'run', n: 1, job });
    await settle();
    expect(posted.filter((m) => m.t !== 'ready')).toEqual([
      { t: 'started', n: 1, ms: 70 },
      { t: 'done', n: 1, stdout: 'out' },
    ]);
  });

  it('ignores a cancel for a command that is done', () => {
    const handle = createGitHost(() => undefined);
    expect(() => handle({ t: 'cancel', n: 9 })).not.toThrow();
  });
});
