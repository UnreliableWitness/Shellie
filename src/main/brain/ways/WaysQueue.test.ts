import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  stagedKey,
  WaysQueue,
  type ReviewWork,
  type Watched,
  type WorkToLearn,
} from './WaysQueue';

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-ways-'));
  file = path.join(dir, 'ways.json');
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const work = (over: Partial<WorkToLearn> = {}): WorkToLearn => ({
  brainId: 'b1',
  work: 'item-7',
  title: 'Fix the import',
  from: 'training',
  sessions: [{ agent: 'claude', id: 's1' }],
  repoIds: ['r1'],
  ...over,
});
const way = {
  known: null,
  when: 'A change is large.',
  steps: [{ do: 'Split it.', needs: '', outside: false }],
  ends: '',
};

describe('the work watched for its end', () => {
  it('watches work from its setup once, whichever task gave it', async () => {
    const q = new WaysQueue(file);
    const w = {
      brainId: 'b1',
      work: 'item-7',
      taskId: 't1',
      buildId: null,
      since: '2026-12-01T09:00:00.000Z',
    };
    await q.watchGiven(w, () => true);
    // Set up again, or in a second task beside the first: the first stays.
    await q.watchGiven({ ...w, since: 'later' }, () => false);
    await q.watchGiven({ ...w, taskId: 't2' }, () => true);
    expect(q.watched()).toEqual([w]);
    // The first task is gone: the second tells how the work ends.
    await q.watchGiven({ ...w, taskId: 't2' }, () => false);
    expect(q.watched()).toEqual([{ ...w, taskId: 't2' }]);
    await q.watchGiven({ ...w, brainId: 'b2' }, () => false);
    expect(q.watched()).toHaveLength(2);
  });

  it('keeps that a person said not to learn from it, by its work or its task, over a restart', async () => {
    const q = new WaysQueue(file);
    const w = {
      brainId: 'b1',
      work: 'item-7',
      taskId: 't1',
      buildId: null,
      since: '2026-12-01T09:00:00.000Z',
    };
    for (const over of [
      {},
      { work: 'item-8', taskId: 't2' },
      { brainId: 'b2' },
    ])
      await q.watchGiven({ ...w, ...over }, () => false);
    await q.dontLearn('b1', 'item-7', 't9');
    // Its branch was renamed since.
    await q.dontLearn('b1', 'item-9', 't2');
    const next = new WaysQueue(file);
    await next.load();
    expect(next.watched().map((x) => [x.brainId, x.unasked])).toEqual([
      ['b1', true],
      ['b1', true],
      ['b2', undefined],
    ]);
  });

  const watch = (over: Partial<Watched> = {}): Watched => ({
    brainId: 'b1',
    work: 'item-7',
    taskId: 't1',
    buildId: null,
    since: '2026-12-24T12:00:00.000Z',
    ...over,
  });

  it('is kept over a restart, one per brain and work', async () => {
    const q = new WaysQueue(file);
    await q.done('b1', 'item-7', ['s1'], 'bot', watch({ buildId: 'b9' }));
    await q.done('b2', 'item-7', ['s1'], 'person', watch({ brainId: 'b2' }));
    // Finished by a person after the bot, in its task: the build stays known.
    const later = '2026-12-25T12:00:00.000Z';
    const s = {
      work: 'item-7',
      title: 'One',
      from: 'finish',
      ways: [],
    } as const;
    await q.stageDone(
      'b1',
      { ...s, ways: [] },
      ['s2'],
      watch({ since: later }),
    );
    const again = new WaysQueue(file);
    await again.load();
    expect(again.watched()).toEqual([
      watch({ brainId: 'b2' }),
      watch({ buildId: 'b9', since: later }),
    ]);
    // In a task of its own that build says nothing.
    await again.done('b1', 'item-7', [], 'person', watch({ taskId: 't2' }));
    expect(again.watched()).toContainEqual(watch({ taskId: 't2' }));
    expect(again.watched()).toHaveLength(2);
  });

  it('keeps that a person said not to learn from it when another task or a look back takes the watch over', async () => {
    const q = new WaysQueue(file);
    await q.watchGiven(watch(), () => false);
    await q.dontLearn('b1', 'item-7', 't1');
    await q.watchGiven(watch({ taskId: 't2' }), () => false);
    expect(q.watched()).toEqual([watch({ taskId: 't2', unasked: true })]);
    await q.done('b1', 'item-7', [], 'person', watch({ taskId: 't3' }));
    expect(q.watched()).toEqual([watch({ taskId: 't3', unasked: true })]);
    // A person asked for it after all.
    await q.add(work({ work: 'item-7', from: 'finish' }));
    await q.done('b1', 'item-7', ['s1'], 'person', watch({ taskId: 't3' }));
    expect(q.watched()).toEqual([watch({ taskId: 't3' })]);
  });

  it('stops only for the watch that was read', async () => {
    const q = new WaysQueue(file);
    await q.done('b1', 'item-7', [], 'person', watch());
    await q.unwatch(watch({ since: '2026-12-01T12:00:00.000Z' }));
    expect(q.isWatched(watch())).toBe(true);
    await q.unwatch(watch());
    expect(q.watched()).toEqual([]);
  });

  it('is none in a file from before, whose waiting work stays', async () => {
    const old = { format: 1, pending: [{ ...work(), failures: 0 }] };
    for (const more of [{}, { watched: [{ brainId: 'b1' }] }]) {
      const text = { ...old, givenUp: [], read: {}, staged: {}, ...more };
      await fs.writeFile(file, JSON.stringify(text));
      const q = new WaysQueue(file);
      await q.load();
      expect(q.watched()).toEqual([]);
      expect(q.pending()).toEqual([work()]);
    }
  });

  it('joined work names the task it was done in last', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.add(work({ taskId: 't1', buildId: 'b9' }));
    await q.add(work({ taskId: 't1' }));
    expect(q.pending()).toMatchObject([{ taskId: 't1', buildId: 'b9' }]);
    await q.add(work({ taskId: 't2' }));
    expect(q.pending()[0].taskId).toBe('t2');
    expect(q.pending()[0].buildId).toBeUndefined();
  });
});

