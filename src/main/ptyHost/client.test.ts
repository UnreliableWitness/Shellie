import { describe, expect, it } from 'vitest';
import { ExitError } from '../services/prSummary';
import { PtyHostClient } from './client';
import type { FromHost, ToHost } from './protocol';

/** A host that records what main posts; `answer` and `crash` act as the utility process would. */
function fakeHosts() {
  const hosts: {
    posted: ToHost[];
    answer(m: FromHost): void;
    crash(): void;
  }[] = [];
  const client = new PtyHostClient((on) => {
    const posted: ToHost[] = [];
    hosts.push({ posted, answer: on.message, crash: on.exit });
    return { post: (m) => posted.push(m) };
  });
  return { client, hosts };
}

describe('PtyHostClient.run', () => {
  it('sends the whole environment and resolves to stdout', async () => {
    const { client, hosts } = fakeHosts();
    const out = client.run(
      { command: 'claude', args: ['-p'], env: { C: 'cmd' } },
      { cwd: '/b', input: 'go', timeoutMs: 1000, env: { O: 'opt', C: 'o' } },
    );
    const [run] = hosts[0].posted;
    expect(run).toMatchObject({
      t: 'run',
      command: 'claude',
      args: ['-p'],
      cwd: '/b',
      input: 'go',
      timeoutMs: 1000,
    });
    if (run.t !== 'run') throw new Error('not a run');
    expect(run.env).toMatchObject({ O: 'opt', C: 'cmd' });
    // main's own environment underneath (its PATH, as main fixed it up).
    for (const [k, v] of Object.entries(process.env))
      if (v !== undefined && k !== 'O' && k !== 'C') expect(run.env[k]).toBe(v);
    hosts[0].answer({ t: 'ran', n: run.n, stdout: 'done' });
    expect(await out).toBe('done');
  });

  it('asks the host for lines only when given onLine, and hands them over until the run ends', async () => {
    const { client, hosts } = fakeHosts();
    const lines: string[] = [];
    const out = client.run(
      { command: 'opencode', args: ['run'] },
      {
        cwd: '/b',
        input: 'go',
        timeoutMs: 1000,
        onLine: (l) => lines.push(l),
      },
    );
    const [run] = hosts[0].posted;
    expect(run).toMatchObject({ t: 'run', lines: true });
    hosts[0].answer({ t: 'runLines', n: run.n, lines: ['a', 'b'] });
    expect(lines).toEqual(['a', 'b']);
    hosts[0].answer({ t: 'ran', n: run.n, stdout: 'done' });
    await out;
    hosts[0].answer({ t: 'runLines', n: run.n, lines: ['late'] });
    expect(lines).toEqual(['a', 'b']);

    void client.run(
      { command: 'claude', args: [] },
      { cwd: '/b', input: '', timeoutMs: 1000 },
    );
    expect(hosts[0].posted[1]).not.toHaveProperty('lines');
  });

  it('hands on how a run is to be read and ended', () => {
    const { client, hosts } = fakeHosts();
    const o = {
      lineMax: 9,
      bothOutputs: true,
      lineStates: true,
      ownGroup: true,
    };
    void client.run(
      { command: 'claude', args: [] },
      { cwd: '/b', input: '', timeoutMs: 1000, ...o },
    );
    expect(hosts[0].posted[0]).toMatchObject(o);
  });

  it('gives back an ExitError and the error code as runWithInput does', async () => {
    const { client, hosts } = fakeHosts();
    const cmd = { command: 'opencode', args: [] };
    const o = { cwd: '/', input: '', timeoutMs: 1000 };
    const failed = client.run(cmd, o);
    const missing = client.run(cmd, o);
    hosts[0].answer({
      t: 'runError',
      n: 1,
      message: 'boom',
      exit: { exitCode: 1, stdout: 'so far' },
    });
    hosts[0].answer({
      t: 'runError',
      n: 2,
      message: 'spawn opencode ENOENT',
      code: 'ENOENT',
    });
    const e = await failed.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ExitError);
    expect(e).toMatchObject({ message: 'boom', exitCode: 1, stdout: 'so far' });
    await expect(missing).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('fails a pending run when the host crashes, and starts a new host for the next run', async () => {
    const { client, hosts } = fakeHosts();
    const cmd = { command: 'claude', args: [] };
    const o = { cwd: '/', input: '', timeoutMs: 1000 };
    const out = client.run(cmd, o);
    hosts[0].crash();
    await expect(out).rejects.toThrow(/host stopped/);
    const next = client.run(cmd, o);
    expect(hosts).toHaveLength(2);
    const [run] = hosts[1].posted;
    // The old host's late answers are ignored.
    hosts[0].answer({ t: 'ran', n: run.n, stdout: 'stale' });
    hosts[1].answer({ t: 'ran', n: run.n, stdout: 'fresh' });
    expect(await next).toBe('fresh');
  });

  it('cancels the run in the host when its signal aborts, and rejects with what the host answers', async () => {
    const { client, hosts } = fakeHosts();
    const stop = new AbortController();
    const out = client.run(
      { command: 'opencode', args: [] },
      { cwd: '/', input: '', timeoutMs: 1000, signal: stop.signal },
    );
    const [run] = hosts[0].posted;
    expect(run).not.toHaveProperty('signal');
    stop.abort();
    expect(hosts[0].posted[1]).toEqual({ t: 'cancelRun', n: run.n });
    hosts[0].answer({ t: 'runError', n: run.n, message: 'stopped' });
    await expect(out).rejects.toThrow('stopped');
    // Once settled, a later abort sends nothing.
    stop.abort();
    expect(hosts[0].posted).toHaveLength(2);
  });

  it('never starts a run whose signal was aborted already, and sends no cancel for a finished run', async () => {
    const { client, hosts } = fakeHosts();
    const cmd = { command: 'opencode', args: [] };
    await expect(
      client.run(cmd, {
        cwd: '/',
        input: '',
        timeoutMs: 1000,
        signal: AbortSignal.abort(),
      }),
    ).rejects.toThrow('stopped');
    expect(hosts).toHaveLength(0);
    const stop = new AbortController();
    const done = client.run(cmd, {
      cwd: '/',
      input: '',
      timeoutMs: 1000,
      signal: stop.signal,
    });
    hosts[0].answer({ t: 'ran', n: 2, stdout: 'ok' });
    expect(await done).toBe('ok');
    stop.abort();
    expect(hosts[0].posted.map((m) => m.t)).toEqual(['run']);
  });

  it('never loads node-pty in main', async () => {
    const { readFile } = await import('node:fs/promises');
    for (const f of ['../services/TerminalManager.ts', './client.ts']) {
      const src = await readFile(new URL(f, import.meta.url), 'utf8');
      expect(src).not.toMatch(/from 'node-pty'/);
    }
  });
});
