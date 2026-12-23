import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Build } from '../../shared/botBuild';
import type { ImplementResult } from '../../shared/botImplement';
import { nth, type BotOnItem, type BotWish } from '../../shared/botStart';
import { aBuild } from '../test-helpers/build';
import { BotStore, type BotRun } from './BotStore';
import type { Bots } from './startBots';
import { createStartHandlers } from './startHandlers';

const AT = '2026-12-05T10:00:00.000Z';
const said = (over: Partial<ImplementResult>): ImplementResult => ({
  result: 'clear',
  criteria: [],
  repositories: [],
  approach: null,
  questions: [],
  round: 0,
  asked: false,
  ...over,
});

describe.each([null, 'web'])('the row of an item, in repository %s', (repo) => {
  let dir: string;
  let store: BotStore;
  let line: ReturnType<Bots['line']>;
  let running: ReturnType<Bots['running']>;
  let builds: Build[];
  let told: BotOnItem[][];
  let api: ReturnType<typeof createStartHandlers>;
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-start-'));
    store = new BotStore(dir, () => Date.parse(AT));
    await store.load();
    line = [];
    running = null;
    builds = [];
    told = [];
    api = createStartHandlers({
      store,
      bots: () =>
        ({
          line: () => line,
          running: () => running,
          lane: { all: () => builds },
        }) as unknown as Bots,
      projects: () => ['c1'],
      connectionOf: () => undefined,
      onItems: (items) => told.push(items),
    });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const wish = (over: Partial<BotWish> = {}): BotWish => ({
    id: 'w',
    botId: 'implementer',
    bot: 'Implementer',
    itemId: 7,
    repo,
    title: 'Item',
    at: AT,
    practising: false,
    claim: 'c0c0c0',
    ...over,
  });
  const run = (over: Partial<BotRun> = {}): BotRun => ({
    id: 'r',
    botId: 'implementer',
    botName: 'Implementer',
    kind: 'implementer',
    itemId: 7,
    ...(repo ? { repo } : {}),
    itemTitle: 'Item',
    startedAt: AT,
    endedAt: AT,
    outcome: 'posted',
    reason: null,
    sessionId: null,
    model: 'm',
    tokens: 0,
    eur: 0,
    report: null,
    comment: null,
    notes: [],
    read: [],
    posted: true,
    feedback: null,
    wish: 'w',
    ...over,
  });
  const ended = async (
    r: Partial<BotRun> | null,
    why: string | null = null,
    w: Partial<BotWish> = {},
  ) => {
    await store.addWish('c1', wish(w));
    if (r) await store.start('c1', run(r));
    await store.endWish('c1', 'w', { why, runId: r ? 'r' : null });
    return (await api.handlers['bot:onItems']()).map((i) => [
      i.state,
      `${i.bot} ${i.does}`,
      i.runId,
      i.off,
    ]);
  };
  const row = (state: string, says: string, runId: string | null = 'r') => [
    [state, says, runId, 'row'],
  ];

  it.each<[string, Partial<BotRun>, string, string]>([
    [
      'asked on the item',
      { implement: said({ result: 'asked', asked: true }) },
      'yours',
      'Implementer asked something',
    ],
    [
      'would ask',
      { outcome: 'tried', shadow: true, implement: said({ result: 'asked' }) },
      'yours',
      'Implementer has questions',
    ],
    [
      'clear, not built yet',
      { implement: said({}) },
      'done',
      'Implementer found it clear',
    ],
    [
      'left to a person',
      { implement: said({ result: 'person' }) },
      'failed',
      'Implementer leaves it to you',
    ],
    [
      'failed',
      { outcome: 'failed', reason: 'Signed out' },
      'failed',
      'Implementer could not',
    ],
  ])('%s', async (_name, r, state, says) => {
    expect(await ended(r)).toEqual(row(state, says));
  });

  it('of Triage, posted and practising', async () => {
    const triage = { botId: 'triage', kind: 'triage' } as const;
    const w = { botId: 'triage', bot: 'Triage' };
    expect(await ended(triage, null, w)).toEqual(row('done', 'Triage is done'));
    await store.dropWish('c1', 'w');
    await store.finish('c1', 'r', { outcome: 'tried' });
    await store.addWish('c1', wish(w));
    await store.endWish('c1', 'w', { why: null, runId: 'r' });
    expect(await api.handlers['bot:onItems']()).toMatchObject([
      { state: 'yours', does: 'is done, not posted' },
    ]);
  });

  it('that never ran says why, and one the bot came back to says what came of that', async () => {
    expect(await ended(null, 'The item is closed.')).toEqual(
      row('failed', 'Implementer could not', null),
    );
    expect((await api.handlers['bot:onItems']())[0].why).toBe(
      'The item is closed.',
    );
    await store.start(
      'c1',
      run({
        id: 'later',
        startedAt: '2026-12-05T10:05:00.000Z',
        implement: said({}),
      }),
    );
    expect(await api.handlers['bot:onItems']()).toMatchObject([
      { runId: 'later', does: 'found it clear' },
    ]);
  });

  it('is done when its run is not kept any more', async () => {
    await store.addWish('c1', wish());
    await store.endWish('c1', 'w', { why: null, runId: 'trimmed' });
    expect(await api.handlers['bot:onItems']()).toMatchObject([
      { state: 'done', does: 'is done', runId: null },
    ]);
  });

  it('says why it ended, not what an earlier run of it failed on', async () => {
    await store.addWish('c1', wish({ at: '2026-12-05T09:50:00.000Z' }));
    await store.start(
      'c1',
      run({
        // After the press, and before the start ended for another reason.
        startedAt: '2026-12-05T09:55:00.000Z',
        outcome: 'failed',
        limited: true,
        reason: 'The limit is used up',
      }),
    );
    await store.endWish('c1', 'w', { why: 'The item is closed.', runId: null });
    expect(await api.handlers['bot:onItems']()).toMatchObject([
      { state: 'failed', why: 'The item is closed.' },
    ]);
  });

  it('is setting up while its build has no task, then it is the task’s', async () => {
    builds = [
      aBuild({ runId: 'r', state: 'running', step: 'task', taskId: null }),
    ];
    expect(await ended({ implement: said({}) })).toEqual(
      row('busy', 'Implementer is setting up'),
    );
    builds = [{ ...builds[0], state: 'failed', reason: 'No branch' }];
    expect(await api.handlers['bot:onItems']()).toMatchObject([
      { state: 'failed', why: 'No branch' },
    ]);
    builds = [{ ...builds[0], state: 'running', taskId: 't1' }];
    expect(await api.handlers['bot:onItems']()).toEqual([]);
  });

  it('shows the line with its places, and what runs now; the windows hear it only when it changed', async () => {
    await store.addWish('c1', wish());
    line = [
      { project: 'c1', wish: wish(), why: null },
      { project: 'c1', wish: wish({ id: 'x', itemId: 8 }), why: 'Paused.' },
    ];
    api.changed();
    api.changed();
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject([
      { itemId: 7, repo, does: 'waits, next in line', off: 'queue' },
      { itemId: 8, does: 'waits, 2nd in line', why: 'Paused.' },
    ]);
    line = line.slice(1);
    running = {
      project: 'c1',
      botId: 'implementer',
      itemId: 7,
      repo,
      runId: null,
      wish: 'w',
    };
    api.changed();
    expect(told[1]).toMatchObject([
      { itemId: 7, state: 'busy', does: 'checks it', off: null },
      { itemId: 8, does: 'waits, next in line' },
    ]);
    // A try a person looks at on its own page is no news for the row.
    await store.start('c1', run({ try: true, wish: undefined }));
    running = { ...running, wish: undefined, runId: 'r' };
    expect(await api.handlers['bot:onItems']()).toHaveLength(1);
  });
});

it('counts as people do', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(nth)).toEqual([
    '1st',
    '2nd',
    '3rd',
    '4th',
    '11th',
    '12th',
    '13th',
    '21st',
    '22nd',
    '101st',
    '111th',
  ]);
});