describe('WaysQueue', () => {
  it('joins the sessions of the same work, and a finished task stays finished', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.add(
      work({
        title: 'Fix the CSV import',
        from: 'finish',
        sessions: [
          { agent: 'claude', id: 's1' },
          { agent: 'opencode', id: 's2' },
        ],
        repoIds: ['r2'],
      }),
    );
    await q.add(work({ sessions: [] }));
    await q.add(work({ brainId: 'b2' }));
    expect(q.pending('b1')).toEqual([
      work({
        from: 'finish',
        sessions: [
          { agent: 'claude', id: 's1' },
          { agent: 'opencode', id: 's2' },
        ],
        repoIds: ['r1', 'r2'],
      }),
    ]);
    expect(q.pending()).toHaveLength(2);
  });

  it('joins the ways the same work was given, the newer number of steps first', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.add(work({ given: [{ page: 'a', steps: 1 }] }));
    await q.add(
      work({
        given: [
          { page: 'a', steps: 2 },
          { page: 'b', steps: 3 },
        ],
      }),
    );
    await q.add(work());
    expect(q.pending('b1')[0].given).toEqual([
      { page: 'a', steps: 2 },
      { page: 'b', steps: 3 },
    ]);
  });

  it("keeps a bot's sessions apart from a person's of the same work", async () => {
    const q = new WaysQueue(file);
    const bots = work({
      by: 'bot',
      from: 'finish',
      sessions: [{ agent: 'claude', id: 'bot1' }],
    });
    await q.add(bots);
    // The training still reads what the person did there.
    expect(q.unread('b1', [work()])).toEqual([work()]);
    await q.add(work());
    expect(q.pending('b1')).toEqual([bots, work()]);
    await q.done('b1', 'item-7', ['s1']);
    expect(q.pending('b1')).toEqual([bots]);
    await q.add(work());
    await q.failed('b1', 'item-7', 'bot');
    await q.failed('b1', 'item-7', 'bot');
    expect(q.pending('b1')).toEqual([work()]);
    expect(q.givenUp('b1')).toEqual([bots]);
    await q.add(bots);
    await q.done('b1', 'item-7', ['bot1'], 'bot');
    expect(q.pending('b1')).toEqual([work()]);
  });

  it('reads a file from before a work knew what it was given', async () => {
    const old = work();
    await fs.writeFile(
      file,
      JSON.stringify({
        format: 1,
        pending: [{ ...old, failures: 0 }],
        givenUp: [],
        read: {},
        staged: {},
      }),
    );
    const q = new WaysQueue(file);
    await q.load();
    expect(q.pending('b1')).toEqual([old]);
  });

  it('survives a new instance on the same file, also when that one writes first', async () => {
    const q = new WaysQueue(file);
    await Promise.all([q.add(work()), q.add(work({ work: 'item-8' }))]);
    const next = new WaysQueue(file);
    await next.add(work({ work: 'item-9' }));
    expect(next.pending('b1').map((w) => w.work)).toEqual([
      'item-7',
      'item-8',
      'item-9',
    ]);
    const read = new WaysQueue(file);
    await read.load();
    expect(read.pending('b1')).toHaveLength(3);
  });

  it('done takes out the sessions that were read and keeps one added meanwhile', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.add(work({ sessions: [{ agent: 'claude', id: 's2' }] }));
    await q.done('b1', 'item-7', ['s1']);
    expect(q.pending('b1')[0].sessions).toEqual([
      { agent: 'claude', id: 's2' },
    ]);
    await q.done('b1', 'item-7', ['s2']);
    expect(q.pending('b1')).toEqual([]);
    expect(q.wasRead('b1', 's1')).toBe(true);
    expect(q.wasRead('b1', 's2')).toBe(true);
    expect(q.wasRead('b1', 's3')).toBe(false);
    expect(q.wasRead('b2', 's1')).toBe(false);
  });

  it('gives each waiting way an id of its own, and takes out the ones that were judged', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.stageDone(
      'b1',
      { work: 'item-7', title: 'One', from: 'training', ways: [way, way] },
      ['s1'],
    );
    // One write: it never waits for a look and to be read again at once.
    expect(q.pending('b1')).toEqual([]);
    expect(q.wasRead('b1', 's1')).toBe(true);
    await q.stageDone(
      'b1',
      { work: 'item-8', title: 'Two', from: 'training', ways: [way] },
      [],
    );
    await q.stageDone(
      'b1',
      { work: 'item-9', title: 'None', from: 'training', ways: [] },
      [],
    );
    expect(q.staged('b1')).toHaveLength(2);
    const [one, two] = q.staged('b1');
    const ids = [...one.ways, ...two.ways].map((w) => w.id);
    expect(new Set([...ids, one.id, two.id]).size).toBe(5);
    expect(q.staged('b2')).toEqual([]);
    await q.clearStaged('b1', [ids[0], two.id]);
    expect(q.staged('b1')).toEqual([{ ...one, ways: [one.ways[1]] }]);
    await q.clearStaged('b1', [ids[1]]);
    expect(q.staged('b1')).toEqual([]);
  });

  it('gives work up after two failures, unread, until it is asked for again', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.failed('b1', 'item-7');
    expect(q.pending('b1')).toEqual([work()]);
    // Asked for again as it is: the count stays, also over a restart.
    await q.add(work());
    const next = new WaysQueue(file);
    await next.failed('b1', 'item-7');
    expect(next.pending()).toEqual([]);
    expect(next.givenUp('b1')).toEqual([work()]);
    expect(next.givenUp('b2')).toEqual([]);
    expect(next.wasRead('b1', 's1')).toBe(false);
    await next.failed('b1', 'item-7');
    await next.add(work());
    expect(next.givenUp('b1')).toEqual([]);
    await next.failed('b1', 'item-7');
    expect(next.pending('b1')).toHaveLength(1);
    // A session it had not tried yet gets its own two tries.
    await next.add(work({ sessions: [{ agent: 'claude', id: 's2' }] }));
    await next.failed('b1', 'item-7');
    expect(next.pending('b1')).toHaveLength(1);
  });

  it('given-up work that is finished later keeps its earlier sessions and gets two new tries', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.failed('b1', 'item-7');
    await q.failed('b1', 'item-7');
    await q.add(
      work({
        from: 'finish',
        sessions: [{ agent: 'claude', id: 's2' }],
        repoIds: ['r2'],
      }),
    );
    expect(q.givenUp('b1')).toEqual([]);
    expect(q.pending('b1')).toEqual([
      work({
        from: 'finish',
        sessions: [
          { agent: 'claude', id: 's1' },
          { agent: 'claude', id: 's2' },
        ],
        repoIds: ['r1', 'r2'],
      }),
    ]);
    await q.failed('b1', 'item-7');
    expect(q.pending('b1')).toHaveLength(1);
  });

  it('reads staged ways of another shape as none, and keeps the rest of the file', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.done('b1', 'item-1', ['s9']);
    const saved = JSON.parse(await fs.readFile(file, 'utf8')) as object;
    const old = { id: 'w', known: null, when: 'W', do: 'D' };
    await fs.writeFile(
      file,
      JSON.stringify({
        ...saved,
        staged: {
          b1: [{ id: 's', work: 'item-1', title: 'One', ways: [old] }],
        },
      }),
    );
    const next = new WaysQueue(file);
    await next.load();
    expect(next.staged('b1')).toEqual([]);
    expect(next.pending('b1')).toEqual([work()]);
    expect(next.wasRead('b1', 's9')).toBe(true);
    expect(await fs.readdir(dir)).toEqual(['ways.json']);
  });

  it('reads a staged way that still has a title of its own, without it', async () => {
    const saved = { id: 'w', ...way, title: 'Small steps' };
    await fs.writeFile(
      file,
      JSON.stringify({
        format: 1,
        pending: [],
        givenUp: [],
        read: {},
        staged: {
          b1: [
            {
              id: 's',
              work: 'item-1',
              title: 'One',
              from: 'finish',
              ways: [saved],
            },
          ],
        },
      }),
    );
    const q = new WaysQueue(file);
    await q.load();
    expect(q.staged('b1')[0].ways).toEqual([{ id: 'w', ...way }]);
  });

  it('takes out what only repeats a way that was left out, and points the rest at the page', async () => {
    const q = new WaysQueue(file);
    const stage = async (known: string | null) => {
      await q.stageDone(
        'b1',
        {
          work: 'item-7',
          title: 'One',
          from: 'finish',
          ways: [{ ...way, known, steps: known === null ? way.steps : [] }],
        },
        [],
      );
      return q.staged('b1').at(-1)!.ways[0].id;
    };
    const kept = await stage(null);
    const left = await stage(null);
    const again = await stage(stagedKey(kept));
    await stage(stagedKey(await stage(stagedKey(left))));
    const page = 'wiki/way-small-steps.md';
    await q.clearStaged('b1', [kept, left], new Map([[stagedKey(kept), page]]));
    expect(q.staged('b1').flatMap((s) => s.ways)).toMatchObject([
      { id: again, known: page },
    ]);
    expect(q.becamePage(stagedKey(kept))).toBe(page);
    expect(q.becamePage(stagedKey(left))).toBeUndefined();
  });

  it('moves a file it cannot read aside and starts empty', async () => {
    await fs.writeFile(file, '{"nope');
    const q = new WaysQueue(file);
    await q.load();
    expect(q.pending()).toEqual([]);
    expect((await fs.readdir(dir))[0]).toMatch(/^ways\.json\.corrupt-/);
    await q.add(work());
    expect(q.pending()).toHaveLength(1);
  });
});

