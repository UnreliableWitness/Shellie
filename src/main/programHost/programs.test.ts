import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../platform/run';
import {
  execProgram,
  runProgramHere,
  setProgramRun,
  streamProgram,
} from '../platform/program';
import { definedEnv } from '../ptyHost/client';
import { diffStreamHits } from '../secrets/leakScan';
import { runProbe } from '../services/agentDetector';
import { forkedPrograms } from '../test-helpers/programHost';
import { programHost } from './programs';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let dir: string;
let end: () => void = () => {};
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-programs-'));
});
afterEach(() => {
  setProgramRun(runProgramHere);
  end();
  end = () => {};
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

function useHelper(slowMs = 0, onSlowStart?: (c: string, ms: number) => void) {
  const forked = forkedPrograms(dir, slowMs);
  const client = programHost({
    start: forked.start,
    onSlowStart,
    runHere: () => Promise.reject(new Error('run by main')),
  });
  end = () => forked.child()?.kill('SIGKILL');
  setProgramRun(client.run);
  return { client, forked };
}

const node = (script: string, ...args: string[]) => ({
  command: process.execPath,
  args: ['-e', script, ...args],
  env: definedEnv(process.env),
});

/** The longest the event loop was held while `work` ran. */
async function longestHold(work: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let longest = 0;
  const beat = () => {
    const t = performance.now();
    longest = Math.max(longest, t - last);
    last = t;
  };
  const timer = setInterval(beat, 5);
  await work();
  beat();
  clearInterval(timer);
  return longest;
}

describe('a start that Windows holds up', () => {
  it('holds the helper, not the caller', async () => {
    const slow: [string, number][] = [];
    const { client } = useHelper(3000, (c, ms) => slow.push([c, ms]));
    // Loaded first: what is measured is the start.
    client.warm();
    await vi.waitFor(() => expect(client.inHost).toBe(true), 20_000);
    const t0 = performance.now();
    let out = '';
    const held = await longestHold(async () => {
      out = (await execProgram(node(`process.stdout.write('hi')`))).stdout;
    });
    expect(out).toBe('hi');
    expect(performance.now() - t0).toBeGreaterThan(2900);
    expect(held).toBeLessThan(1000);
    expect(slow).toEqual([[process.execPath, expect.any(Number)]]);
    expect(slow[0][1]).toBeGreaterThan(2900);
  });
});

describe.each(['main', 'the helper'])('a program started by %s', (where) => {
  beforeEach(() => {
    if (where === 'the helper') useHelper();
  });

  it('gives its output, stderr and exit code', async () => {
    const r = await runProbe(
      node(`console.log('ø out'); console.error('err'); process.exitCode = 3`),
      20_000,
    );
    expect(r).toEqual({ code: 3, stdout: 'ø out\n', stderr: 'err\n' });
  });

  it('gets the environment as it is now, not as the helper started with', async () => {
    process.env.SHELLIE_TEST_NOW = 'late';
    try {
      const r = await run(
        process.execPath,
        ['-p', 'process.env.SHELLIE_TEST_NOW'],
        { timeoutMs: 20_000 },
      );
      expect(r).toEqual({ code: 0, stdout: 'late\n' });
    } finally {
      delete process.env.SHELLIE_TEST_NOW;
    }
  });

  it('says ENOENT when there is no such program', async () => {
    const missing = { command: path.join(dir, 'none'), args: [] };
    await expect(runProbe(missing, 20_000)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await run(missing.command, [], { timeoutMs: 20_000 })).toEqual({
      code: -1,
      stdout: '',
    });
    const s = await streamProgram({ ...missing, env: process.env }, {});
    expect(s.error?.code).toBe('ENOENT');
  });

  it('is killed at its time limit, with what it printed before', async () => {
    const r = await runProbe(
      node(`process.stdout.write('early'); setInterval(() => {}, 1000)`),
      1500,
    );
    expect(r).toMatchObject({ code: -1, stdout: 'early' });
  });

  it('fails when it prints more than allowed', async () => {
    await expect(
      runProbe(node(`process.stdout.write('x'.repeat(5000))`), 20_000, {
        maxBuffer: 1000,
      }),
    ).rejects.toMatchObject({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
  });

  it('is stopped by its signal', async () => {
    const stop = new AbortController();
    const probe = runProbe(node(`setInterval(() => {}, 1000)`), 60_000, {
      signal: stop.signal,
    });
    setTimeout(() => stop.abort(), 300);
    await expect(probe).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('streams a big output whole and in order', async () => {
    let out = '';
    let err = '';
    const r = await streamProgram(
      node(
        `process.stdout.write(Array.from({ length: 400000 }, (_, i) => 'é' + i).join('\\n')); process.stderr.write('e')`,
      ),
      { onStdout: (t) => void (out += t), onStderr: (t) => (err += t) },
    );
    expect(r).toEqual({ error: null, ended: null, code: 0, signal: null });
    expect(err).toBe('e');
    expect(
      out === Array.from({ length: 400000 }, (_, i) => `é${i}`).join('\n'),
    ).toBe(true);
  });

  it('says whether a streamed program ran out of time or was stopped', async () => {
    const forever = node(`console.log('up'); setInterval(() => {}, 1000)`);
    expect(
      await streamProgram({ ...forever, timeoutMs: 300 }, {}),
    ).toMatchObject({ ended: 'timeout' });
    const stop = new AbortController();
    expect(
      await streamProgram(
        { ...forever, wholeTree: true },
        { signal: stop.signal, onStdout: () => stop.abort() },
      ),
    ).toMatchObject({ ended: 'stopped' });
  });

  it('does not wait for a helper that keeps the output open', async () => {
    const t0 = performance.now();
    const r = await streamProgram(
      {
        ...node(
          `require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], { stdio: 'inherit' }).unref(); process.exit(0)`,
        ),
        drainMs: 200,
      },
      { onStdout: () => {} },
    );
    expect(r).toMatchObject({ ended: null, code: 0 });
    expect(performance.now() - t0).toBeLessThan(7000);
  });

  it('stops a secret scan at its first hit, and fails one that breaks', async () => {
    mkdirSync(path.join(dir, 'old'));
    mkdirSync(path.join(dir, 'new'));
    for (const f of ['a.txt', 'b.txt'])
      writeFileSync(path.join(dir, 'new', f), `secret in ${f}\n`);
    const scan = (match: (text: string) => boolean) =>
      diffStreamHits(
        dir,
        [
          'diff',
          '--no-index',
          '--src-prefix=a/',
          '--dst-prefix=b/',
          'old',
          'new',
        ],
        { match },
      );
    const hits = await scan((t) => t.includes('secret'));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toContain('a.txt');
    await expect(
      scan(() => {
        throw new Error('scan broke');
      }),
    ).rejects.toThrow('scan broke');
  });
});

describe('when the helper goes away', () => {
  it('fails what was running and starts another for the next', async () => {
    const { forked } = useHelper();
    const lost = streamProgram(node(`setInterval(() => {}, 1000)`), {});
    const failed = expect(lost).rejects.toThrow('The program helper stopped');
    await execProgram(node(''));
    forked.child().kill('SIGKILL');
    await failed;
    expect((await execProgram(node(`console.log(1)`))).stdout).toBe('1\n');
  });

  it('starts programs from main when it never loads', async () => {
    const client = programHost({
      start: () => {
        throw new Error('no helper');
      },
    });
    setProgramRun(client.run);
    expect((await execProgram(node(`console.log(1)`))).stdout).toBe('1\n');
  });
});
