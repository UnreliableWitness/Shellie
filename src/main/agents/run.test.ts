import { describe, expect, it, vi } from 'vitest';
import { killTree } from '../platform';
import { claudeResult, ExitError, programMissing, runWithInput } from './run';

// The real killTree, watched: a timeout must take the whole tree, as Stop does.
vi.mock('../platform', async (importOriginal) => {
  const real = await importOriginal<typeof import('../platform')>();
  return { ...real, killTree: vi.fn(real.killTree) };
});

describe('claudeResult', () => {
  it('returns the result of a successful run', () => {
    expect(
      claudeResult(
        JSON.stringify({
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: '## What changed\n- x',
        }),
      ),
    ).toBe('## What changed\n- x');
  });

  it('finds the result in an array of messages', () => {
    expect(
      claudeResult(
        JSON.stringify([
          { type: 'system' },
          { type: 'result', subtype: 'success', result: 'ok' },
        ]),
      ),
    ).toBe('ok');
  });

  it('skips lines a login shell printed before the JSON', () => {
    expect(
      claudeResult(
        `Welcome back\n${JSON.stringify({ type: 'result', subtype: 'success', result: 'ok' })}\n`,
      ),
    ).toBe('ok');
  });

  it('throws on an error result or output that is not JSON', () => {
    expect(() =>
      claudeResult(
        JSON.stringify({
          type: 'result',
          subtype: 'error_max_budget_usd',
          is_error: true,
          result: '',
        }),
      ),
    ).toThrow(/error_max_budget_usd/);
    expect(() => claudeResult('Invalid API key')).toThrow(/Invalid API key/);
  });
});

describe('runWithInput', () => {
  const node = process.execPath;
  it('sends the input on stdin and returns stdout', async () => {
    const out = await runWithInput(
      {
        command: node,
        args: [
          '-e',
          "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(s.toUpperCase()+process.env.EXTRA))",
        ],
        env: { EXTRA: '!' },
      },
      { cwd: process.cwd(), input: 'hello', timeoutMs: 10_000 },
    );
    expect(out).toBe('HELLO!');
  });

  it('hands each whole line to onLine, in order, with the tail at the end', async () => {
    const lines: string[] = [];
    // Chunks that end inside a line and inside a multi-byte character (é is two bytes).
    const script = `
      const w = (b) => new Promise((r) => process.stdout.write(b, r));
      const wait = () => new Promise((r) => setTimeout(r, 30));
      (async () => {
        await w(Buffer.from('fir')); await wait();
        await w(Buffer.from('st\\r\\ncaf')); await wait();
        await w(Buffer.from([0xc3])); await wait();
        await w(Buffer.from([0xa9, 0x0a])); await wait();
        await w(Buffer.from('tail'));
      })();`;
    const out = await runWithInput(
      { command: node, args: ['-e', script] },
      {
        cwd: process.cwd(),
        input: '',
        timeoutMs: 10_000,
        onLine: (l) => lines.push(l),
      },
    );
    expect(lines).toEqual(['first', 'café', 'tail']);
    expect(out).toBe('first\r\ncafé\ntail');
  });

  it('hands the lines of both outputs to onLine when asked', async () => {
    const lines: string[] = [];
    await runWithInput(
      {
        command: node,
        args: ['-e', "console.log('out');process.stderr.write('one\\ntwo')"],
      },
      {
        cwd: process.cwd(),
        input: '',
        timeoutMs: 10_000,
        onLine: (l) => lines.push(l),
        bothOutputs: true,
      },
    );
    expect(lines.sort()).toEqual(['one', 'out', 'two']);
  });

  it('hands on the states of a progress bar as they come, when asked, beside its line', async () => {
    const script = `
      const w = (b) => new Promise((r) => process.stdout.write(b, r));
      const wait = () => new Promise((r) => setTimeout(r, 40));
      (async () => {
        await w('10%\\r'); await wait();
        await w('5'); await wait();
        await w('0%\\r90%'); await wait();
        await w('\\r100%\\r\\nend\\r\\n');
      })();`;
    const run = async (lineStates: boolean) => {
      const lines: string[] = [];
      await runWithInput(
        { command: node, args: ['-e', script] },
        {
          cwd: process.cwd(),
          input: '',
          timeoutMs: 10_000,
          onLine: (l) => lines.push(l),
          ...(lineStates ? { lineStates } : {}),
        },
      );
      return lines;
    };
    const whole = ['10%\r50%\r90%\r100%', 'end'];
    expect(await run(true)).toEqual(['10%\r', '50%\r', '90%\r', ...whole]);
    expect(await run(false)).toEqual(whole);
  });

  it('cuts a very long line for onLine and keeps the whole output', async () => {
    const lines: string[] = [];
    const out = await runWithInput(
      {
        command: node,
        args: ['-e', "process.stdout.write('x'.repeat(200000)+'\\nend\\n')"],
      },
      {
        cwd: process.cwd(),
        input: '',
        timeoutMs: 10_000,
        onLine: (l) => lines.push(l),
      },
    );
    expect(lines.map((l) => l.length)).toEqual([65_536, 3]);
    expect(out.length).toBe(200_005);
  });

  it('rejects with the last stderr line on a failed exit', async () => {
    await expect(
      runWithInput(
        {
          command: node,
          args: ['-e', "console.error('first\\nboom');process.exit(3)"],
        },
        { cwd: process.cwd(), input: '', timeoutMs: 10_000 },
      ),
    ).rejects.toThrow(/boom/);
  });

  it('keeps the exit code and stdout on the error of a failed exit', async () => {
    const e = await runWithInput(
      {
        command: node,
        args: [
          '-e',
          'process.stdout.write(\'{"type":"error"}\');process.exit(1)',
        ],
      },
      { cwd: process.cwd(), input: '', timeoutMs: 10_000 },
    ).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ExitError);
    expect(e).toMatchObject({
      message: 'exited with code 1',
      exitCode: 1,
      stdout: '{"type":"error"}',
    });
  });

  it('says the program is missing on exit code 127', async () => {
    await expect(
      runWithInput(
        { command: node, args: ['-e', 'process.exit(127)'] },
        { cwd: process.cwd(), input: '', timeoutMs: 10_000 },
      ),
    ).rejects.toThrow(/not found/);
  });

  it('kills a run that takes too long, with its whole process tree', async () => {
    vi.mocked(killTree).mockClear();
    await expect(
      runWithInput(
        { command: node, args: ['-e', 'setTimeout(() => {}, 10000)'] },
        { cwd: process.cwd(), input: '', timeoutMs: 200 },
      ),
    ).rejects.toThrow('timed out after 0 s');
    expect(killTree).toHaveBeenCalledOnce();
  });

  it('settles on its timeout even when a child it started keeps the pipes open', async () => {
    // The parent starts a child that shares its stdout and outlives it (an npm shim's PowerShell, OpenCode below).
    const script = `require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], { stdio: 'inherit' }); setTimeout(() => {}, 8000)`;
    const started = Date.now();
    await expect(
      runWithInput(
        { command: node, args: ['-e', script] },
        { cwd: process.cwd(), input: '', timeoutMs: 300 },
      ),
    ).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(5000);
  }, 10_000);
});