describe('the reviews that wait', () => {
  const review = (over: Partial<ReviewWork> = {}): ReviewWork => ({
    brainId: 'b1',
    work: 'item-7',
    title: 'Fix the import',
    taskId: 't1',
    buildId: null,
    by: 'person',
    since: '2026-12-24T12:00:00.000Z',
    ...over,
  });
  const watched: Watched = {
    brainId: 'b1',
    work: 'item-7',
    taskId: 't1',
    buildId: null,
    since: '2026-12-24T12:00:00.000Z',
  };
  const withOne = async () => {
    const q = new WaysQueue(file);
    await q.unwatch(watched, review());
    return q;
  };

  it('are put there in the write that ends the watch, once per work, over a restart', async () => {
    const q = new WaysQueue(file);
    await q.done('b1', 'item-7', [], 'person', watched);
    await q.unwatch(watched, review());
    await q.unwatch(watched, review({ title: 'Again' }));
    await q.unwatch({ ...watched, brainId: 'b2' }, review({ brainId: 'b2' }));
    const next = new WaysQueue(file);
    await next.load();
    expect(next.watched()).toEqual([]);
    expect(next.reviews('b1')).toEqual([review()]);
    expect(next.reviews()).toHaveLength(2);
  });

  it('are let go of after three failed reads, or two failed jobs', async () => {
    const q = await withOne();
    await q.reviewUnread('b1', 'item-7');
    await q.reviewUnread('b1', 'item-7');
    expect(q.reviews()).toEqual([review()]);
    await q.reviewUnread('b1', 'item-7');
    expect(q.reviews()).toEqual([]);
    await q.unwatch(watched, review());
    await q.reviewUnread('b1', 'item-7');
    await q.reviewFailed('b1', 'item-7');
    expect(q.reviews()).toHaveLength(1);
    await q.reviewFailed('b1', 'item-7');
    expect(q.reviews()).toEqual([]);
  });

  it('leave with what they showed in one write, and leave the work’s sessions alone', async () => {
    const q = await withOne();
    await q.add(work());
    await q.reviewDone('b1', 'item-7', {
      title: 'Fix the import',
      ways: [way],
    });
    expect(q.reviews()).toEqual([]);
    expect(q.pending()).toEqual([work()]);
    expect(q.staged('b1')).toMatchObject([
      { work: 'item-7', title: 'Fix the import', from: 'review', ways: [way] },
    ]);
    await q.reviewDone('b1', 'item-7');
    expect(q.staged('b1')).toHaveLength(1);
  });

  it('are dropped with the watched work of a brain that is gone', async () => {
    const q = await withOne();
    await q.done('b1', 'item-8', [], 'person', { ...watched, work: 'item-8' });
    const gone = { ...watched, brainId: 'gone' };
    await q.unwatch(gone, review({ brainId: 'gone' }));
    await q.done('gone', 'item-8', [], 'person', { ...gone, work: 'item-8' });
    await q.dropUnknown((id) => id === 'b1');
    const next = new WaysQueue(file);
    await next.load();
    expect(next.reviews()).toEqual([review()]);
    expect(next.watched()).toEqual([{ ...watched, work: 'item-8' }]);
  });

  it('are none in a file from before, whose other parts stay', async () => {
    const staged = [
      {
        id: 's',
        work: 'w',
        title: 'One',
        from: 'finish',
        ways: [{ id: 'w', ...way }],
      },
    ];
    await fs.writeFile(
      file,
      JSON.stringify({
        format: 1,
        pending: [{ ...work(), failures: 0 }],
        givenUp: [],
        read: {},
        staged: { b1: staged },
        watched: [watched],
      }),
    );
    const q = new WaysQueue(file);
    await q.load();
    expect(q.reviews()).toEqual([]);
    expect(q.pending()).toEqual([work()]);
    expect(q.staged('b1')).toEqual(staged);
    expect(q.watched()).toEqual([watched]);
  });
});

