import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CODE_TOTAL_MAX, type TaskCode, type TaskMerge } from './taskCode';
import { sessionDigest } from '../sessions/sessionDigest';
import type { TurnAt } from '../sessions/claudeTranscript';
import {
  MAX_DREAM_TASKS,
  pickMaterial,
  readMaterialCode,
  tasksWithin,
  writeMaterial,
  type TaskSessions,
} from './material';

const dev = (at: number | null, text = 'do it'): TurnAt => ({
  who: 'Developer',
  text,
  at,
});
const agent = (at: number | null): TurnAt => ({
  who: 'Claude',
  text: 'done',
  at,
});
const task = (id: string, sessions: TurnAt[][]): TaskSessions => ({
  taskId: id,
  label: `Label ${id}`,
  workItemId: 42,
  createdAt: '2026-11-01T10:00:00.000Z',
  agents: ['claude'],
  sessions,
  merge: null,
});
const mergeAt = (sha: string): TaskMerge => ({
  mergeSha: sha,
  range: `${sha}^1..${sha}`,
});
const codeOf = (sha: string, diff = '+x\n'): TaskCode => ({
  mergeSha: sha,
  commits: [{ sha: 'abc1234', subject: 'Add the thing', date: '2026-11-02' }],
  stat: ' a.ts | 1 +',
  diff,
});
const NO_BRAIN = { merged: {}, brain: false, catchUp: false };
const BRAIN = { merged: {}, brain: true, catchUp: false };

describe('pickMaterial', () => {
  it('leaves out a task whose last developer turn is at or before its mark', () => {
    const m = pickMaterial([task('a', [[dev(100)]])], { a: 100 }, NO_BRAIN);
    expect(m.tasks).toEqual([]);
  });

  it('takes a task with all its sessions and newSince = the mark', () => {
    const t = task('a', [[dev(50)], [dev(200)]]);
    const m = pickMaterial([t], { a: 100 }, NO_BRAIN);
    expect(m.tasks).toHaveLength(1);
    expect(m.tasks[0].sessions).toHaveLength(2);
    expect(m.tasks[0].newSince).toBe(100);
    expect(m.marks).toEqual({ a: 200 });
  });

  it('gives a never covered task newSince null', () => {
    const m = pickMaterial([task('a', [[dev(5)]])], {}, NO_BRAIN);
    expect(m.tasks[0].newSince).toBeNull();
  });

  it('counts a null time as 0', () => {
    expect(
      pickMaterial([task('a', [[dev(null)]])], { a: 0 }, NO_BRAIN).tasks,
    ).toEqual([]);
    expect(
      pickMaterial([task('a', [[dev(null)]])], {}, NO_BRAIN).tasks,
    ).toHaveLength(1);
  });

  it('never takes a task with only agent turns', () => {
    expect(
      pickMaterial([task('a', [[agent(900)]])], {}, NO_BRAIN).tasks,
    ).toEqual([]);
  });

  it('keeps the 20 tasks with the latest turns, newest first', () => {
    const all = Array.from({ length: 25 }, (_, i) =>
      task(`t${i}`, [[dev(1000 + i)]]),
    );
    const m = pickMaterial(all, {}, NO_BRAIN);
    expect(MAX_DREAM_TASKS).toBe(20);
    expect(m.tasks).toHaveLength(20);
    expect(m.tasks[0].taskId).toBe('t24');
    expect(m.tasks.map((t) => t.taskId)).not.toContain('t4');
    expect(Object.keys(m.marks)).toHaveLength(20);
    expect(m.marks.t24).toBe(1024);
  });
});