describe('programMissing', () => {
  it('knows a missing program from a failing one', () => {
    expect(
      programMissing(Object.assign(new Error('spawn'), { code: 'ENOENT' })),
    ).toBe(true);
    expect(
      programMissing(
        new ExitError('Claude Code (claude) was not found', 127, ''),
      ),
    ).toBe(true);
    expect(
      programMissing(
        new ExitError(
          "claude : The term 'claude' is not recognized as the name of a cmdlet, function, script file",
          1,
          '',
        ),
      ),
    ).toBe(true);
    expect(
      programMissing(new ExitError('model not found: claude-x', 1, '')),
    ).toBe(false);
    expect(
      programMissing(new Error('Claude Code (claude) was not found')),
    ).toBe(false);
  });
});

describe('runWithInput abort', () => {
  it('kills the run and rejects with stopped', async () => {
    const ac = new AbortController();
    const p = runWithInput(
      {
        command: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 10000)'],
      },
      { cwd: process.cwd(), input: '', timeoutMs: 20_000, signal: ac.signal },
    );
    setTimeout(() => ac.abort(), 50);
    await expect(p).rejects.toThrow('stopped');
  });
});

describe('runWithInput in a group of its own', () => {
  /** Starts a program that would run for a minute with the same output, says its process id, and goes on or ends. */
  const parent = (then: string) => ({
    command: process.execPath,
    args: [
      '-e',
      `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' });
      console.log(c.pid); ${then}`,
    ],
  });
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const run = async (
    then: string,
    o: { timeoutMs: number; signal?: AbortSignal; onLine?: () => void },
  ) => {
    let pid = 0;
    const end = await runWithInput(parent(then), {
      cwd: process.cwd(),
      input: '',
      ownGroup: true,
      ...o,
      onLine: (l) => {
        pid = Number(l);
        o.onLine?.();
      },
    }).then(
      () => 'ended',
      (e: Error) => e.message,
    );
    expect(pid).toBeGreaterThan(0);
    return { end, pid };
  };

  it('ends what the command started, at the time limit and on a stop', async () => {
    const late = await run('setTimeout(() => {}, 60000)', { timeoutMs: 1500 });
    expect(late.end).toContain('timed out');
    await expect.poll(() => alive(late.pid)).toBe(false);

    const ac = new AbortController();
    const stopped = await run('setTimeout(() => {}, 60000)', {
      timeoutMs: 30_000,
      signal: ac.signal,
      onLine: () => ac.abort(),
    });
    expect(stopped.end).toBe('stopped');
    await expect.poll(() => alive(stopped.pid)).toBe(false);
  }, 20_000);

  it.skipIf(process.platform === 'win32')(
    'ends what is left of the group when the command ended by itself',
    async () => {
      const lines: string[] = [];
      await runWithInput(
        {
          command: process.execPath,
          args: [
            '-e',
            `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
            console.log(c.pid); c.unref();`,
          ],
        },
        {
          cwd: process.cwd(),
          input: '',
          timeoutMs: 30_000,
          ownGroup: true,
          onLine: (l) => lines.push(l),
        },
      );
      await expect.poll(() => alive(Number(lines[0]))).toBe(false);
    },
  );

  it('does not wait for what a command that ended left behind', async () => {
    const { end, pid } = await run('c.unref();', { timeoutMs: 30_000 });
    expect(end).toBe('ended');
    // Windows has no group left to end once the command is gone; there it may go by itself.
    if (process.platform !== 'win32')
      await expect.poll(() => alive(pid)).toBe(false);
    else if (alive(pid)) process.kill(pid);
  }, 20_000);
});