describe('the proposals of the weekly look', () => {
  const [A, B, C] = ['a', 'b', 'c'].map((x) => `wiki/way-${x}.md`);
  const merge = (keep: string, ...drop: string[]) => ({
    known: keep,
    when: 'it is kept',
    steps: [],
    ends: '',
    merge: { keep, drop },
  });
  const sharper = (page: string, when: string) => ({
    ...way,
    known: page,
    when,
  });
  const WEEK = { work: 'reflect-2026-w52', title: 'The weekly look' };

  it('wait under one entry per week, each once', async () => {
    const q = new WaysQueue(file);
    expect(
      await q.stageReflect('b1', {
        ...WEEK,
        ways: [merge(A, B, C), sharper(A, 'It is late.')],
      }),
    ).toBe(2);
    const first = structuredClone(q.staged('b1'));
    expect(first).toMatchObject([{ ...WEEK, from: 'reflect' }]);
    // The same again, said a little otherwise, and one more.
    expect(
      await q.stageReflect('b1', {
        ...WEEK,
        ways: [
          merge(A, C, B),
          sharper(A, 'it is  late'),
          sharper(A, 'it is lost'),
        ],
      }),
    ).toBe(1);
    const [entry, ...others] = q.staged('b1');
    expect(others).toEqual([]);
    expect(entry.id).toBe(first[0].id);
    expect(entry.ways.slice(0, 2)).toEqual(first[0].ways);
    expect(entry.ways[2]).toMatchObject({ known: A, when: 'it is lost' });
    // Over a restart, and in the next week.
    const next = new WaysQueue(file);
    const later = { ...WEEK, work: 'reflect-2026-w53' };
    expect(
      await next.stageReflect('b1', { ...later, ways: [merge(A, B, C)] }),
    ).toBe(0);
    expect(next.staged('b1')).toHaveLength(1);
    expect(
      await next.stageReflect('b1', { ...later, ways: [merge(A, B)] }),
    ).toBe(1);
    expect(next.staged('b1').map((s) => s.work)).toEqual([
      WEEK.work,
      later.work,
    ]);
  });

  it('are never put aside again once a person left them out, over a restart too', async () => {
    const q = new WaysQueue(file);
    const all = [
      merge(A, B, C),
      merge(B, C),
      sharper(A, 'it is late'),
      sharper(B, 'it is late'),
    ];
    await q.stageReflect('b1', { ...WEEK, ways: all });
    const ids = q.staged('b1')[0].ways.map((w) => w.id);
    // The first and the third left out, the others taken.
    await q.clearStaged('b1', ids, new Map(), [ids[0], ids[2]]);
    const next = new WaysQueue(file);
    const later = { ...WEEK, work: 'reflect-2026-w53' };
    expect(
      await next.stageReflect('b1', {
        ...later,
        ways: [merge(A, C, B), sharper(A, 'It is late.'), ...all],
      }),
    ).toBe(2);
    expect(next.staged('b1')[0].ways).toMatchObject([all[1], all[3]]);
    // Another brain's are its own.
    expect(await next.stageReflect('b2', { ...later, ways: all })).toBe(4);
  });

  it('remembers the 200 newest that were left out', async () => {
    const q = new WaysQueue(file);
    const many = Array.from({ length: 201 }, (_, i) => sharper(A, `case ${i}`));
    await q.stageReflect('b1', { ...WEEK, ways: many });
    const ids = q.staged('b1')[0].ways.map((w) => w.id);
    await q.clearStaged('b1', ids, new Map(), ids);
    expect(await q.stageReflect('b1', { ...WEEK, ways: many })).toBe(1);
    expect(q.staged('b1')[0].ways).toMatchObject([{ when: 'case 0' }]);
  });

  it('remembers nothing of what sessions showed', async () => {
    const q = new WaysQueue(file);
    const change = sharper(A, 'it is late');
    await q.stageDone(
      'b1',
      { work: 'w1', title: 'One', from: 'finish', ways: [change] },
      [],
    );
    const ids = q.staged('b1')[0].ways.map((w) => w.id);
    await q.clearStaged('b1', ids, new Map(), ids);
    expect(await q.stageReflect('b1', { ...WEEK, ways: [change] })).toBe(1);
  });

  it('are not the same as a way seen again, and leave what else waits alone', async () => {
    const q = new WaysQueue(file);
    await q.stageDone(
      'b1',
      {
        work: 'w1',
        title: 'One',
        from: 'finish',
        ways: [{ ...sharper(A, 'it is late'), steps: [] }],
      },
      [],
    );
    const before = structuredClone(q.staged('b1'));
    expect(
      await q.stageReflect('b1', { ...WEEK, ways: [sharper(A, 'it is late')] }),
    ).toBe(1);
    expect(q.staged('b1')[0]).toEqual(before[0]);
    expect(await q.stageReflect('b1', { ...WEEK, ways: [] })).toBe(0);
    expect(q.staged('b1')).toHaveLength(2);
  });
});