describe('pickMaterial with code', () => {
  const merged = (id: string, at: number, sha = 'm1'): TaskSessions => ({
    ...task(id, [[dev(at)]]),
    merge: mergeAt(sha),
  });

  it('picks a task merged since the last dream', () => {
    const m = pickMaterial([merged('a', 100)], { a: 500 }, BRAIN);
    expect(m.tasks.map((t) => t.taskId)).toEqual(['a']);
    expect(m.tasks[0].why).toEqual(['merged']);
    expect(m.mergedMarks).toEqual({ a: 'm1' });
  });

  it('does not pick a merge already dreamt', () => {
    const m = pickMaterial(
      [merged('a', 100)],
      { a: 500 },
      { ...BRAIN, merged: { a: 'm1' } },
    );
    expect(m.tasks).toEqual([]);
  });

  it('is brain-only when only merges are new', () => {
    const m = pickMaterial([merged('a', 100)], { a: 500 }, BRAIN);
    expect(m.mode).toBe('brain-only');
    const both = pickMaterial(
      [merged('a', 100), task('b', [[dev(900)]])],
      { a: 500 },
      BRAIN,
    );
    expect(both.mode).toBe('both');
    expect(both.tasks.find((t) => t.taskId === 'b')!.why).toEqual(['turns']);
  });

  it('is repo-only when the brain tick is off', () => {
    const m = pickMaterial([merged('a', 100)], { a: 500 }, NO_BRAIN);
    expect(m.tasks).toEqual([]);
    expect(m.mode).toBe('repo-only');
    const turns = pickMaterial([merged('a', 900)], {}, NO_BRAIN);
    expect(turns.mode).toBe('repo-only');
    expect(turns.mergedMarks).toEqual({});
  });

  it('a brain-only dream does not advance the mark past turns the rules side has not read', () => {
    const m = pickMaterial(
      [{ ...task('a', [[dev(900)]]), merge: mergeAt('m1') }, merged('b', 100)],
      { a: 500, b: 500 },
      { ...BRAIN, catchUp: true },
    );
    expect(m.mode).toBe('brain-only');
    expect(m.marks.a).toBeUndefined();
    expect(m.marks.b).toBe(100);
    expect(m.mergedMarks).toEqual({ a: 'm1', b: 'm1' });
  });

  it('catch-up reads covered tasks once and is brain-only', () => {
    const all = Array.from({ length: 25 }, (_, i) => merged(`t${i}`, 1000 + i));
    const covered = Object.fromEntries(all.map((t, i) => [t.taskId, 5000 + i]));
    const m = pickMaterial(all, covered, {
      ...BRAIN,
      merged: {},
      catchUp: true,
    });
    expect(m.mode).toBe('brain-only');
    expect(m.tasks).toHaveLength(20);
    expect(m.tasks[0].taskId).toBe('t24');
    expect(m.tasks.every((t) => t.why.includes('merged'))).toBe(true);
    expect(Object.keys(m.mergedMarks)).toHaveLength(20);
    const unmerged = pickMaterial(
      [task('x', [[agent(5)]]), task('y', [[dev(7)]])],
      { y: 9 },
      { ...BRAIN, catchUp: true },
    );
    expect(unmerged.tasks.map((t) => t.taskId)).toEqual(['y', 'x']);
    expect(unmerged.mergedMarks).toEqual({});
  });
});

describe('readMaterialCode', () => {
  it('reads the code of the picked merged tasks only', async () => {
    const all = Array.from({ length: 25 }, (_, i) => ({
      ...task(`t${i}`, [[dev(1000 + i)]]),
      merge: mergeAt(`m${i}`),
    }));
    const m = pickMaterial(all, {}, BRAIN);
    expect(m.tasks.every((t) => t.code === null)).toBe(true);
    const read: string[] = [];
    await readMaterialCode(m, async (g) => {
      read.push(g.mergeSha);
      return codeOf(g.mergeSha);
    });
    expect(read).toHaveLength(MAX_DREAM_TASKS);
    expect(read).not.toContain('m0');
    expect(m.tasks[0].code?.mergeSha).toBe('m24');
    expect(Object.keys(m.mergedMarks)).toHaveLength(MAX_DREAM_TASKS);
  });

  it('leaves a task whose code cannot be read without code, and its merge unmarked', async () => {
    const m = pickMaterial(
      [
        { ...task('a', [[dev(900)]]), merge: mergeAt('ma') },
        { ...task('b', [[dev(800)]]), merge: mergeAt('mb') },
        task('c', [[dev(700)]]),
      ],
      {},
      BRAIN,
    );
    await readMaterialCode(m, async (g) => {
      if (g.mergeSha === 'ma') throw new Error('git failed');
      return codeOf(g.mergeSha);
    });
    expect(m.tasks.map((t) => [t.taskId, t.code?.mergeSha ?? null])).toEqual([
      ['a', null],
      ['b', 'mb'],
      ['c', null],
    ]);
    expect(m.mergedMarks).toEqual({ b: 'mb' });
  });
});

