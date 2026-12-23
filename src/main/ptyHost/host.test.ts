import { describe, expect, it, vi } from 'vitest';
import { ExitError } from '../services/prSummary';
import { createPtyHost } from './host';
import type { FromHost } from './protocol';

describe('createPtyHost', () => {
  it('runs a headless command and posts its stdout or its error', async () => {
    const out: FromHost[] = [];
    const runs: unknown[] = [];
    const results = [
      Promise.resolve('{"result":"ok"}'),
      Promise.reject(new ExitError('bad', 2, 'partial')),
      Promise.reject(
        Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }),
      ),
    ];
    const handle = createPtyHost(
      (m) => out.push(m),
      (cmd, o) => {
        runs.push({ cmd, o });
        return results[runs.length - 1];
      },
    );
    for (const n of [1, 2, 3])
      handle({
        t: 'run',
        n,
        command: 'claude',
        args: ['-p'],
        cwd: '/b',
        input: 'go',
        timeoutMs: 5000,
        env: { K: 'v' },
      });
    await new Promise((r) => setImmediate(r));
    expect(runs[0]).toEqual({
      cmd: { command: 'claude', args: ['-p'] },
      o: {
        cwd: '/b',
        input: 'go',
        timeoutMs: 5000,
        env: { K: 'v' },
        signal: expect.any(AbortSignal),
      },
    });
    expect(out).toEqual([
      { t: 'ran', n: 1, stdout: '{"result":"ok"}' },
      {
        t: 'runError',
        n: 2,
        message: 'bad',
        exit: { exitCode: 2, stdout: 'partial' },
      },
      { t: 'runError', n: 3, message: 'spawn claude ENOENT', code: 'ENOENT' },
    ]);
  });

  it('reads and ends a run as it was asked to', () => {
    const o = {
      lineMax: 9,
      bothOutputs: true,
      lineStates: true,
      ownGroup: true,
    };
    const run = vi.fn(async () => '');
    createPtyHost(
      () => undefined,
      run,
    )({
      t: 'run',
      n: 1,
      command: 'claude',
      args: [],
      cwd: '/b',
      input: '',
      timeoutMs: 1,
      env: {},
      ...o,
    });
    expect(run).toHaveBeenCalledWith(
      { command: 'claude', args: [] },
      expect.objectContaining(o),
    );
  });

  it('posts the lines of a run that asked for them, before its end', async () => {
    vi.useFakeTimers();
    try {
      const out: FromHost[] = [];
      let line: (l: string) => void = () => undefined;
      let end: (s: string) => void = () => undefined;
      const handle = createPtyHost(
        (m) => out.push(m),
        (_cmd, o) => {
          line = o.onLine ?? (() => undefined);
          return new Promise<string>((r) => (end = r));
        },
      );
      const run = {
        t: 'run' as const,
        n: 7,
        command: 'opencode',
        args: ['run'],
        cwd: '/b',
        input: 'go',
        timeoutMs: 5000,
        env: {},
      };
      handle({ ...run, lines: true });
      line('one');
      line('two');
      expect(out).toEqual([]);
      vi.advanceTimersByTime(250);
      expect(out).toEqual([{ t: 'runLines', n: 7, lines: ['one', 'two'] }]);
      line('three');
      end('all');
      await vi.advanceTimersByTimeAsync(0);
      expect(out.slice(1)).toEqual([
        { t: 'runLines', n: 7, lines: ['three'] },
        { t: 'ran', n: 7, stdout: 'all' },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a run that did not ask for lines no line callback', () => {
    let seen: unknown = 'unset';
    createPtyHost(
      () => undefined,
      (_cmd, o) => {
        seen = o.onLine;
        return new Promise<string>(() => undefined);
      },
    )({
      t: 'run',
      n: 1,
      command: 'claude',
      args: [],
      cwd: '/b',
      input: '',
      timeoutMs: 1,
      env: {},
    });
    expect(seen).toBeUndefined();
  });

  it('cancels a run: its process is killed and the run fails as stopped', async () => {
    const out: FromHost[] = [];
    const handle = createPtyHost((m) => out.push(m));
    const run = (n: number) =>
      handle({
        t: 'run',
        n,
        command: process.execPath,
        // Would wait 30 s.
        args: ['-e', 'setTimeout(() => {}, 30000)'],
        cwd: process.cwd(),
        input: '',
        timeoutMs: 60_000,
        env: { ...(process.env as Record<string, string>) },
      });
    run(1);
    run(2);
    // A cancel for a run that is not there (or done) is ignored.
    handle({ t: 'cancelRun', n: 9 });
    await new Promise((r) => setTimeout(r, 300));
    const started = Date.now();
    handle({ t: 'cancelRun', n: 1 });
    await expect
      .poll(() => out.find((m) => m.n === 1), { timeout: 5000 })
      .toEqual({ t: 'runError', n: 1, message: 'stopped' });
    expect(Date.now() - started).toBeLessThan(5000);
    // The other run is untouched.
    expect(out.find((m) => m.n === 2)).toBeUndefined();
    handle({ t: 'cancelRun', n: 2 });
    await expect
      .poll(() => out.find((m) => m.n === 2), { timeout: 5000 })
      .toMatchObject({ message: 'stopped' });
  });
  it('ends a timed-out run as timed out, also when a child of it keeps the pipes open', async () => {
    const out: FromHost[] = [];
    const handle = createPtyHost((m) => out.push(m));
    const started = Date.now();
    handle({
      t: 'run',
      n: 1,
      command: process.execPath,
      args: [
        '-e',
        `require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], { stdio: 'inherit' }); setTimeout(() => {}, 8000)`,
      ],
      cwd: process.cwd(),
      input: '',
      timeoutMs: 300,
      env: { ...(process.env as Record<string, string>) },
    });
    await expect
      .poll(() => out.find((m) => m.n === 1), { timeout: 6000 })
      .toEqual({ t: 'runError', n: 1, message: 'timed out after 0 s' });
    expect(Date.now() - started).toBeLessThan(5000);
  }, 10_000);
});