describe('the new ways a person left out', () => {
  /** Stages these and leaves them out. */
  const leaveOut = async (
    q: WaysQueue,
    ways: Parameters<WaysQueue['stageDone']>[1]['ways'],
    brainId = 'b1',
  ) => {
    const s = { work: 'w1', title: 'One', from: 'finish' as const, ways };
    await q.stageDone(brainId, s, []);
    const ids = q.staged(brainId).flatMap((x) => x.ways.map((w) => w.id));
    await q.clearStaged(brainId, ids, new Map(), ids);
  };
  const saying = (when: string) => ({ ...way, when });

  it('are remembered by their when, per brain, over a restart', async () => {
    const q = new WaysQueue(file);
    expect(q.notWanted('b1')).toEqual([]);
    await leaveOut(q, [saying('it is late'), saying('it is lost')]);
    await leaveOut(q, [saying('it is odd')], 'b2');
    const next = new WaysQueue(file);
    await next.load();
    expect(next.notWanted('b1')).toEqual(['it is late', 'it is lost']);
    expect(next.notWanted('b2')).toEqual(['it is odd']);
  });

  it('are the 10 newest, each once', async () => {
    const q = new WaysQueue(file);
    const many = Array.from({ length: 10 }, (_, i) => `case ${i}`);
    await leaveOut(q, many.map(saying));
    expect(q.notWanted('b1')).toEqual(many);
    // Left out again it is the newest.
    await leaveOut(q, [saying('When  Case 0.')]);
    expect(q.notWanted('b1')).toEqual([...many.slice(1), 'When  Case 0.']);
    await leaveOut(q, [saying('case 10')]);
    expect(q.notWanted('b1')).toEqual([
      ...many.slice(2),
      'When  Case 0.',
      'case 10',
    ]);
  });

  it('are neither a change, a sighting nor a merge, nor what was only taken off the list', async () => {
    const q = new WaysQueue(file);
    const A = 'wiki/way-a.md';
    const merge = { keep: A, drop: ['wiki/way-b.md'] };
    await leaveOut(q, [
      { ...way, known: A },
      { ...way, known: A, steps: [] },
      { ...way, known: A, steps: [], merge },
    ]);
    await q.stageDone(
      'b1',
      { work: 'w2', title: 'Two', from: 'finish', ways: [way] },
      [],
    );
    await q.clearStaged('b1', [q.staged('b1')[0].ways[0].id]);
    expect(q.staged('b1')).toEqual([]);
    expect(q.notWanted('b1')).toEqual([]);
  });

  it('are forgotten when a way for the same situation goes in, or when a person says so', async () => {
    const q = new WaysQueue(file);
    await leaveOut(q, ['it is late', 'it is lost', 'it is odd'].map(saying));
    await leaveOut(q, [saying('it is odd')], 'b2');
    await q.clearStaged('b1', [], new Map(), [], ['When it is  Lost.']);
    expect(q.notWanted('b1')).toEqual(['it is late', 'it is odd']);
    await q.forgetNotWanted('b1');
    expect(q.notWanted('b1')).toEqual([]);
    expect(q.notWanted('b2')).toEqual(['it is odd']);
  });

  it('are none in a file from before, or when they cannot be read; the rest stays', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    const { notWanted, ...before } = JSON.parse(
      await fs.readFile(file, 'utf8'),
    );
    expect(notWanted).toEqual({});
    for (const old of [before, { ...before, notWanted: 'x' }]) {
      await fs.writeFile(file, JSON.stringify(old));
      const next = new WaysQueue(file);
      await next.load();
      expect(next.notWanted('b1')).toEqual([]);
      expect(next.pending()).toHaveLength(1);
    }
  });
});