describe('writeMaterial', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'material-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const memory = { sightings: [], rejections: [] };

  it('writes a digest per task and an index', async () => {
    const t = task('a', [[dev(1000, 'hello'), agent(2000)]]);
    const m = pickMaterial(
      [t, { ...task('b', [[dev(3000)]]), workItemId: null }],
      { a: 500 },
      NO_BRAIN,
    );
    const files = await writeMaterial(dir, m, memory);
    expect(files).toContain('index.md');
    const body = fs.readFileSync(path.join(dir, 'tasks', 'a.md'), 'utf8');
    expect(body).toBe(sessionDigest(t.label, t.sessions));
    const index = fs.readFileSync(path.join(dir, 'index.md'), 'utf8');
    expect(index).toContain('Label a');
    expect(index).toContain('42');
    expect(index).toContain('2026-11-01');
    expect(index).toContain('claude');
    expect(index).toContain(`new since ${new Date(500).toISOString()}`);
    expect(index).toContain('not seen before');
    expect(index).not.toContain('## Seen once before');
    expect(index).not.toContain('## Rejected before');
  });

  it('writes a code file and names it in the index', async () => {
    const withCode = { ...task('a', [[dev(1000)]]), merge: mergeAt('m1') };
    const m = pickMaterial([withCode, task('b', [[dev(900)]])], {}, BRAIN);
    await readMaterialCode(m, async (g) => codeOf(g.mergeSha));
    const files = await writeMaterial(dir, m, memory);
    expect(files).toContain('tasks/a.code.md');
    const body = fs.readFileSync(path.join(dir, 'tasks', 'a.code.md'), 'utf8');
    expect(body).toContain('Add the thing');
    expect(fs.existsSync(path.join(dir, 'tasks', 'b.code.md'))).toBe(false);
    const index = fs.readFileSync(path.join(dir, 'index.md'), 'utf8');
    expect(index).toContain('code: merged (1 commits, tasks/a.code.md)');
    expect(index).toContain('code: not merged');
  });

  it('stops diffing once the night is full', async () => {
    const big = `${'x'.repeat(99)}\n`.repeat(390);
    const tasks = Array.from({ length: 7 }, (_, i) => ({
      ...task(`t${i}`, [[dev(1000 - i)]]),
      merge: mergeAt(`m${i}`),
    }));
    const m = pickMaterial(tasks, {}, BRAIN);
    await readMaterialCode(m, async (g) => codeOf(g.mergeSha, big));
    await writeMaterial(dir, m, memory);
    let total = 0;
    for (let i = 0; i < 7; i++) {
      const text = fs.readFileSync(
        path.join(dir, 'tasks', `t${i}.code.md`),
        'utf8',
      );
      total += text.length;
    }
    expect(total).toBeLessThan(CODE_TOTAL_MAX + 7 * 1000);
    const last = fs.readFileSync(path.join(dir, 'tasks', 't6.code.md'), 'utf8');
    expect(last).toContain('diff left out');
  });

  it('lists sightings and rejections when there are some', async () => {
    const m = pickMaterial([task('a', [[dev(1)]])], {}, NO_BRAIN);
    await writeMaterial(dir, m, {
      sightings: [
        { at: '2026-11-02', note: 'seen note', taskId: 'a', quote: 'q' },
      ],
      rejections: [{ at: '2026-11-03', title: 'No tabs', why: 'because' }],
    });
    const index = fs.readFileSync(path.join(dir, 'index.md'), 'utf8');
    expect(index).toContain('## Seen once before');
    expect(index).toContain('seen note');
    expect(index).toContain('## Rejected before');
    expect(index).toContain('No tabs');
  });

  it('tells the model the newest 30 rejections only', async () => {
    const m = pickMaterial([task('a', [[dev(1)]])], {}, NO_BRAIN);
    await writeMaterial(dir, m, {
      sightings: [],
      rejections: Array.from({ length: 40 }, (_, i) => ({
        at: '2026-11-03',
        title: `Rejected ${i}`,
        why: 'because',
      })),
    });
    const index = fs.readFileSync(path.join(dir, 'index.md'), 'utf8');
    expect(index).not.toContain('Rejected 9:');
    expect(index).toContain('Rejected 10:');
    expect(index).toContain('Rejected 39:');
    expect(index.match(/Rejected \d+:/g)).toHaveLength(30);
  });

  it('makes file names safe and distinct', async () => {
    const m = pickMaterial(
      [
        task('a/b', [[dev(1)]]),
        task('a_b', [[dev(2)]]),
        task('..', [[dev(3)]]),
      ],
      {},
      NO_BRAIN,
    );
    const files = await writeMaterial(dir, m, memory);
    const names = files.filter((f) => f !== 'index.md');
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(n).toMatch(/^tasks\/[A-Za-z0-9_-]+\.md$/);
    expect(fs.readdirSync(path.join(dir, 'tasks'))).toHaveLength(3);
    const index = fs.readFileSync(path.join(dir, 'index.md'), 'utf8');
    for (const n of names) expect(index).toContain(n);
  });

  it('keeps names distinct on a case-insensitive file system', async () => {
    const m = pickMaterial(
      [task('A', [[dev(1)]]), task('a', [[dev(2)]])],
      {},
      NO_BRAIN,
    );
    const files = await writeMaterial(dir, m, memory);
    const names = files.filter((f) => f !== 'index.md');
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(2);
    expect(fs.readdirSync(path.join(dir, 'tasks'))).toHaveLength(2);
  });

  it('does not use a Windows device name as a file name', async () => {
    const m = pickMaterial([task('con', [[dev(1)]])], {}, NO_BRAIN);
    const files = await writeMaterial(dir, m, memory);
    const name = path.basename(files[1], '.md');
    expect(name.toLowerCase()).not.toBe('con');
    expect(name).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('tasksWithin', () => {
  it('halves after every dream the limit stopped, down to one', () => {
    expect([0, 1, 2, 4, 9].map(tasksWithin)).toEqual([20, 10, 5, 1, 1]);
  });
});
