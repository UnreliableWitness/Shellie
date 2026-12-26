import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunOf } from '../services/prSummary';
import {
  agentClock,
  AgentRunStore,
  withoutBuilds,
  type AgentRun,
} from './AgentRuns';

const MIN = 60_000;
const START = Date.parse('2026-12-25T10:00:00.000Z');
const build = { id: 'b1', bot: 'implementer', project: 'p1', taskId: 't1' };

describe('agentClock', () => {
  beforeEach(() => vi.useFakeTimers({ now: START }));
  afterEach(() => vi.useRealTimers());

  /** A run that prints `lines` at once and ends when told. */
  const setup = (lines: string[] = ['{"session_id":"s1"}']) => {
    const added: AgentRun[] = [];
    let end!: (e?: Error) => void;
    const clock = agentClock({
      run: (_cmd, o) =>
        new Promise((resolve, reject) => {
          for (const l of lines) o.onLine?.(l);
          end = (e) => (e ? reject(e) : resolve('out'));
        }),
      add: (r) => added.push(r),
    });
    const start = (agent?: AgentRunOf, onLine?: (l: string) => void) =>
      clock.run(
        { command: 'claude', args: [] },
        { cwd: '/w', input: '', timeoutMs: 1, onLine, agent },
      );
    return { added, clock, start, end: (e?: Error) => end(e) };
  };

  it('writes down when an agent worked and in which session', async () => {
    const t = setup();
    const heard: string[] = [];
    const running = t.start({ tool: 'claude-code' }, (l) => heard.push(l));
    await vi.advanceTimersByTimeAsync(12 * MIN + 5000);
    t.end();
    expect(await running).toBe('out');
    expect(heard).toEqual(['{"session_id":"s1"}']);
    expect(t.added).toEqual([
      {
        id: expect.any(String),
        tool: 'claude-code',
        session: 's1',
        at: [[START, START + 12 * MIN + 5000]],
      },
    ]);
  });

  it.each(['timed out', 'stopped'])('counts one that %s', async (why) => {
    const t = setup(['{"type":"step_start","sessionID":"ses_1"}']);
    const running = t.start({ tool: 'opencode' });
    await vi.advanceTimersByTimeAsync(MIN);
    t.end(new Error(why));
    await expect(running).rejects.toThrow(why);
    expect(t.added).toMatchObject([
      { session: 'ses_1', at: [[START, START + MIN]] },
    ]);
  });

  it('does not count a command that is no agent, nor an agent without a session', async () => {
    const t = setup([String.raw`{"text":"{\"session_id\":\"other\"}"}`]);
    for (const of of [undefined, { tool: 'claude-code' } as const]) {
      const running = t.start(of);
      await vi.advanceTimersByTimeAsync(MIN);
      t.end();
      await running;
    }
    expect(t.added).toEqual([]);
  });

  it('keeps the build and takes the session it is given when the agent prints none', async () => {
    const t = setup([]);
    const running = t.start({
      tool: 'opencode',
      session: () => 'ses_2',
      build,
    });
    await vi.advanceTimersByTimeAsync(MIN);
    t.end();
    await running;
    expect(t.added).toMatchObject([{ session: 'ses_2', build }]);
  });

  it('leaves out the time the computer slept', async () => {
    const t = setup();
    const running = t.start({ tool: 'claude-code' });
    await vi.advanceTimersByTimeAsync(10 * MIN);
    vi.setSystemTime(START + 8 * 60 * MIN);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    t.end();
    await running;
    const [run] = t.added;
    expect(run!.at).toHaveLength(2);
    expect(run!.at[0]).toEqual([START, START + 10 * MIN]);
    const worked = run!.at.reduce((n, [s, e]) => n + e - s, 0);
    expect(Math.abs(worked - 15 * MIN)).toBeLessThanOrEqual(MIN / 2);
  });

  it('counts what still runs when Shellie quits, once', async () => {
    const t = setup();
    const running = t.start({ tool: 'claude-code' });
    await vi.advanceTimersByTimeAsync(3 * MIN);
    t.clock.close();
    await vi.advanceTimersByTimeAsync(MIN);
    t.end(new Error('stopped'));
    await running.catch(() => undefined);
    expect(t.added).toMatchObject([{ at: [[START, START + 3 * MIN]] }]);
  });
});

describe('AgentRunStore', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'runs-'));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));
  const run = (id: string, at: number): AgentRun => ({
    id,
    tool: 'claude-code',
    session: `s-${id}`,
    at: [[at, at + MIN]],
  });

  it('keeps every run by month, also past a line that a crash cut', async () => {
    const folder = path.join(dir, 'runs');
    const store = new AgentRunStore(folder);
    const read = store.load();
    // One that ends while the file is still being read.
    await store.add(run('a', START - 40 * 24 * 60 * MIN));
    await read;
    await store.add(run('b', START));
    expect((await fs.readdir(folder)).sort()).toEqual([
      'runs-2026-11.jsonl',
      'runs-2026-12.jsonl',
    ]);
    await fs.appendFile(path.join(folder, 'runs-2026-12.jsonl'), '{"id":"c"');
    const next = new AgentRunStore(folder);
    await next.load();
    expect(next.all()).toEqual(store.all());
    await next.add(run('d', START + MIN));
    const last = new AgentRunStore(folder);
    await last.load();
    expect(last.all().map((r) => r.id)).toEqual(['a', 'b', 'd']);
  });
});

it('takes the hours of a build out of the time of its task, and of no other', () => {
  const time = {
    'claude-code': [
      [0, 100],
      [200, 300],
    ] as [number, number][],
    'copilot-cli': [],
    opencode: [],
    codex: [],
  };
  const runs: AgentRun[] = [
    {
      id: 'r',
      tool: 'claude-code',
      session: 's',
      build,
      at: [
        [50, 60],
        [90, 250],
      ],
    },
  ];
  expect(withoutBuilds(time, 't1', runs)['claude-code']).toEqual([
    [0, 50],
    [60, 90],
    [250, 300],
  ]);
  expect(withoutBuilds(time, 't2', runs)).toBe(time);
});