describe("an agent's own routes", () => {
  const ANYBODY = ['person', 'bot'] as const;
  const WATCH: Watched = {
    brainId: 'b1',
    work: 'item-7',
    taskId: 't1',
    buildId: null,
    since: '2026-12-01T09:00:00.000Z',
  };
  const own = (when = way.when) => ({ ...way, when, own: true as const });
  const hold = (
    q: WaysQueue,
    ways = [own()],
    watch = WATCH,
    by: 'person' | 'bot' = 'person',
  ) =>
    q.done(watch.brainId, watch.work, ['s1'], by, watch, {
      title: 'Fix the import',
      from: 'finish',
      ways,
    });
  const waits = (q: WaysQueue) => q.staged('b1').flatMap((s) => s.ways);

  it('is held out of the look, over a restart, until its work ended good', async () => {
    await hold(new WaysQueue(file));
    const q = new WaysQueue(file);
    await q.load();
    expect(q.staged('b1')).toEqual([]);
    expect(q.heldBy(WATCH)).toBe('person');
    expect(await q.unwatch(WATCH, null, ANYBODY)).toBe(true);
    expect(q.staged('b1')).toMatchObject([
      {
        work: 'item-7',
        title: 'Fix the import',
        from: 'finish',
        ways: [{ own: true, when: way.when, id: expect.any(String) }],
      },
    ]);
    expect(q.heldBy(WATCH)).toBeNull();
    // And that over a restart too.
    const again = new WaysQueue(file);
    await again.load();
    expect(waits(again)).toMatchObject([{ own: true }]);
  });

  it('is gone when its work ended otherwise or is let go of, and stays while it is watched anew', async () => {
    const q = new WaysQueue(file);
    await hold(q);
    const anew = { ...WATCH, since: '2026-12-02T09:00:00.000Z' };
    await q.done('b1', 'item-7', ['s2'], 'person', anew);
    expect(await q.unwatch(WATCH, null, ANYBODY)).toBe(false);
    expect(q.heldBy(anew)).toBe('person');
    expect(await q.unwatch(anew)).toBe(false);
    expect(q.heldBy(anew)).toBeNull();
    expect(q.staged('b1')).toEqual([]);
    expect(await fs.readFile(file, 'utf8')).not.toContain(way.when);
  });

  it('goes with its task: another one on the same work does not tell how it ended', async () => {
    const q = new WaysQueue(file);
    await hold(q);
    const second = { ...WATCH, taskId: 't2' };
    await q.watchGiven(second, () => false);
    expect(q.heldBy(second)).toBeNull();
    expect(await q.unwatch(second, null, ANYBODY)).toBe(false);
    expect(waits(q)).toEqual([]);
    expect(await fs.readFile(file, 'utf8')).not.toContain(way.when);
  });

  it("is a bot's when one of them is, and each situation is held once", async () => {
    const q = new WaysQueue(file);
    await hold(q);
    await hold(q, [own('a change is large'), own('It is slow')], WATCH, 'bot');
    expect(q.heldBy(WATCH)).toBe('bot');
    await q.unwatch(WATCH, null, ANYBODY);
    // Each says whose agent took it.
    expect(waits(q).map((w) => [w.when, w.ownBy])).toEqual([
      [way.when, 'person'],
      ['It is slow', 'bot'],
    ]);
  });

  it("lets go of a bot's when only those of a person may be shown", async () => {
    const q = new WaysQueue(file);
    await hold(q);
    await hold(q, [own('It is slow')], WATCH, 'bot');
    expect(await q.unwatch(WATCH, null, ['person'])).toBe(true);
    expect(waits(q).map((w) => w.when)).toEqual([way.when]);
    expect(q.heldBy(WATCH)).toBeNull();
  });

  it('keeps the newest merge that said what became of them, by the task, over a restart', async () => {
    const q = new WaysQueue(file);
    const M1 = '2026-12-02T12:00:00.000Z';
    // Nothing was held: no merge was used.
    await q.done('b1', 'item-7', ['s1'], 'person', WATCH);
    await q.unwatch(WATCH, null, ANYBODY, M1);
    expect(q.usedMerge(WATCH)).toBeNull();
    await hold(q);
    await q.unwatch(WATCH, null, ANYBODY, M1);
    await hold(q);
    // Dropped, by an older one.
    await q.unwatch(WATCH, null, [], '2026-12-01T12:00:00.000Z');
    const next = new WaysQueue(file);
    await next.load();
    expect(next.usedMerge(WATCH)).toBe(M1);
    // Its branch was renamed since.
    expect(next.usedMerge({ ...WATCH, work: 'branch-new' })).toBe(M1);
    expect(next.usedMerge({ ...WATCH, taskId: 't2' })).toBeNull();
    expect(next.usedMerge({ ...WATCH, brainId: 'b2' })).toBeNull();
  });

  it('is not shown for a situation a person left out meanwhile', async () => {
    const q = new WaysQueue(file);
    await hold(q);
    await q.stageDone(
      'b1',
      { work: 'x', title: 'x', from: 'finish', ways: [way] },
      [],
    );
    const [id] = waits(q).map((w) => w.id);
    await q.clearStaged('b1', [id], new Map(), [id]);
    expect(await q.unwatch(WATCH, null, ANYBODY)).toBe(false);
    expect(q.staged('b1')).toEqual([]);
  });

  it('is not kept of work a person said not to learn from, before or after, until they say yes', async () => {
    const q = new WaysQueue(file);
    await hold(q);
    // Its branch was renamed since.
    await q.dontLearn('b1', 'branch-new', 't1');
    expect(q.heldBy(WATCH)).toBeNull();
    const after = new WaysQueue(file);
    await after.load();
    expect(after.mayHold(WATCH)).toBe(false);
    await hold(after);
    expect(after.heldBy(WATCH)).toBeNull();
    // A bot's own sessions are no yes.
    await after.add(work({ from: 'finish', by: 'bot', taskId: 't1' }));
    expect(after.mayHold(WATCH)).toBe(false);
    await after.add(work({ from: 'finish', taskId: 't1' }));
    expect(after.mayHold(WATCH)).toBe(true);
  });

  it('goes with its brain, and when nothing watches its work any more', async () => {
    const q = new WaysQueue(file);
    await hold(q);
    await hold(q, [own()], { ...WATCH, work: 'item-8' });
    await q.dropUnknown(() => true);
    expect(q.heldBy(WATCH)).toBe('person');
    const f = JSON.parse(await fs.readFile(file, 'utf8'));
    f.watched = f.watched.slice(0, 1);
    await fs.writeFile(file, JSON.stringify(f));
    const next = new WaysQueue(file);
    await next.dropUnknown(() => true);
    expect(next.heldBy(WATCH)).toBe('person');
    expect(next.heldBy({ ...WATCH, work: 'item-8' })).toBeNull();
    await next.dropUnknown(() => false);
    expect(next.heldBy(WATCH)).toBeNull();
  });
});

