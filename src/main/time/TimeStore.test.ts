import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Task } from '../../shared/types';
import { TimeStore } from './TimeStore';

const file = () =>
  path.join(mkdtempSync(path.join(tmpdir(), 'time-')), 'time.json');
const hours = { start: '00:00', end: '23:59', days: [0, 1, 2, 3, 4, 5, 6] };

describe('TimeStore', () => {
  it('merges active intervals and emits changed', async () => {
    const s = new TimeStore(file());
    await s.load();
    const seen: string[] = [];
    s.on('changed', (id) => seen.push(id));
    await s.addActive('t', [0, 100]);
    await s.addActive('t', [50, 200]);
    expect(s.activeIntervals('t')).toEqual([[0, 200]]);
    expect(seen).toEqual(['t', 't']);
  });

  it('adds a claude delta ending at endMs', async () => {
    const s = new TimeStore(file());
    await s.load();
    await s.addClaudeActive([
      {
        taskId: 't',
        sessionId: 's',
        endMs: 10_000,
        value: 1.72,
        cumulative: false,
      },
    ]);
    expect(s.agentIntervals('t')['claude-code']).toEqual([[8280, 10000]]);
  });

  it('diffs cumulative values and treats a drop as a reset', async () => {
    const s = new TimeStore(file());
    await s.load();
    const add = (endMs: number, value: number) =>
      s.addClaudeActive([
        {
          taskId: 't',
          sessionId: 's',
          endMs,
          value,
          cumulative: true,
        },
      ]);
    const total = () =>
      s.agentIntervals('t')['claude-code'].reduce((n, [a, b]) => n + b - a, 0);
    await add(100_000, 5);
    expect(total()).toBe(5000);
    await add(200_000, 8);
    expect(total()).toBe(8000);
    await add(300_000, 2);
    expect(total()).toBe(10_000);
  });

  it('takes a list in one go as one after the other, and says so once per task', async () => {
    const [one, all] = [file(), file()];
    const a = new TimeStore(one);
    const b = new TimeStore(all);
    const point = (taskId: string, endMs: number, value: number) => ({
      taskId,
      sessionId: `s-${taskId}`,
      endMs,
      value,
      cumulative: true,
    });
    const points = [
      point('t', 100_000, 5),
      point('u', 110_000, 4),
      point('t', 200_000, 8),
      point('u', 210_000, 4),
      point('t', 300_000, 2),
      { ...point('t', 400_000, 3), sessionId: 'd', cumulative: false },
      { ...point('t', 500_000, 0), sessionId: 'd', cumulative: false },
    ];
    const ivs: [number, number][] = [
      [50, 90],
      [10, 60],
      [200, 300],
      [70, 70],
    ];
    const seen: string[] = [];
    b.on('changed', (id) => seen.push(id));
    for (const p of points) await a.addClaudeActive([p]);
    for (const iv of ivs) await a.addAgent('t', 'copilot-cli', [iv]);
    await b.addClaudeActive(points);
    expect(seen).toEqual(['t', 'u']);
    await b.addAgent('t', 'copilot-cli', ivs);
    expect(seen).toEqual(['t', 'u', 't']);
    const stored = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
    expect(stored(all)).toEqual(stored(one));
    expect(b.agentIntervals('t')['copilot-cli']).toEqual([
      [10, 90],
      [200, 300],
    ]);
  });

  it('leaves out a moment that is no number and keeps the rest of the list', async () => {
    const s = new TimeStore(file());
    const point = { taskId: 't', sessionId: 's', value: 1, cumulative: false };
    await s.addClaudeActive([
      { ...point, endMs: Infinity },
      { ...point, endMs: 5000 },
    ]);
    await s.addAgent('t', 'copilot-cli', [
      [0, Infinity],
      [0, 10],
    ]);
    expect(s.agentIntervals('t')).toMatchObject({
      'claude-code': [[4000, 5000]],
      'copilot-cli': [[0, 10]],
    });
  });

  it('stores what a store with a full copy and an indent stores, and leaves the value from before alone', async () => {
    const f = file();
    const s = new TimeStore(f);
    const full = {
      version: 1,
      active: { t: [[0, 200]], other: [[5, 6]] },
      agent: {
        t: { 'claude-code': [[0, 50]], 'from-the-future': [[0, 50]] },
        other: { codex: [[1, 2]] },
      },
      claudeLast: { c: 4 },
      baselines: { k: { hours: 3, recordedAt: '2026-12-01T00:00:00.000Z' } },
    };
    writeFileSync(f, JSON.stringify(full, null, 2));
    expect(await s.load()).toEqual({ recovered: false });
    const before = s.agentIntervals('t');
    // A write that cannot be made changes nothing in memory either.
    await expect(
      s.addActive('t', [Number.NEGATIVE_INFINITY, 0]),
    ).rejects.toThrow();
    expect(s.activeIntervals('t')).toEqual([[0, 200]]);
    await s.addAgent('t', 'claude-code', [[40, 90]]);
    await s.addAgent('t', 'codex', [[1, 3]]);
    await s.addActive('t', [150, 250]);
    await s.recordBaseline('k', 9);
    expect(before['claude-code']).toEqual([[0, 50]]);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({
      ...full,
      active: { ...full.active, t: [[0, 250]] },
      agent: {
        ...full.agent,
        t: { ...full.agent.t, 'claude-code': [[0, 90]], codex: [[1, 3]] },
      },
    });
  });

  it('first baseline wins', async () => {
    const s = new TimeStore(file());
    await s.load();
    await s.recordBaseline('c:12', 5);
    await s.recordBaseline('c:12', 7);
    expect(s.baseline('c:12')).toBe(5);
    expect(s.baseline('c:99')).toBeNull();
  });

  it('summarizes', async () => {
    const s = new TimeStore(file());
    await s.load();
    await s.addActive('t', [0, 60_000]);
    await s.addAgent('t', 'claude-code', [[30_000, 90_000]]);
    const task = {
      id: 't',
      createdAt: new Date(0).toISOString(),
      finishedAt: new Date(90_000).toISOString(),
      openPeriods: [],
      time: null,
    } as unknown as Task;
    const r = s.summarize(task, hours, 100_000);
    expect(r.activeSeconds).toBe(60);
    expect(r.realisticSeconds).toBe(90);
    expect(r.agentSeconds['claude-code']).toBe(60);
    expect(r.taskId).toBe('t');
  });

  it("counts only active time inside the task's open periods", async () => {
    const s = new TimeStore(file());
    await s.load();
    // Before the reopen, between finish and reopen, and after the final finish (a late flush).
    await s.addActive('t', [10_000, 40_000]);
    await s.addActive('t', [90_000, 130_000]);
    await s.addActive('t', [190_000, 220_000]);
    const task = {
      id: 't',
      createdAt: new Date(0).toISOString(),
      finishedAt: new Date(200_000).toISOString(),
      openPeriods: [
        {
          start: new Date(0).toISOString(),
          end: new Date(100_000).toISOString(),
        },
        {
          start: new Date(120_000).toISOString(),
          end: new Date(200_000).toISOString(),
        },
      ],
      time: null,
    } as unknown as Task;
    const r = s.summarize(task, hours, 300_000);
    expect(r.activeSeconds).toBe(30 + 10 + 10 + 10);
    expect(r.realisticSeconds).toBe(60);
    expect(r.measuredSinceReopenSeconds).toBe(20);
  });

  it('writes and emits nothing when a claude data point adds no time', async () => {
    const f = file();
    const s = new TimeStore(f);
    await s.load();
    const seen: string[] = [];
    s.on('changed', (id) => seen.push(id));
    await s.addClaudeActive([
      {
        taskId: 't',
        sessionId: 's',
        endMs: 10_000,
        value: 0,
        cumulative: false,
      },
    ]);
    expect(seen).toEqual([]);
    expect(existsSync(f)).toBe(false);
    // A cumulative counter that has not moved adds nothing either.
    await s.addClaudeActive([
      {
        taskId: 't',
        sessionId: 'c',
        endMs: 20_000,
        value: 4,
        cumulative: true,
      },
    ]);
    seen.length = 0;
    await s.addClaudeActive([
      {
        taskId: 't',
        sessionId: 'c',
        endMs: 30_000,
        value: 4,
        cumulative: true,
      },
    ]);
    expect(seen).toEqual([]);
  });

  it('keeps the hours of an agent it does not know, also after a write', async () => {
    const f = file();
    const hours = { 'claude-code': [[0, 100]], 'from-the-future': [[0, 50]] };
    writeFileSync(
      f,
      JSON.stringify({
        version: 1,
        active: {},
        agent: { t: hours },
        claudeLast: {},
        baselines: {},
      }),
    );
    const a = new TimeStore(f);
    expect(await a.load()).toEqual({ recovered: false });
    await a.addActive('t', [0, 10]);
    expect(JSON.parse(readFileSync(f, 'utf8')).agent.t).toEqual(hours);
  });

  it('keeps data across reload and backs up a corrupt file', async () => {
    const f = file();
    const a = new TimeStore(f);
    await a.load();
    await a.addActive('t', [0, 100]);
    await a.addClaudeActive([
      {
        taskId: 't',
        sessionId: 's',
        endMs: 5000,
        value: 3,
        cumulative: true,
      },
    ]);
    await a.recordBaseline('k', 4);
    const b = new TimeStore(f);
    expect(await b.load()).toEqual({ recovered: false });
    expect(b.activeIntervals('t')).toEqual([[0, 100]]);
    expect(b.baseline('k')).toBe(4);
    writeFileSync(f, '{nope');
    const c = new TimeStore(f);
    const r = await c.load();
    expect(r.recovered).toBe(true);
    expect(c.activeIntervals('t')).toEqual([]);
  });
});