describe('what a finished task taught', () => {
  const of = (over: Partial<WorkToLearn> = {}) =>
    work({ from: 'finish', taskId: 't1', ...over });
  const seenAgain = { known: 'wiki/way-x.md', when: '', steps: [], ends: '' };
  const watch: Watched = {
    brainId: 'b1',
    work: 'item-7',
    taskId: 't1',
    buildId: null,
    since: '2026-12-01T09:00:00.000Z',
  };
  const states = (q: WaysQueue) =>
    q.taught('b1', 't1')?.found.map((x) => [x.kind, x.state]);
  const ids = (q: WaysQueue) =>
    q.staged('b1').flatMap((s) => s.ways.map((w) => w.id));

  it('is known by its task, over a restart, and says what became of each', async () => {
    const q = new WaysQueue(file);
    await q.add(of());
    expect(q.taught('b1', 't1')).toBeNull();
    await q.stageDone(
      'b1',
      {
        work: 'item-7',
        title: 'x',
        from: 'finish',
        ways: [way, { ...way, when: 'B' }, seenAgain],
      },
      ['s1'],
    );
    await q.foundFacts('b1', 't1', ['f1']);
    // One that was only seen again is nothing new.
    expect(states(q)).toEqual([
      ['way', 'open'],
      ['way', 'open'],
      ['fact', 'open'],
    ]);
    const [a, b, c] = ids(q);
    await q.clearStaged('b1', [a, b, c], new Map(), [b], [], [a, c]);
    await q.settled('b1', ['f1'], true);
    const next = new WaysQueue(file);
    await next.load();
    expect(states(next)).toEqual([
      ['way', 'in'],
      ['way', 'gone'],
      ['fact', 'in'],
    ]);
    expect(next.taught('b1', 't2')).toBeNull();
    expect(next.taught('b2', 't1')).toBeNull();
    // Nothing of what was found or said is in it.
    expect(JSON.stringify(next.taught('b1', 't1'))).not.toContain('large');
  });

  it('is there when nothing was found, and adds up when the task is done again', async () => {
    const q = new WaysQueue(file);
    await q.add(of());
    await q.done('b1', 'item-7', ['s1']);
    expect(states(q)).toEqual([]);
    await q.add(of({ sessions: [{ agent: 'claude', id: 's2' }] }));
    await q.stageDone(
      'b1',
      { work: 'item-7', title: 'x', from: 'finish', ways: [way] },
      ['s2'],
    );
    expect(states(q)).toEqual([['way', 'open']]);
  });

  it('is not kept of the training', async () => {
    const q = new WaysQueue(file);
    await q.add(work());
    await q.done('b1', 'item-7', ['s1']);
    expect(q.taught('b1', 't1')).toBeNull();
  });

  it('knows what is held until the work is accepted, and what it became', async () => {
    const q = new WaysQueue(file);
    await q.add(of());
    await q.done('b1', 'item-7', ['s1'], 'person', watch, {
      title: 'x',
      from: 'finish',
      ways: [{ ...way, own: true }],
    });
    expect(q.heldFor('b1', 't1')).toBe(1);
    expect(q.heldFor('b1', 't2')).toBe(0);
    await q.unwatch(watch, null, ['person']);
    expect(q.heldFor('b1', 't1')).toBe(0);
    expect(states(q)).toEqual([['way', 'open']]);
  });

  it('goes to the task that was read, also when another on the item was finished meanwhile', async () => {
    const q = new WaysQueue(file);
    const what = { work: 'item-7', title: 'x', from: 'finish' as const };
    await q.add(of());
    await q.add(
      of({ taskId: 't2', sessions: [{ agent: 'claude', id: 's2' }] }),
    );
    await q.stageDone('b1', { ...what, ways: [way], taskId: 't1' }, ['s1']);
    expect(states(q)).toEqual([['way', 'open']]);
    expect(q.taught('b1', 't2')).toBeNull();
    await q.done('b1', 'item-7', ['s2'], 'person', null, null, 't2');
    expect(q.taught('b1', 't2')?.found).toEqual([]);
    expect(states(q)).toEqual([['way', 'open']]);
  });

  it('has what its review taught too', async () => {
    const q = new WaysQueue(file);
    await q.add(of());
    await q.done('b1', 'item-7', ['s1'], 'person', watch);
    await q.unwatch(watch, {
      brainId: 'b1',
      work: 'item-7',
      title: 'x',
      taskId: 't1',
      buildId: null,
      by: 'person',
      since: watch.since,
    });
    await q.reviewDone('b1', 'item-7', { title: 'x', ways: [way] });
    expect(states(q)).toEqual([['way', 'open']]);
  });

  it('is none in a file that has it in a way this Shellie cannot read', async () => {
    const q = new WaysQueue(file);
    await q.add(of());
    await fs.writeFile(
      file,
      JSON.stringify({
        ...(JSON.parse(await fs.readFile(file, 'utf8')) as object),
        taught: 'x',
      }),
    );
    const next = new WaysQueue(file);
    await next.load();
    expect(next.taught('b1', 't1')).toBeNull();
    expect(next.pending()).toHaveLength(1);
  });
});

describe('sessions of an agent only a newer Shellie knows', () => {
  it('leaves them out and keeps the rest of the file', async () => {
    const theirs = { agent: 'x', id: 's2' };
    await fs.writeFile(
      file,
      JSON.stringify({
        format: 1,
        pending: [
          {
            ...work({ sessions: [{ agent: 'claude', id: 's1' }] }),
            sessions: [{ agent: 'claude', id: 's1' }, theirs],
            failures: 0,
          },
          // Nothing of this one can be read here: there is nothing to run.
          { ...work({ work: 'item-8' }), sessions: [theirs], failures: 0 },
        ],
        givenUp: [{ ...work({ work: 'item-9' }), sessions: [theirs] }],
        read: { b1: ['s0'] },
        staged: {},
      }),
    );
    const q = new WaysQueue(file);
    await q.load();
    expect(q.pending().map((w) => [w.work, w.sessions])).toEqual([
      ['item-7', [{ agent: 'claude', id: 's1' }]],
    ]);
    expect(q.givenUp('b1')).toEqual([]);
    expect(await fs.readdir(dir)).toEqual(['ways.json']);
  });
});
