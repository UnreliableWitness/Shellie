import { newRun } from './run/driver';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AUDIT_LIMIT_DEFAULT } from '../../shared/bots';
import { auditKey } from '../../shared/botAudit';
import { buildKey } from '../../shared/botFix';
import { prKey } from '../../shared/botPr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NO_PRICE,
  botGrant,
  GRANT_BEFORE_BUILDS,
  defaultBots,
  NEW_BOT,
  type BotPage,
  type BotPageRead,
  withoutBot,
  type BotsSettings,
} from '../../shared/bots';
import { placeIds, type BotItem } from '../../shared/botTracker';
import { BotStore, type BotRun } from './BotStore';
import { TrackerError, TrackerRateLimited } from '../trackers/TrackerError';
import { AuditUnreadable } from './audit/AuditStore';
import { BOT_USED_UP } from './ceiling';

import {
  holdOf,
  ITEM_SKIP_MS,
  LOOK_MS,
  nextStep,
  SETUP_BACKOFF_MS,
  shadowDone,
  startBotScheduler,
  TICK_MS,
  type BotFacts,
  type BotSchedulerDeps,
} from './scheduler';
import { WRONG_MODEL, type BotResult } from './run/driver';
import type { TriageJob } from './triage';

const MODEL = 'opencode/glm-5.3';
const bot: BotPage = {
  id: 'triage',
  name: 'Triage',
  kind: 'triage',
  since: '2026-12-01T00:00:00.000Z',
  job: 'Rate it.',
};
const on = (over: Partial<BotsSettings> = {}): BotsSettings => ({
  ...defaultBots(),
  enabled: true,
  model: MODEL,
  testedModel: MODEL,
  accepted: { triage: botGrant('triage') },
  ...over,
});
const facts = (over: Partial<BotFacts> = {}): BotFacts => ({
  settings: on(),
  setup: { failures: 0, lastAt: null, off: null },
  hasBrain: true,
  bots: [bot],
  hold: () => null,
  hasRoom: true,
  agentWorking: false,
  onBattery: false,
  dreamRunning: false,
  botRunning: false,
  now: 0,
  ...over,
});

describe('whether a bot may start', () => {
  it('runs when nothing is in the way', () => {
    expect(nextStep(facts())).toEqual({ run: [bot], held: {} });
  });
  const cases: [string, Partial<BotFacts>][] = [
    ['off', { settings: on({ enabled: false }) }],
    ['switched-off', { setup: { failures: 5, lastAt: null, off: 'why' } }],
    ['paused', { settings: on({ paused: true }) }],
    // A pause for the whole team holds whatever this computer's own pause says.
    ['team-paused', { teamPaused: true }],
    ['team-paused', { teamPaused: true, settings: on({ paused: true }) }],
    ['no-brain', { hasBrain: false }],
    ['no-bot', { bots: [] }],
    ['no-bot', { settings: on({ off: ['triage'] }) }],
    ['needs-tick', { settings: on({ accepted: {} }) }],
    [
      'needs-tick',
      { settings: on({ accepted: { triage: 'triage:comment' } }) },
    ],
    ['limit', { hasRoom: false }],
    // The computer's limit for all projects goes before the project's own.
    ['computer-limit', { computerHasRoom: false }],
    ['computer-limit', { computerHasRoom: false, hasRoom: false }],
    [
      'backing-off',
      {
        setup: { failures: 2, lastAt: new Date(0).toISOString(), off: null },
        now: 59 * 60_000,
      },
    ],
    ['agents-busy', { agentWorking: true }],
    ['battery', { onBattery: true }],
    ['dream-running', { dreamRunning: true }],
    ['running', { botRunning: true }],
  ];
  it.each(cases)('waits: %s', (wait, over) => {
    expect(nextStep(facts(over))).toEqual({ wait, held: {} });
  });
  it('only the bot that waits for a tick waits; the others run', () => {
    const keeper: BotPage = { ...bot, id: 'keeper', kind: 'keeper' };
    expect(nextStep(facts({ bots: [bot, keeper] }))).toEqual({
      run: [bot],
      held: {},
    });
    expect(
      nextStep(
        facts({
          bots: [bot, keeper],
          settings: on({
            accepted: { triage: 'triage:comment', keeper: botGrant('keeper') },
          }),
        }),
      ),
    ).toEqual({ run: [keeper], held: {} });
    // A since moved earlier than the one accepted waits too.
    expect(
      nextStep(
        facts({
          bots: [{ ...bot, since: '2020-01-01T00:00:00.000Z' }, keeper],
          settings: on({
            accepted: {
              triage: botGrant('triage'),
              keeper: botGrant('keeper'),
            },
            acceptedSince: { triage: bot.since },
          }),
        }),
      ),
    ).toEqual({ run: [keeper], held: {} });
  });
  it('the earlier reason wins', () => {
    expect(
      nextStep(facts({ settings: on({ paused: true }), onBattery: true })),
    ).toEqual({ wait: 'paused', held: {} });
  });
  it('when: open ignores working agents, and mainsOnly off ignores the battery', () => {
    expect(
      nextStep(
        facts({
          settings: on({ when: 'open', mainsOnly: false }),
          agentWorking: true,
          onBattery: true,
        }),
      ),
    ).toEqual({ run: [bot], held: {} });
  });
  it('one failure, or two an hour ago, do not hold it back', () => {
    const lastAt = new Date(0).toISOString();
    expect(
      nextStep(facts({ setup: { failures: 1, lastAt, off: null }, now: 1 })),
    ).toEqual({ run: [bot], held: {} });
    expect(
      nextStep(
        facts({ setup: { failures: 2, lastAt, off: null }, now: 60 * 60_000 }),
      ),
    ).toEqual({ run: [bot], held: {} });
  });
  it('a held bot is left out and the others run; the project’s own waits keep their order', () => {
    const second: BotPage = { ...bot, id: 'second' };
    const two = {
      bots: [bot, second],
      settings: on({
        accepted: { triage: botGrant(bot), second: botGrant(second) },
      }),
    };
    const one: Partial<BotFacts> = {
      ...two,
      hold: (b) => (b.id === 'triage' ? 'agent-off' : null),
    };
    const held = { triage: 'agent-off' };
    expect(nextStep(facts(one))).toEqual({ run: [second], held });
    expect(nextStep(facts({ ...one, hasRoom: false }))).toEqual({
      wait: 'limit',
      held,
    });
    // Before the ticks are read nobody is asked for a hold.
    expect(
      nextStep(
        facts({
          ...one,
          teamPaused: true,
          hold: () => {
            throw new Error('not asked');
          },
        }),
      ),
    ).toEqual({ wait: 'team-paused', held: {} });
    // Only a ticked bot can be held.
    expect(
      nextStep(facts({ ...two, settings: on(), hold: () => 'no-model' })),
    ).toEqual({ wait: 'model-missing', held: { triage: 'no-model' } });
  });
  it.each([
    ['model-missing', 'no-model', 'no-model'],
    ['model-missing', 'no-model', 'model-gone'],
    ['held', 'no-model', 'bot-limit'],
    ['held', 'models-unread', 'models-unread'],
    ['held', 'agent-off', 'agent-waits'],
    ['held', 'no-price', 'no-price'],
  ] as const)('all held: %s for %s and %s', (wait, a, b) => {
    const second: BotPage = { ...bot, id: 'second' };
    expect(
      nextStep(
        facts({
          bots: [bot, second],
          settings: on({
            accepted: { triage: botGrant(bot), second: botGrant(second) },
          }),
          hold: (x) => (x.id === 'triage' ? a : b),
          hasRoom: false,
        }),
      ),
    ).toEqual({ wait, held: { triage: a, second: b } });
  });
});

describe('why one bot is held', () => {
  const fine: Parameters<typeof holdOf>[0] = {
    model: MODEL,
    known: true,
    setup: { failures: 0, lastAt: null, off: null },
    priced: true,
    limit: { kind: 'tokens', perDay: 1000 },
    used: { tokens: 0, eur: 0 },
    own: null,
    now: SETUP_BACKOFF_MS - 1,
  };
  const lastAt = new Date(0).toISOString();
  it('nothing is in the way', () => {
    expect(holdOf(fine)).toBeNull();
    expect(holdOf({ ...fine, used: { tokens: 1e9, eur: 0 } })).toBeNull();
    expect(
      holdOf({
        ...fine,
        used: { tokens: 9, eur: 0 },
        own: { kind: 'tokens', perDay: 10 },
      }),
    ).toBeNull();
    expect(holdOf({ ...fine, priced: false })).toBeNull();
    expect(
      holdOf({ ...fine, setup: { failures: 1, lastAt, off: null } }),
    ).toBeNull();
    expect(
      holdOf({
        ...fine,
        setup: { failures: 2, lastAt, off: null },
        now: SETUP_BACKOFF_MS,
      }),
    ).toBeNull();
  });
  it('a limit of its own in euros counts euros, and holds it when they are not known', () => {
    const own = { kind: 'eur' as const, perDay: 2 };
    const at = (eur: number | null) =>
      holdOf({ ...fine, own, used: { tokens: 1e9, eur } });
    expect(at(1.99)).toBeNull();
    expect(at(2)).toBe('bot-limit');
    expect(at(null)).toBe('bot-limit');
  });
  it('the first reason of the list wins', () => {
    let o: typeof fine = {
      model: null,
      known: false,
      setup: { failures: 5, lastAt, off: 'why' },
      priced: false,
      limit: { kind: 'eur', perDay: 2 },
      used: { tokens: 10, eur: 0 },
      own: { kind: 'tokens', perDay: 10 },
      now: SETUP_BACKOFF_MS - 1,
    };
    expect(holdOf(o)).toBe('no-model');
    o = { ...o, model: MODEL };
    expect(holdOf(o)).toBe('model-gone');
    expect(holdOf({ ...o, known: null })).toBe('models-unread');
    o = { ...o, known: true };
    expect(holdOf(o)).toBe('agent-off');
    o = { ...o, setup: { failures: 2, lastAt, off: null } };
    expect(holdOf(o)).toBe('agent-waits');
    o = { ...o, now: SETUP_BACKOFF_MS };
    expect(holdOf(o)).toBe('no-price');
    o = { ...o, priced: true };
    expect(holdOf({ ...o, budget: 'month' })).toBe('bot-limit');
    expect(holdOf({ ...o, own: null, budget: 'month' })).toBe('budget');
    expect(holdOf({ ...o, own: null, budget: 'today' })).toBe('budget-today');
  });
});

let dir: string;
let store: BotStore;
/** Shellie switches the bots off by itself after five failures in a row. */
const switchedOff = async (reason: string) => {
  for (let i = 0; i < 5; i += 1) await store.setupFailed('c1', reason);
};
let now: number;
let settings: Record<string, BotsSettings>;
let pages: BotPageRead[];
let candidates: number[];
let stale: number[];
let looks: { since: string; exclude: number[] }[];
let staleAsked: string[];
let jobs: TriageJob[];
let results: (BotResult | Error | (() => Promise<BotResult>))[];
let released: string[];
let closed: number[];
let keeperJobs: TriageJob[];
let implementJobs: TriageJob[];
let tryImplementJobs: TriageJob[];
/** What the Implementer’s look finds. */
let implementFinds: Awaited<ReturnType<BotSchedulerDeps['implementLook']>>;
let implementLooks: Parameters<BotSchedulerDeps['implementLook']>[0][];
let customJobs: TriageJob[];
let prJobs: TriageJob[];
let fixJobs: TriageJob[];
let failedBuilds: number[];
let prLooks: { bot: string; skip: string[] }[];
let mergedJobs: TriageJob[];
let mergedPrs: number[];
let mergedNote: string | null;
let openPrs: number[];
let customNew: number[];
let customClosed: number[];
let asked: string[];
let keeperLooks: { since: string; skip: string[]; staleBefore: string }[];
let flags: {
  room: boolean;
  computerRoom: boolean;
  teamPaused: boolean;
  working: boolean;
  battery: boolean;
  dream: boolean;
};
let lookFails: Error | null;
let runOrder: string[];
let readFails: boolean;
let noted: { project: string; since: Record<string, string> }[];
let tick: () => Promise<void>;
let tickMs: number;
/** The organization and project the connection points at now. */
let onFor: string;

const item = (id: number) => ({ id, repo: null }) as BotItem;
const start = (over: Partial<BotSchedulerDeps> = {}) =>
  startBotScheduler({
    installId: 'here',
    settings: () => ({ projects: settings }),
    store,
    project: () => ({ place: 'Shellie', brainDir: '/brain', onFor }),
    readPages: async () => ({
      ...(readFails ? { failed: true as const } : {}),
      bots: pages.flatMap((p) => (p.ok ? [p.bot] : [])),
      broken: pages.flatMap((p) =>
        p.ok ? [] : [{ id: p.id, reason: p.reason }],
      ),
    }),
    tracker: () => ({
      marks: {
        botCandidates: async (_p, since, skip = [], tags) => {
          if (lookFails) throw lookFails;
          // As Azure DevOps is asked: the ids among the keys.
          const exclude = placeIds(skip);
          looks.push({ since, exclude });
          asked.push(`new ${tags?.done}`);
          // Each bot sees the items its own tags are not on: the fake's candidates are Triage's.
          return (tags?.done === 'triaged' ? candidates : customNew)
            .filter((c) => !exclude.includes(c))
            .map(item);
        },
        staleBotClaims: async (_p, _since, older, tags) => {
          staleAsked.push(older);
          asked.push(`stale new ${tags?.claim}`);
          return tags?.claim === 'triaging' ? stale.map(item) : [];
        },
        keeperCandidates: async (_p, _since, _exclude, tags) => {
          asked.push(`closed ${tags?.done}`);
          return customClosed.map(item);
        },
        staleKeeperClaims: async (_p, _since, _older, tags) => {
          asked.push(`stale closed ${tags?.claim}`);
          return [];
        },
      },
    }),
    modelKnown: () => true,
    modelPriced: () => true,
    hasRoom: () => flags.room,
    computerHasRoom: () => flags.computerRoom,
    teamPaused: async () => flags.teamPaused,
    agentWorking: () => flags.working,
    onBattery: () => flags.battery,
    dreamRunning: () => flags.dream,
    triage: async (job) => {
      jobs.push(job);
      runOrder.push(`${job.bot.id} ${job.itemId}`);
      const r = results.shift() ?? { outcome: 'posted', runId: 'r' };
      if (r instanceof Error) throw r;
      return typeof r === 'function' ? r() : r;
    },
    keeper: async (job) => {
      keeperJobs.push(job);
      return { outcome: 'posted', runId: 'k' };
    },
    keeperLook: async (o) => {
      keeperLooks.push(o);
      return closed.map((itemId) => ({ itemId, takeOver: false }));
    },
    implement: async (job) => {
      implementJobs.push(job);
      return { outcome: 'posted', runId: 'i' };
    },
    tryImplement: async (job) => {
      tryImplementJobs.push(job);
      return { outcome: 'tried', runId: 'itry' };
    },
    implementLook: async (o) => {
      implementLooks.push(o);
      return implementFinds;
    },
    custom: async (job) => {
      customJobs.push(job);
      runOrder.push(`${job.bot.id} ${job.itemId}`);
      return { outcome: 'posted', runId: 'c' };
    },
    tryCustom: async (job) => {
      customJobs.push({ ...job, itemId: -job.itemId });
      return { outcome: 'tried', runId: 'ctry' };
    },
    pr: async (job) => {
      prJobs.push(job);
      return { outcome: 'posted', runId: 'p' };
    },
    tryPr: async (job) => {
      prJobs.push({ ...job, itemId: -job.itemId });
      return { outcome: 'tried', runId: 'ptry' };
    },
    fix: async (job) => {
      fixJobs.push(job);
      return { outcome: 'posted', runId: 'f' };
    },
    tryFix: async (job) => {
      fixJobs.push({ ...job, itemId: -job.itemId });
      return { outcome: 'tried', runId: 'ftry' };
    },
    fixLook: async () =>
      failedBuilds.map((itemId) => ({ itemId, takeOver: false })),
    merged: async (job) => {
      mergedJobs.push(job);
      return { outcome: 'posted', runId: 'w' };
    },
    tryMerged: async (job) => {
      mergedJobs.push({ ...job, itemId: -job.itemId });
      return { outcome: 'tried', runId: 'wtry' };
    },
    mergedLook: async () => ({
      found: mergedPrs.map((itemId) => ({ itemId, takeOver: false })),
      ...(mergedNote ? { note: mergedNote } : {}),
    }),
    prLook: async (o) => {
      prLooks.push({ bot: o.bot.id, skip: o.skip });
      return openPrs.map((itemId) => ({ itemId, takeOver: false }));
    },
    tryItem: async (job) => {
      jobs.push({ ...job, itemId: -job.itemId });
      return { outcome: 'tried', runId: 'try' };
    },
    releaseOwnClaims: async (o) => {
      released.push(o.project);
    },
    now: () => now,
    every: (ms, fn) => {
      tickMs = ms;
      tick = fn;
      return () => undefined;
    },
    changed: () => undefined,
    notePlace: async (project, onFor) => {
      settings[project] = { ...settings[project], onFor };
    },
    forgetSwitchOn: async (project) => {
      settings[project] = {
        ...settings[project],
        enabled: false,
        accepted: {},
        acceptedSince: {},
        onFor: null,
      };
    },
    forgetBots: async (project, ids) => {
      settings[project] = ids.reduce(withoutBot, settings[project]);
    },
    noteSince: async (project, since) => {
      noted.push({ project, since });
      settings[project] = {
        ...settings[project],
        acceptedSince: { ...settings[project].acceptedSince, ...since },
      };
    },
    ...over,
  });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-botsched-'));
  now = Date.parse('2026-12-05T10:00:00Z');
  store = new BotStore(dir, () => now);
  await store.load();
  settings = { c1: on() };
  pages = [{ ok: true, bot }];
  closed = [];
  keeperJobs = [];
  implementJobs = [];
  tryImplementJobs = [];
  implementFinds = { found: [] };
  implementLooks = [];
  customJobs = [];
  prJobs = [];
  fixJobs = [];
  failedBuilds = [];
  prLooks = [];
  mergedJobs = [];
  mergedPrs = [];
  mergedNote = null;
  openPrs = [];
  customNew = [];
  customClosed = [];
  asked = [];
  keeperLooks = [];
  candidates = [];
  stale = [];
  looks = [];
  staleAsked = [];
  jobs = [];
  results = [];
  released = [];
  flags = {
    room: true,
    computerRoom: true,
    teamPaused: false,
    working: false,
    battery: false,
    dream: false,
  };
  lookFails = null;
  onFor = 'https://dev.azure.com/org/shellie';
  noted = [];
  readFails = false;
  runOrder = [];
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the Implementer', () => {
  const implementer: BotPage = {
    ...bot,
    id: 'implementer',
    name: 'Implementer',
    kind: 'implementer',
  };
  const practising: BotPage = { ...implementer, shadow: true };
  const ok = (b: BotPage) => ({ ok: true as const, bot: b });
  const find = (itemId: number, live = false) => ({
    itemId,
    takeOver: false,
    ...(live ? { live: true as const } : {}),
  });
  let n = 0;
  /** A run of the bot this computer keeps; `asked`: its question is on the item. */
  const kept = async (
    itemId: number,
    over: Partial<BotRun> & { asked?: boolean; picked?: true } = {},
  ) => {
    const { asked: isAsked = false, picked, ...run } = over;
    const id = `i${(n += 1)}`;
    await store.start('c1', {
      id,
      botId: 'implementer',
      kind: 'implementer',
      itemId,
      itemTitle: 'x',
      startedAt: new Date(now).toISOString(),
      endedAt: new Date(now).toISOString(),
      outcome: isAsked ? 'posted' : 'tried',
      reason: null,
      sessionId: null,
      model: MODEL,
      tokens: null,
      eur: null,
      report: null,
      comment: null,
      notes: [],
      read: [],
      posted: isAsked,
      feedback: null,
      shadow: true,
      implement: {
        result: 'asked',
        criteria: [],
        repositories: [],
        approach: null,
        questions: [],
        round: 1,
        asked: isAsked,
        ...(picked ? { picked } : {}),
      },
      ...run,
    });
    return id;
  };
  const nextLook = async () => {
    now += LOOK_MS;
    await tick();
  };
  beforeEach(() => {
    settings = {
      c1: on({
        accepted: {
          triage: botGrant('triage'),
          implementer: botGrant('implementer'),
        },
      }),
    };
    pages = [ok(implementer)];
    // Work for Triage, which this bot must never take.
    candidates = [7];
  });
  afterEach(() => {
    expect(jobs).toEqual([]);
    expect(customJobs).toEqual([]);
  });

  it('live: what its look finds runs as a real run', async () => {
    implementFinds = { found: [{ itemId: 9, takeOver: true }] };
    start();
    await tick();
    expect(implementLooks).toMatchObject([
      { project: 'c1', place: 'Shellie', bot: implementer, skip: [] },
    ]);
    expect(implementJobs).toMatchObject([
      { itemId: 9, takeOver: true, model: MODEL },
    ]);
    expect(implementJobs[0].shadow).toBeUndefined();
    expect(tryImplementJobs).toEqual([]);
  });

  it('live: hands on that the item was found clear before', async () => {
    implementFinds = { found: [{ ...find(9), cleared: { run: 'r1' } }] };
    start();
    await tick();
    expect(implementJobs).toMatchObject([
      { itemId: 9, cleared: { run: 'r1' } },
    ]);
  });

  it('practising: a new item runs as its try, once, and at most five a day', async () => {
    pages = [ok(practising)];
    implementFinds = { found: [1, 2, 3, 4, 5, 6].map((i) => find(i)) };
    start({
      tryImplement: async (job) => {
        tryImplementJobs.push(job);
        await kept(job.itemId);
        return { outcome: 'tried', runId: 'itry' };
      },
    });
    for (let i = 0; i < 8; i += 1) await nextLook();
    expect(tryImplementJobs.map((j) => j.itemId)).toEqual([1, 2, 3, 4, 5]);
    expect(tryImplementJobs.every((j) => j.shadow === true)).toBe(true);
    expect(tryImplementJobs[0].takeOver).toBeUndefined();
    expect(implementJobs).toEqual([]);
    // No question of this computer waits for an answer, so there is nothing to look for any more today.
    expect(implementLooks).toHaveLength(5);
  });

  it('practising: an answer to its posted question is a real run, outside the runs of the day', async () => {
    pages = [ok(practising)];
    await kept(9, { asked: true });
    for (const id of [1, 2, 3, 4]) await kept(id);
    expect(shadowDone(store, 'c1', 'implementer', now)).toMatchObject({
      today: 5,
    });
    implementFinds = { found: [find(9, true), find(6)] };
    let practice: unknown = 'not asked';
    const s = start({
      implement: async (job) => {
        implementJobs.push(job);
        practice = s.running()?.practice;
        await kept(job.itemId, { asked: true, shadow: undefined });
        return { outcome: 'posted', runId: 'i' };
      },
    });
    await tick();
    expect(implementJobs).toMatchObject([{ itemId: 9, takeOver: false }]);
    expect(implementJobs[0].shadow).toBeUndefined();
    expect(practice).toBeUndefined();
    // Its own item is not left out; the ones it only practised on are. The day is full, so it asks for answers only.
    expect(implementLooks[0].onlyAnswers).toBe(true);
    expect([...implementLooks[0].skip].sort()).toEqual(['1', '2', '3', '4']);
    // As a new item it is done with: only its answer may bring it back.
    expect(implementLooks[0].skipNew).toEqual(['9']);
    now += TICK_MS;
    await tick();
    // The new item waits for another day.
    expect(tryImplementJobs).toEqual([]);
    expect(shadowDone(store, 'c1', 'implementer', now).today).toBe(5);
    // And a next answer on the same item runs again.
    await nextLook();
    expect(implementJobs).toHaveLength(2);
  });

  it('practising: an item it asked about that is new again is not practised on twice', async () => {
    pages = [ok(practising)];
    await kept(9, { asked: true });
    implementFinds = { found: [find(9)] };
    start();
    await tick();
    expect(implementJobs).toEqual([]);
    expect(tryImplementJobs).toEqual([]);
  });

  it('the bot’s own limit holds an answer too', async () => {
    pages = [ok(practising)];
    settings.c1.limits = { implementer: 1000 };
    const id = await kept(9, { asked: true, endedAt: null });
    await store.finish('c1', id, {
      endedAt: new Date(now).toISOString(),
      tokens: 1000,
    });
    implementFinds = { found: [find(9, true)] };
    const s = start();
    await tick();
    expect(s.status('c1').held).toMatchObject([{ hold: 'bot-limit' }]);
    expect(implementLooks).toEqual([]);
  });

  it.each([false, true])(
    'Give it an item runs its try, not as practice (practising: %s)',
    async (shadow) => {
      pages = [ok(shadow ? practising : implementer)];
      const s = start();
      const draft = { name: 'Builder', job: 'Else.' };
      await s.tryItem('c1', 'implementer', 7, draft);
      expect(tryImplementJobs).toMatchObject([
        { itemId: 7, bot: draft, draft: true },
      ]);
      expect(tryImplementJobs[0].shadow).toBeUndefined();
      expect(implementJobs).toEqual([]);
    },
  );

  it('its look is told what was asked and picked here', async () => {
    await kept(8, { asked: true });
    await kept(9, { asked: true, picked: true });
    await kept(10);
    start();
    await tick();
    expect(implementLooks[0].postedHere).toEqual(new Set(['8', '9']));
    expect(implementLooks[0].pickedHere).toEqual(new Set(['9']));
  });

  it('keeps what was not eligible from look to look, until something here changes', async () => {
    const s = start();
    const seenNow = async () => {
      await nextLook();
      return implementLooks.at(-1)!.seen;
    };
    const mark = (seen: Map<string, number>) => seen.set('50', 1);
    mark(await seenNow());
    expect((await seenNow()).size).toBe(1);
    // Try again.
    s.forget('c1', 'implementer', { itemId: 9, repo: null });
    expect((await seenNow()).size).toBe(0);
    mark(await seenNow());
    // Another bot's Try again says nothing about it.
    s.forget('c1', 'triage', { itemId: 9, repo: null });
    expect((await seenNow()).size).toBe(1);
    // Its practising switch, both ways.
    pages = [ok(practising)];
    expect((await seenNow()).size).toBe(0);
    mark(await seenNow());
    pages = [ok(implementer)];
    expect((await seenNow()).size).toBe(0);
    mark(await seenNow());
    // A question posted here.
    await kept(11, { asked: true });
    expect((await seenNow()).size).toBe(0);
    mark(await seenNow());
    expect((await seenNow()).size).toBe(1);
  });

  it('Try again: an item it practised on is practised on once more', async () => {
    pages = [ok(practising)];
    implementFinds = { found: [find(9)] };
    const s = start({
      tryImplement: async (job) => {
        tryImplementJobs.push(job);
        await kept(job.itemId, { outcome: 'failed' });
        return { outcome: 'failed', kind: 'item', runId: 'itry' };
      },
    });
    await nextLook();
    await nextLook();
    expect(tryImplementJobs).toHaveLength(1);
    s.forget('c1', 'implementer', { itemId: 9, repo: null });
    await nextLook();
    await nextLook();
    expect(tryImplementJobs).toHaveLength(2);
  });

  it('Try again is not used up by a practice run that a limit stopped', async () => {
    pages = [ok(practising)];
    implementFinds = { found: [find(9)] };
    let limited = false;
    const s = start({
      tryImplement: async (job) => {
        tryImplementJobs.push(job);
        if (!limited) {
          await kept(job.itemId);
          return { outcome: 'tried', runId: 'itry' };
        }
        await kept(job.itemId, { outcome: 'failed', limited: true });
        return { outcome: 'failed', kind: 'limit', runId: 'itry' };
      },
    });
    await nextLook();
    s.forget('c1', 'implementer', { itemId: 9, repo: null });
    limited = true;
    await nextLook();
    expect(tryImplementJobs).toHaveLength(2);
    limited = false;
    await nextLook();
    expect(tryImplementJobs).toHaveLength(3);
    await nextLook();
    expect(tryImplementJobs).toHaveLength(3);
  });

  it('why it does not look shows with the bot, stops nobody and is no failure', async () => {
    const second: BotPage = { ...bot, id: 'keeper', kind: 'keeper' };
    pages = [ok(implementer), ok(second)];
    settings.c1.accepted.keeper = botGrant('keeper');
    closed = [5];
    implementFinds = { found: [], note: 'web is not on this computer.' };
    const s = start();
    for (let i = 0; i < 7; i += 1) await nextLook();
    expect(s.status('c1').lookFailed).toEqual([
      { id: 'implementer', reason: 'web is not on this computer.' },
    ]);
    expect(keeperJobs.length).toBeGreaterThan(0);
    // Alone too: the project's bots stay on.
    pages = [ok(implementer)];
    for (let i = 0; i < 7; i += 1) await nextLook();
    expect(store.setup('c1')).toEqual({ failures: 0, lastAt: null, off: null });
    implementFinds = { found: [] };
    await nextLook();
    expect(s.status('c1').lookFailed).toEqual([]);
  });

  it('an item that changed during its run is nobody’s failure, and waits an hour the second time', async () => {
    implementFinds = { found: [find(9)] };
    const s = start({
      implement: async (job) => {
        implementJobs.push(job);
        const runId = await kept(job.itemId, {
          outcome: 'lost-claim',
          shadow: undefined,
          reason: 'The item changed',
        });
        return { outcome: 'lost-claim', reason: 'The item changed', runId };
      },
      // The look leaves out what it is told to.
      implementLook: async (o) => {
        implementLooks.push(o);
        return { found: o.skip.includes('9') ? [] : [find(9)] };
      },
    });
    await tick();
    // Not before the next look.
    now += TICK_MS;
    await tick();
    expect(implementJobs).toHaveLength(1);
    await nextLook();
    expect(implementJobs).toHaveLength(2);
    await nextLook();
    await nextLook();
    expect(implementJobs).toHaveLength(2);
    now += ITEM_SKIP_MS;
    await tick();
    expect(implementJobs).toHaveLength(3);
    expect(store.setup('c1').failures).toBe(0);
    expect(store.modelSetup('c1', MODEL).failures).toBe(0);
    expect(store.itemFailures('c1', 9)).toBeNull();
    expect(s.status('c1').wait).toBe('nothing-new');
  });

  describe('when no repository could be read', () => {
    const reason = 'web could not be read on this computer';
    const unread = (runs: TriageJob[]) => async (job: TriageJob) => {
      runs.push(job);
      const shadow = job.shadow === true;
      const runId = await kept(job.itemId, {
        outcome: 'failed',
        reason,
        unread: true,
        implement: undefined,
        shadow: shadow || undefined,
      });
      return {
        outcome: 'failed' as const,
        kind: 'repository' as const,
        reason,
        runId,
      };
    };

    it.each([false, true])(
      'only this bot rests, an hour each time (practising: %s)',
      async (shadow) => {
        pages = [ok(shadow ? practising : implementer), ok(bot)];
        implementFinds = { found: [find(9)] };
        const triaged: number[] = [];
        const s = start({
          implement: unread(implementJobs),
          tryImplement: unread(tryImplementJobs),
          triage: async (job) => {
            triaged.push(job.itemId);
            return { outcome: 'lost-claim', runId: null };
          },
        });
        const ran = shadow ? tryImplementJobs : implementJobs;
        for (let i = 1; i <= 5; i += 1) {
          // Two turns: the bots take the line one after the other.
          await nextLook();
          await nextLook();
          expect(ran).toHaveLength(i);
          expect(s.holdOfBot('c1', implementer)).toEqual({
            hold: 'repository-unread',
            reason,
          });
          expect(s.holdOfBot('c1', bot).hold).toBeNull();
          const before = triaged.length;
          // The same item is left to Triage too.
          candidates = [9];
          await nextLook();
          await nextLook();
          expect(triaged.length).toBeGreaterThan(before);
          expect(triaged.at(-1)).toBe(9);
          expect(ran).toHaveLength(i);
          now += 60 * 60_000;
          expect(s.holdOfBot('c1', implementer).hold).toBeNull();
        }
        expect(store.setup('c1')).toEqual({
          failures: 0,
          lastAt: null,
          off: null,
        });
        expect(store.modelSetup('c1', MODEL).failures).toBe(0);
        expect(store.itemFailures('c1', 9)).toBeNull();
        // Practice that read nothing is no practice: not of the item, nor one of the day's runs.
        expect(shadowDone(store, 'c1', 'implementer', now)).toEqual({
          targets: [],
          today: 0,
        });
      },
    );

    it('Try again and a person’s try do not wait for the hour', async () => {
      implementFinds = { found: [find(9)] };
      const s = start({ implement: unread(implementJobs) });
      await tick();
      await nextLook();
      expect(implementJobs).toHaveLength(1);
      expect(s.status('c1').held).toEqual([
        { id: 'implementer', hold: 'repository-unread', reason },
      ]);
      await s.tryItem('c1', 'implementer', 9);
      expect(tryImplementJobs).toHaveLength(1);
      s.forget('c1', 'implementer', { itemId: 9, repo: null });
      await nextLook();
      expect(implementJobs).toHaveLength(2);
    });
  });
});

describe('a bot in shadow', () => {
  /** What the driver keeps of a shadow run: a try, marked. */
  const kept = async (job: TriageJob, over: Partial<BotRun> = {}) => {
    await store.start(job.project, {
      id: `s${job.itemId}-${now}`,
      botId: job.bot.id,
      kind: job.bot.kind,
      itemId: job.itemId,
      itemTitle: 'x',
      startedAt: new Date(now).toISOString(),
      endedAt: new Date(now).toISOString(),
      outcome: 'tried',
      reason: null,
      sessionId: null,
      model: MODEL,
      tokens: null,
      eur: null,
      report: null,
      comment: null,
      notes: [],
      read: [],
      posted: false,
      feedback: null,
      shadow: true,
      ...over,
    });
  };
  const shadowJobs: TriageJob[] = [];
  const shadowStart = () =>
    start({
      tryItem: async (job) => {
        shadowJobs.push(job);
        await kept(job);
        return { outcome: 'tried', runId: 'try' };
      },
    });
  beforeEach(() => {
    shadowJobs.length = 0;
    pages = [{ ok: true, bot: { ...bot, shadow: true } }];
  });

  it('runs as its try, marked as shadow, with no claim to take over', async () => {
    candidates = [7];
    shadowStart();
    await tick();
    expect(jobs).toEqual([]);
    expect(shadowJobs).toHaveLength(1);
    expect(shadowJobs[0]).toMatchObject({ itemId: 7, shadow: true });
    expect(shadowJobs[0].takeOver).toBeUndefined();
  });

  it('never runs twice on the same target here, and at most five times a day', async () => {
    candidates = [1, 2, 3, 4, 5, 6, 7];
    shadowStart();
    for (let i = 0; i < 9; i += 1) {
      now += LOOK_MS;
      await tick();
    }
    expect(shadowJobs.map((j) => j.itemId)).toEqual([1, 2, 3, 4, 5]);
    // What it ran on is left out of its own look; with five done today it does not look at all.
    expect(looks).toHaveLength(5);
    expect(looks.at(-1)?.exclude).toEqual(expect.arrayContaining([1, 2, 3, 4]));
    // A new day: the two it has not read yet, and never one it read.
    now += 24 * 60 * 60_000;
    for (let i = 0; i < 4; i += 1) {
      now += LOOK_MS;
      await tick();
    }
    expect(shadowJobs.map((j) => j.itemId)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('stopped by its limit it gets the same item again the next day, and the run counts for its day', async () => {
    settings.c1 = on({ limits: { triage: 1000 } });
    candidates = [7];
    let first = true;
    const s = start({
      tryItem: async (job) => {
        shadowJobs.push(job);
        if (!first) {
          await kept(job);
          return { outcome: 'tried', runId: 'try' };
        }
        first = false;
        await kept(job, { outcome: 'running', endedAt: null });
        await store.finish('c1', `s7-${now}`, {
          outcome: 'failed',
          endedAt: new Date(now).toISOString(),
          tokens: 1000,
          limited: true,
        });
        return { outcome: 'failed', kind: 'limit', runId: 'try' };
      },
    });
    await tick();
    expect(shadowDone(store, 'c1', 'triage', now)).toEqual({
      targets: [],
      today: 1,
    });
    now += LOOK_MS;
    await tick();
    expect(s.status('c1').wait).toBe('held');
    expect(shadowJobs).toHaveLength(1);
    now += 24 * 60 * 60_000;
    await tick();
    expect(shadowJobs.map((j) => j.itemId)).toEqual([7, 7]);
    // Done now, and never again.
    now += LOOK_MS;
    await tick();
    expect(shadowJobs).toHaveLength(2);
  });

  it('an item that is too big for the limit is not run again, also the next day', async () => {
    candidates = [7];
    start({
      tryItem: async (job) => {
        shadowJobs.push(job);
        await kept(job, { outcome: 'failed', limited: true, tooBig: true });
        return { outcome: 'failed', kind: 'item', runId: 'try' };
      },
    });
    for (let i = 0; i < 3; i += 1) {
      await tick();
      now += 24 * 60 * 60_000;
    }
    expect(shadowJobs.map((j) => j.itemId)).toEqual([7]);
  });

  it.each([
    ['pull-request', () => prJobs, () => (openPrs = [prKey(3)]), prKey(3)],
    [
      'merged-pull-request',
      () => mergedJobs,
      () => (mergedPrs = [prKey(3)]),
      prKey(3),
    ],
    [
      'failed-build',
      () => fixJobs,
      () => (failedBuilds = [buildKey(3)]),
      buildKey(3),
    ],
  ] as const)(
    'a bot that starts on %s runs in shadow as its own try',
    async (starts, made, found, itemId) => {
      const starter: BotPage = {
        ...bot,
        id: 'starter',
        kind: 'custom',
        shadow: true,
        blocks: {
          starts,
          reads: ['pull-requests'],
          writes: [],
          tags: [],
          creature: 'crab',
        },
      };
      pages = [{ ok: true, bot: starter }];
      settings = { c1: on({ accepted: { starter: botGrant(starter) } }) };
      found();
      shadowStart();
      await tick();
      // The try records itself with the target negated; nothing else ran.
      expect(made()).toMatchObject([{ itemId: -itemId, shadow: true }]);
      expect(customJobs).toEqual([]);
      expect(shadowJobs).toEqual([]);
    },
  );

  it('a Brain keeper in shadow runs as its own shadow run', async () => {
    const keeperBot = {
      ...bot,
      id: 'keeper',
      name: 'Brain keeper',
      kind: 'keeper' as const,
      shadow: true,
    };
    pages = [{ ok: true, bot: keeperBot }];
    settings = {
      c1: on({ accepted: { keeper: botGrant('keeper') } }),
    };
    closed = [9];
    const shadowKeeperJobs: TriageJob[] = [];
    start({
      shadowKeeper: async (job) => {
        shadowKeeperJobs.push(job);
        return { outcome: 'tried', runId: 'k' };
      },
    });
    await tick();
    expect(keeperJobs).toEqual([]);
    expect(shadowKeeperJobs).toMatchObject([{ itemId: 9, shadow: true }]);
  });
});

describe('the bot scheduler', () => {
  it('ticks every 60 s and looks at most every 5 min', async () => {
    start();
    expect(tickMs).toBe(TICK_MS);
    expect(TICK_MS).toBe(60_000);
    await tick();
    now += 60_000;
    await tick();
    expect(looks).toHaveLength(1);
    now += LOOK_MS;
    await tick();
    expect(looks).toHaveLength(2);
    expect(looks[0].since).toBe(bot.since);
  });
  it('runs the oldest candidate, then the next on the following tick', async () => {
    candidates = [7, 8];
    const s = start();
    await tick();
    expect(jobs.map((j) => j.itemId)).toEqual([7]);
    expect(jobs[0]).toMatchObject({
      project: 'c1',
      place: 'Shellie',
      bot,
      model: MODEL,
      takeOver: false,
    });
    now += 60_000;
    await tick();
    expect(jobs.map((j) => j.itemId)).toEqual([7, 8]);
    now += 60_000;
    await tick();
    expect(jobs).toHaveLength(2);
    expect(s.status('c1').wait).toBe('nothing-new');
  });
  it('does not start, or even look, while something is in the way', async () => {
    candidates = [7];
    const s = start();
    const blocked: [string, () => void, () => void][] = [
      [
        'dream-running',
        () => (flags.dream = true),
        () => (flags.dream = false),
      ],
      [
        'agents-busy',
        () => (flags.working = true),
        () => (flags.working = false),
      ],
      ['battery', () => (flags.battery = true), () => (flags.battery = false)],
      ['limit', () => (flags.room = false), () => (flags.room = true)],
      [
        'computer-limit',
        () => (flags.computerRoom = false),
        () => (flags.computerRoom = true),
      ],
      [
        'team-paused',
        () => (flags.teamPaused = true),
        () => (flags.teamPaused = false),
      ],
      [
        'paused',
        () => (settings.c1 = on({ paused: true })),
        () => (settings.c1 = on()),
      ],
      [
        'needs-tick',
        () => (settings.c1 = on({ accepted: {} })),
        () => (settings.c1 = on()),
      ],
      [
        'no-bot',
        () => (settings.c1 = on({ off: ['triage'] })),
        () => (settings.c1 = on()),
      ],
    ];
    for (const [wait, set, unset] of blocked) {
      set();
      await tick();
      expect(s.status('c1').wait).toBe(wait);
      unset();
    }
    expect(looks).toEqual([]);
    expect(jobs).toEqual([]);
    expect(released).toEqual([]);
    await tick();
    expect(jobs).toHaveLength(1);
  });
  it('a project with bots off is never looked at', async () => {
    settings = { c1: on({ enabled: false }) };
    candidates = [7];
    const s = start();
    await tick();
    expect(looks).toEqual([]);
    expect(s.status('c1').wait).toBe('off');
    expect(s.status('unknown').wait).toBe('off');
  });
  it('skips an item it failed on for an hour, and passes it as excluded', async () => {
    candidates = [7, 8];
    await store.itemFailed('c1', 7);
    start();
    await tick();
    expect(looks[0].exclude).toEqual([7]);
    expect(jobs.map((j) => j.itemId)).toEqual([8]);
    now += 61 * 60_000;
    await tick();
    expect(looks.at(-1)?.exclude).toEqual([]);
    expect(jobs.map((j) => j.itemId)).toEqual([8, 7]);
  });
  it('#3 of two repositories are two jobs, and one left alone here leaves the other', async () => {
    const skips: string[][] = [];
    const in3 = (repo: string) => ({ id: 3, repo }) as BotItem;
    await store.itemFailed('c1', { repo: 'web', itemId: 3 });
    start({
      tracker: () => ({
        marks: {
          botCandidates: async (_p, _since, skip = []) => {
            skips.push(skip);
            return [in3('web'), in3('api')].filter(
              (i) => !skip.includes(`${i.repo}#${i.id}`),
            );
          },
          staleBotClaims: async () => [in3('web')],
          keeperCandidates: async () => [],
          staleKeeperClaims: async () => [],
        },
      }),
    });
    await tick();
    expect(skips[0]).toEqual(['web#3']);
    // The stale claim on web's #3 is this computer's to leave too.
    expect(jobs.map((j) => [j.itemId, j.repo])).toEqual([[3, 'api']]);
  });
  it('takes over a stale claim, after the new items', async () => {
    candidates = [7];
    stale = [3];
    start();
    await tick();
    now += 60_000;
    await tick();
    expect(jobs.map((j) => [j.itemId, j.takeOver])).toEqual([
      [7, false],
      [3, true],
    ]);
    expect(staleAsked[0]).toBe('2026-12-05T09:30:00.000Z');
  });
  it('two setup failures back off an hour; five switch bots off and store why', async () => {
    candidates = [7];
    const fail: BotResult = {
      outcome: 'failed',
      kind: 'setup',
      reason: 'OpenCode (opencode) was not found',
      runId: 'r',
    };
    results = [fail, fail, fail, fail, fail];
    const s = start();
    await tick();
    // The item is left for an hour, so others get their turn; this one is the only one.
    now += LOOK_MS;
    await tick();
    expect(jobs).toHaveLength(1);
    now += 61 * 60_000;
    await tick();
    expect(jobs).toHaveLength(2);
    now += LOOK_MS;
    await tick();
    expect(s.status('c1').wait).toBe('backing-off');
    expect(jobs).toHaveLength(2);
    for (let i = 0; i < 3; i += 1) {
      now += 61 * 60_000;
      await tick();
    }
    expect(jobs).toHaveLength(5);
    expect(store.setup('c1').off).toBe('OpenCode (opencode) was not found');
    now += 61 * 60_000;
    await tick();
    expect(s.status('c1').wait).toBe('switched-off');
    expect(jobs).toHaveLength(5);
  });
  it('a posted run forgets earlier setup failures', async () => {
    candidates = [7, 8];
    results = [{ outcome: 'failed', kind: 'setup', reason: 'x', runId: 'r' }];
    start();
    await tick();
    expect(store.setup('c1').failures).toBe(1);
    now += LOOK_MS;
    await tick();
    expect(store.setup('c1').failures).toBe(0);
  });
  it('an item the setup failed on is left for an hour, so the others get their turn', async () => {
    candidates = [7, 8];
    results = [{ outcome: 'failed', kind: 'setup', reason: 'x', runId: 'r' }];
    start();
    await tick();
    now += LOOK_MS;
    await tick();
    expect(looks.at(-1)?.exclude).toEqual([7]);
    expect(jobs.map((j) => j.itemId)).toEqual([7, 8]);
  });
  it('a look that fails now and then never adds up', async () => {
    const s = start();
    for (let i = 0; i < 6; i += 1) {
      lookFails = new Error('offline');
      await tick();
      expect(store.setup('c1').failures).toBe(1);
      lookFails = null;
      now += 60_000;
      await tick();
      expect(store.setup('c1').failures).toBe(0);
      now += LOOK_MS;
    }
    expect(s.status('c1').wait).toBe('nothing-new');
  });
  it('bots switched on before the place was kept carry on, and the place is kept', async () => {
    candidates = [7];
    start();
    await tick();
    expect(jobs.map((j) => j.itemId)).toEqual([7]);
    expect(settings.c1.onFor).toBe(onFor);
  });
  it('a connection that now points at another project runs nothing until bots are switched on for it', async () => {
    settings.c1 = { ...settings.c1, onFor };
    onFor = 'https://dev.azure.com/org/another';
    candidates = [7];
    const s = start();
    await tick();
    expect(jobs).toEqual([]);
    expect(looks).toEqual([]);
    expect(released).toEqual([]);
    expect(settings.c1).toMatchObject({
      enabled: false,
      accepted: {},
      acceptedSince: {},
      onFor: null,
    });
    expect(s.status('c1').wait).toBe('off');
    // Pointing back does not bring them on again: only a switch-on does.
    onFor = 'https://dev.azure.com/org/shellie';
    now += LOOK_MS;
    await tick();
    expect(jobs).toEqual([]);
  });
  it('an item failure is not counted against the project', async () => {
    candidates = [7];
    results = [{ outcome: 'failed', kind: 'item', reason: 'x', runId: 'r' }];
    start();
    await tick();
    expect(store.setup('c1').failures).toBe(0);
  });
  it('an error thrown by the look is counted and does not stop the next tick', async () => {
    lookFails = new Error('Azure DevOps did not answer');
    const s = start();
    await tick();
    expect(store.setup('c1').failures).toBe(1);
    expect(s.status('c1').wait).toBe('error');
    lookFails = null;
    candidates = [7];
    now += 60_000;
    await tick();
    expect(jobs).toHaveLength(1);
  });
  it('an error thrown by a run does not stop the next tick either', async () => {
    candidates = [7, 8];
    results = [new Error('boom')];
    start();
    await tick();
    now += LOOK_MS;
    await tick();
    expect(jobs.map((j) => j.itemId)).toEqual([7, 8]);
  });
  it('a run that throws before it starts leaves the item an hour, and the next look does not forgive it', async () => {
    candidates = [7, 8];
    results = [
      new Error('Azure DevOps refused the tag (400)'),
      { outcome: 'failed', kind: 'item', reason: 'x', runId: 'r' },
    ];
    start();
    await tick();
    expect(store.setup('c1').failures).toBe(1);
    now += LOOK_MS;
    await tick();
    expect(store.setup('c1').failures).toBe(1);
    expect(looks.at(-1)?.exclude).toEqual([7]);
    expect(jobs.map((j) => j.itemId)).toEqual([7, 8]);
  });
  it('releases its own claims once, before the first look', async () => {
    start();
    await tick();
    now += LOOK_MS;
    await tick();
    expect(released).toEqual(['c1']);
  });
  it('one run at a time: a tick during a run starts nothing', async () => {
    candidates = [7, 8];
    let done!: (r: BotResult) => void;
    results = [() => new Promise<BotResult>((resolve) => (done = resolve))];
    const s = start();
    const first = tick();
    // Until the run has really started: a fixed wait was too short on a loaded machine.
    await vi.waitFor(() => expect(jobs).toHaveLength(1), 5000);
    expect(s.running()).toMatchObject({ project: 'c1', itemId: 7 });
    expect(s.status('c1').wait).toBe('running');
    await Promise.race([tick(), new Promise((r) => setTimeout(r, 20))]);
    expect(jobs).toHaveLength(1);
    done({ outcome: 'posted', runId: 'r' });
    await first;
    expect(s.running()).toBeNull();
  });
  it('suspend and stop abort the run; a stopped item is left for an hour', async () => {
    candidates = [7];
    const s = start();
    for (const how of ['suspend', 'stopRun'] as const) {
      results = [
        () =>
          new Promise<BotResult>((resolve) =>
            jobs
              .at(-1)!
              .signal.addEventListener('abort', () =>
                resolve({ outcome: 'stopped', runId: 'r' }),
              ),
          ),
      ];
      const before = jobs.length;
      const running = tick();
      // Until the run has really started: on a slow machine a fixed wait ended before it, and nothing was aborted.
      await vi.waitFor(() => expect(jobs).toHaveLength(before + 1), {
        timeout: 15_000,
      });
      await s[how]();
      await running;
      expect(jobs.at(-1)!.signal.aborted).toBe(true);
      now += LOOK_MS;
    }
    expect(jobs).toHaveLength(2);
    await tick();
    expect(looks.at(-1)?.exclude).toEqual([7]);
    expect(jobs).toHaveLength(2);
  });
  it('a try waits for the running bot run', async () => {
    candidates = [7];
    let done!: (r: BotResult) => void;
    results = [() => new Promise<BotResult>((resolve) => (done = resolve))];
    const s = start();
    const first = tick();
    // Until the run has really started: a fixed wait was too short on a loaded machine.
    await vi.waitFor(() => expect(jobs).toHaveLength(1), 5000);
    const tried = s.tryItem('c1', 'triage', 9);
    await new Promise((r) => setTimeout(r, 20));
    expect(jobs.map((j) => j.itemId)).toEqual([7]);
    done({ outcome: 'posted', runId: 'r' });
    await first;
    expect(await tried).toEqual({ outcome: 'tried', runId: 'try' });
    expect(jobs.map((j) => j.itemId)).toEqual([7, -9]);
  });
  it('a try with a draft runs the bot with the draft’s name and job', async () => {
    const s = start();
    await s.tryItem('c1', 'triage', 9, { name: 'Intake', job: 'A draft' });
    expect(jobs[0]).toMatchObject({
      itemId: -9,
      draft: true,
      bot: { id: 'triage', name: 'Intake', job: 'A draft' },
    });
    await s.tryItem('c1', 'triage', 9);
    expect(jobs[1].draft).toBeUndefined();
    expect(jobs[1].bot.job).toBe(bot.job);
  });
  it('an ask waits for the running run and holds the next one', async () => {
    candidates = [7];
    let done!: (r: BotResult) => void;
    results = [() => new Promise<BotResult>((resolve) => (done = resolve))];
    const s = start();
    const first = tick();
    // Until the run has really started: a fixed wait was too short on a loaded machine.
    await vi.waitFor(() => expect(jobs).toHaveLength(1), 5000);
    let asked = false;
    let end!: () => void;
    const ask = s.alone('c1', new AbortController(), () => {
      asked = true;
      return new Promise<string>((resolve) => (end = () => resolve('said')));
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toBe(false);
    done({ outcome: 'posted', runId: 'r' });
    await first;
    await vi.waitFor(() => expect(asked).toBe(true), 5000);
    // An ask is nobody's item: nothing shows as running, and no run starts beside it.
    expect(s.running()).toBeNull();
    expect(s.busy()).toBe(true);
    candidates = [8];
    void s.lookNow('c1');
    await new Promise((r) => setTimeout(r, 20));
    expect(jobs.map((j) => j.itemId)).toEqual([7]);
    end();
    expect(await ask).toBe('said');
    await vi.waitFor(() => expect(s.busy()).toBe(false), 5000);
  });
  it('an ask or a try that waited through a quit starts nothing', async () => {
    candidates = [7];
    let done!: (r: BotResult) => void;
    results = [() => new Promise<BotResult>((resolve) => (done = resolve))];
    const s = start();
    void tick();
    // Until the run has really started: a fixed wait was too short on a loaded machine.
    await vi.waitFor(() => expect(done).toBeTypeOf('function'), 5000);
    const abort = new AbortController();
    const ask = s.alone('c1', abort, async () => abort.signal.aborted);
    const tried = s.tryItem('c1', 'triage', 9);
    tried.catch(() => undefined);
    const quit = s.quit();
    done({ outcome: 'stopped', runId: 'r' });
    await quit;
    expect(await ask).toBe(true);
    await expect(tried).rejects.toThrow('Shellie is closing');
    expect(jobs.map((j) => j.itemId)).toEqual([7]);
  });
  it('sleep stops an ask as it stops a run', async () => {
    const s = start();
    const abort = new AbortController();
    let asking = false;
    const ask = s.alone(
      'c1',
      abort,
      () =>
        new Promise<string>((resolve) => {
          asking = true;
          abort.signal.addEventListener('abort', () => resolve('stopped'));
        }),
    );
    // Until the ask has really started: a sleep before it would abort nothing it listens for.
    await vi.waitFor(() => expect(asking).toBe(true), 5000);
    s.suspend();
    expect(await ask).toBe('stopped');
  });
  it('a try needs a bot that is there and a model', async () => {
    const s = start();
    await expect(s.tryItem('c1', 'nope', 9)).rejects.toThrow(
      'That bot is not in the brain',
    );
    settings.c1 = on({ model: null });
    await expect(s.tryItem('c1', 'triage', 9)).rejects.toThrow(
      'Choose a model first',
    );
  });
  it.each([
    ['the project', 'hasRoom'],
    ['this computer', 'computerHasRoom'],
  ] as const)(
    'starts nothing while what %s used is being read, nor when that fails',
    async (_of, name) => {
      candidates = [7];
      let answer!: { yes: () => void; fail: () => void };
      start({
        [name]: () =>
          new Promise<boolean>((resolve, reject) => {
            answer = {
              yes: () => resolve(true),
              fail: () => reject(new Error('database is locked')),
            };
          }),
      });
      const failing = tick();
      await new Promise((done) => setTimeout(done, 20));
      expect(jobs).toEqual([]);
      answer.fail();
      await failing;
      expect(jobs).toEqual([]);
    },
  );

  it.each(['suspend', 'quit'] as const)(
    'starts nothing when %s comes while what was used is read, and keeps the item',
    async (how) => {
      candidates = [7];
      let asked = 0;
      let answer = () => {};
      const s = start({
        // The first is asked as the turn begins, the second right before the run.
        hasRoom: () =>
          ++asked !== 2 ||
          new Promise<boolean>((r) => (answer = () => r(true))),
      });
      const turn = tick();
      await vi.waitFor(() => expect(asked).toBe(2));
      const over = how === 'quit' ? s.quit() : s.suspend();
      answer();
      await turn;
      await over;
      expect(jobs).toHaveLength(0);
      if (how === 'quit') return;
      now += 60_000;
      await tick();
      expect(jobs).toHaveLength(1);
    },
  );

  it('the limit reached during a run lets it finish and stops the next', async () => {
    candidates = [7, 8];
    results = [
      async () => {
        flags.room = false;
        return { outcome: 'posted', runId: 'r' };
      },
    ];
    const s = start();
    await tick();
    now += 60_000;
    await tick();
    expect(jobs).toHaveLength(1);
    expect(s.status('c1').wait).toBe('limit');
  });
  it('a brain with a broken page reports it and runs the good one', async () => {
    pages = [
      { ok: false, id: 'broken', reason: 'unreadable' },
      { ok: true, bot },
    ];
    candidates = [7];
    const s = start();
    await tick();
    expect(jobs).toHaveLength(1);
    expect(s.status('c1').broken).toEqual([
      { id: 'broken', reason: 'unreadable' },
    ]);
  });
  it('each bot looks for its own kind of work, and its run is its kind’s', async () => {
    const keeper: BotPage = {
      id: 'keeper',
      name: 'Brain keeper',
      kind: 'keeper',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Keep it.',
    };
    pages = [
      { ok: true, bot },
      { ok: true, bot: keeper },
    ];
    settings.c1 = on({
      accepted: { triage: botGrant('triage'), keeper: botGrant('keeper') },
    });
    candidates = [7];
    closed = [3];
    start();
    await tick();
    expect(keeperLooks).toMatchObject([
      {
        since: keeper.since,
        skip: [],
        staleBefore: '2026-12-05T09:30:00.000Z',
      },
    ]);
    expect(jobs.map((j) => [j.bot.id, j.itemId])).toEqual([['triage', 7]]);
    expect(keeperJobs).toEqual([]);
    candidates = [];
    closed = [];
    now += TICK_MS;
    await tick();
    expect(keeperJobs.map((j) => [j.bot.id, j.itemId])).toEqual([
      ['keeper', 3],
    ]);
    expect(jobs).toHaveLength(1);
  });

  it('a bot made of blocks looks with its own tags, where it starts, and its run and try are its own', async () => {
    const guard: BotPage = {
      id: 'scope-guard',
      name: 'Scope guard',
      kind: 'custom',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Guard.',
      blocks: {
        starts: 'new-work-item',
        reads: ['brain', 'work-items'],
        writes: ['comment', 'tags'],
        tags: ['scope-in'],
        creature: 'puffer',
      },
    };
    const closer: BotPage = {
      ...guard,
      id: 'closer',
      blocks: { ...guard.blocks!, starts: 'closed-work-item' },
    };
    pages = [
      { ok: true, bot },
      { ok: true, bot: guard },
      { ok: true, bot: closer },
    ];
    settings.c1 = on({
      accepted: {
        triage: botGrant('triage'),
        'scope-guard': botGrant(guard),
        closer: botGrant(closer),
      },
    });
    candidates = [7];
    customNew = [7, 8];
    customClosed = [3];
    const s = start();
    await tick();
    expect(asked).toEqual([
      'new triaged',
      'stale new triaging',
      'new scope-guard-checked',
      'stale new scope-guard-checking',
      'closed closer-checked',
      'stale closed closer-checking',
    ]);
    candidates = [];
    customNew = [];
    customClosed = [];
    for (let i = 0; i < 3; i += 1) {
      now += TICK_MS;
      await tick();
    }
    // The same item is each bot's own work: Triage's run of 7, and the guard's.
    expect(jobs.map((j) => [j.bot.id, j.itemId])).toEqual([['triage', 7]]);
    expect(customJobs.map((j) => [j.bot.id, j.itemId])).toEqual([
      ['scope-guard', 7],
      ['closer', 3],
      ['scope-guard', 8],
    ]);
    await s.tryItem('c1', 'scope-guard', 9, { name: 'Draft', job: 'Other.' });
    expect(customJobs.at(-1)).toMatchObject({
      itemId: -9,
      draft: true,
      bot: { name: 'Draft', kind: 'custom', blocks: guard.blocks },
    });
  });

  it('a bot that starts on a pull request looks for pull requests, and its run and try are its own', async () => {
    const reviewer: BotPage = {
      id: 'pr-reviewer',
      name: 'Pull request reviewer',
      kind: 'custom',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Review.',
      blocks: {
        starts: 'pull-request',
        reads: ['pull-requests', 'repos'],
        writes: ['pr-comment'],
        tags: [],
        creature: 'crab',
      },
    };
    pages = [
      { ok: true, bot },
      { ok: true, bot: reviewer },
    ];
    settings.c1 = on({
      accepted: {
        triage: botGrant('triage'),
        'pr-reviewer': botGrant(reviewer),
      },
    });
    candidates = [9];
    openPrs = [prKey(9)];
    const s = start();
    await tick();
    // No work item is looked for under the reviewer's name.
    expect(asked).toEqual(['new triaged', 'stale new triaging']);
    expect(prLooks).toEqual([{ bot: 'pr-reviewer', skip: [] }]);
    candidates = [];
    openPrs = [];
    now += TICK_MS;
    await tick();
    // Work item 9 and pull request 9 are two things.
    expect(jobs.map((j) => [j.bot.id, j.itemId])).toEqual([['triage', 9]]);
    expect(prJobs.map((j) => [j.bot.id, j.itemId])).toEqual([
      ['pr-reviewer', prKey(9)],
    ]);
    expect(customJobs).toEqual([]);
    await s.tryItem('c1', 'pr-reviewer', prKey(4));
    expect(prJobs.at(-1)).toMatchObject({ itemId: -prKey(4) });
  });

  it('a bot that starts on a failed build looks for builds, and its run and try are its own', async () => {
    const fixer: BotPage = {
      id: 'ci-fixer',
      name: 'CI fixer',
      kind: 'custom',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Fix.',
      blocks: {
        starts: 'failed-build',
        reads: ['build-log', 'repos'],
        writes: ['fix'],
        tags: [],
        creature: 'shrimp',
      },
    };
    pages = [{ ok: true, bot: fixer }];
    settings.c1 = on({ accepted: { 'ci-fixer': botGrant(fixer) } });
    failedBuilds = [buildKey(31)];
    const s = start();
    await tick();
    expect(asked).toEqual([]);
    failedBuilds = [];
    now += TICK_MS;
    await tick();
    expect(fixJobs.map((j) => [j.bot.id, j.itemId])).toEqual([
      ['ci-fixer', buildKey(31)],
    ]);
    expect(customJobs).toEqual([]);
    expect(prJobs).toEqual([]);
    await s.tryItem('c1', 'ci-fixer', buildKey(40));
    expect(fixJobs.at(-1)).toMatchObject({ itemId: -buildKey(40) });
  });

  it('a bot that starts on a merged pull request looks for those, and its run and try are its own', async () => {
    const wikiKeeper: BotPage = {
      id: 'wiki-keeper',
      name: 'Wiki keeper',
      kind: 'custom',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Keep the wiki true.',
      blocks: {
        starts: 'merged-pull-request',
        reads: ['pull-requests', 'wiki'],
        writes: ['wiki'],
        tags: [],
        creature: 'crab',
      },
    };
    pages = [{ ok: true, bot: wikiKeeper }];
    settings.c1 = on({ accepted: { 'wiki-keeper': botGrant(wikiKeeper) } });
    mergedPrs = [prKey(8)];
    const s = start();
    await tick();
    // Neither work items nor open pull requests are looked for under its name.
    expect(asked).toEqual([]);
    expect(prLooks).toEqual([]);
    mergedPrs = [];
    now += TICK_MS;
    await tick();
    expect(mergedJobs.map((j) => [j.bot.id, j.itemId])).toEqual([
      ['wiki-keeper', prKey(8)],
    ]);
    expect(prJobs).toEqual([]);
    expect(customJobs).toEqual([]);
    await s.tryItem('c1', 'wiki-keeper', prKey(4));
    expect(mergedJobs.at(-1)).toMatchObject({ itemId: -prKey(4) });
  });

  it('a run and a try carry the repository the number counts in', async () => {
    candidates = [];
    const s = start({
      tracker: () => ({
        marks: {
          botCandidates: async () => [{ id: 3, repo: 'web' } as BotItem],
          staleBotClaims: async () => [],
          keeperCandidates: async () => [],
          staleKeeperClaims: async () => [],
        },
      }),
    });
    await tick();
    expect(jobs.map((j) => [j.bot.id, j.itemId, j.repo])).toEqual([
      ['triage', 3, 'web'],
    ]);
    await s.tryItem('c1', 'triage', 3, undefined, undefined, 'api');
    expect(jobs.at(-1)).toMatchObject({ itemId: -3, repo: 'api' });
  });

  it('a bot that left a repository alone says which, runs on the others, and nothing is counted', async () => {
    const wikiKeeper: BotPage = {
      id: 'wiki-keeper',
      name: 'Wiki keeper',
      kind: 'custom',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Keep the wiki true.',
      blocks: {
        starts: 'merged-pull-request',
        reads: ['pull-requests', 'wiki'],
        writes: ['wiki'],
        tags: [],
        creature: 'crab',
      },
    };
    pages = [{ ok: true, bot: wikiKeeper }];
    settings.c1 = on({ accepted: { 'wiki-keeper': botGrant(wikiKeeper) } });
    const notFor = 'Not for web: this repository is archived.';
    let found = [{ itemId: prKey(3), takeOver: false, repo: 'api' }];
    const s = start({ mergedLook: async () => ({ found, notFor }) });
    await tick();
    expect(mergedJobs.map((j) => [j.itemId, j.repo])).toEqual([
      [prKey(3), 'api'],
    ]);
    found = [];
    now += LOOK_MS;
    await tick();
    expect(mergedJobs).toHaveLength(1);
    expect(store.setup('c1').failures).toBe(0);
    expect(s.status('c1')).toMatchObject({
      lookFailed: [],
      notFor: [{ id: 'wiki-keeper', reason: notFor }],
    });
  });

  it('a target given back is left for an hour, unless the person tries it again', async () => {
    candidates = [7];
    results = [
      { outcome: 'failed', kind: 'setup', reason: 'git', runId: 'r' },
      { outcome: 'posted', runId: 'r2' },
    ];
    const s = start();
    await tick();
    await s.lookNow('c1');
    expect(jobs.map((j) => j.itemId)).toEqual([7]);
    // Another target, or the same number in a repository, is not this one.
    s.forget('c1', 'triage', { itemId: 8, repo: null });
    s.forget('c1', 'triage', { itemId: 7, repo: 'web' });
    await s.lookNow('c1');
    expect(jobs).toHaveLength(1);
    s.forget('c1', 'triage', { itemId: 7, repo: null });
    await s.lookNow('c1');
    expect(jobs.map((j) => j.itemId)).toEqual([7, 7]);
  });

  it('a target waits from the moment it is given back until its run ends', async () => {
    const seven = { itemId: 7, repo: null };
    candidates = [8, 7];
    let during: boolean | null = null;
    const s = start({
      triage: async (job) => {
        if (job.itemId === 7) during = s.waits('c1', 'triage', seven);
        return { outcome: 'posted', runId: 'r' };
      },
    });
    expect(s.waits('c1', 'triage', seven)).toBe(false);
    s.forget('c1', 'triage', seven);
    expect(s.waits('c1', 'triage', seven)).toBe(true);
    expect(s.waits('c1', 'guard', seven)).toBe(false);
    expect(s.waits('c1', 'triage', { itemId: 7, repo: 'web' })).toBe(false);
    // Looked for, and second in the line.
    await s.lookNow('c1');
    expect(s.waits('c1', 'triage', seven)).toBe(true);
    await tick();
    expect(during).toBe(true);
    expect(s.waits('c1', 'triage', seven)).toBe(false);
    // A look that does not find it any more: it waits for nothing.
    candidates = [];
    s.forget('c1', 'triage', seven);
    await s.lookNow('c1');
    expect(s.waits('c1', 'triage', seven)).toBe(false);
  });

  it('says which bot is running, before its run is recorded', async () => {
    candidates = [7];
    let seen: unknown = null;
    const s = start({
      triage: async () => {
        seen = s.running();
        return { outcome: 'posted', runId: 'r' };
      },
    });
    await tick();
    expect(seen).toEqual({
      project: 'c1',
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: null,
    });
  });

  it('one bot whose look fails waits with its reason; the others carry on and nothing is counted', async () => {
    const fixer: BotPage = {
      id: 'ci-fixer',
      name: 'CI fixer',
      kind: 'custom',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Fix.',
      blocks: {
        starts: 'failed-build',
        reads: ['build-log', 'repos'],
        writes: ['fix'],
        tags: [],
        creature: 'shrimp',
      },
    };
    pages = [
      { ok: true, bot: fixer },
      { ok: true, bot },
    ];
    settings.c1 = on({
      accepted: { triage: botGrant('triage'), 'ci-fixer': botGrant(fixer) },
    });
    candidates = [7, 8];
    let denied = true;
    const s = start({
      fixLook: async () => {
        if (denied)
          throw new Error('The token cannot read builds (needs Build: Read)');
        return [{ itemId: buildKey(31), takeOver: false }];
      },
    });
    await tick();
    now += TICK_MS;
    await tick();
    expect(jobs.map((j) => j.itemId)).toEqual([7, 8]);
    expect(store.setup('c1').failures).toBe(0);
    expect(s.status('c1').lookFailed).toEqual([
      {
        id: 'ci-fixer',
        reason: 'The token cannot read builds (needs Build: Read)',
      },
    ]);
    denied = false;
    candidates = [];
    now += LOOK_MS;
    await tick();
    expect(s.status('c1').lookFailed).toEqual([]);
    expect(fixJobs.map((j) => j.itemId)).toEqual([buildKey(31)]);
  });
  it('a look that left pull request builds alone (the team cannot be read) says why, and runs what it found', async () => {
    const fixer: BotPage = {
      id: 'ci-fixer',
      name: 'CI fixer',
      kind: 'custom',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Fix.',
      blocks: {
        starts: 'failed-build',
        reads: ['build-log', 'repos'],
        writes: ['fix'],
        tags: [],
        creature: 'shrimp',
      },
    };
    pages = [{ ok: true, bot: fixer }];
    settings.c1 = on({ accepted: { 'ci-fixer': botGrant(fixer) } });
    const s = start({
      fixLook: async () => ({
        found: [{ itemId: buildKey(32), takeOver: false }],
        note: 'the team’s members could not be read',
      }),
    });
    await tick();
    expect(fixJobs.map((j) => j.itemId)).toEqual([buildKey(32)]);
    expect(s.status('c1').lookFailed).toEqual([
      { id: 'ci-fixer', reason: 'the team’s members could not be read' },
    ]);
    expect(store.setup('c1').failures).toBe(0);
  });
  it('when every bot’s look fails, it counts as before', async () => {
    lookFails = new Error('offline');
    const s = start();
    await tick();
    expect(store.setup('c1').failures).toBe(1);
    expect(s.status('c1').wait).toBe('error');
  });
  it('bots take turns in the line: the first bot’s many items do not starve the next bot', async () => {
    const guard: BotPage = {
      id: 'scope-guard',
      name: 'Scope guard',
      kind: 'custom',
      since: '2026-12-02T00:00:00.000Z',
      job: 'Guard.',
      blocks: {
        starts: 'new-work-item',
        reads: ['work-items'],
        writes: ['comment'],
        tags: [],
        creature: 'puffer',
      },
    };
    pages = [
      { ok: true, bot },
      { ok: true, bot: guard },
    ];
    settings.c1 = on({
      accepted: { triage: botGrant('triage'), 'scope-guard': botGrant(guard) },
    });
    candidates = [7, 8, 9];
    customNew = [17, 18];
    start();
    for (let i = 0; i < 5; i += 1) {
      await tick();
      now += TICK_MS;
    }
    expect(runOrder).toEqual([
      'triage 7',
      'scope-guard 17',
      'triage 8',
      'scope-guard 18',
      'triage 9',
    ]);
    // The next look starts the line with the other bot.
    candidates = [10];
    customNew = [19];
    now += LOOK_MS;
    await tick();
    expect(runOrder.at(-1)).toBe('scope-guard 19');
  });
  it('records the since of a bot accepted before it was kept, once; one moved earlier waits for a tick', async () => {
    candidates = [7];
    const s = start();
    await tick();
    expect(noted).toEqual([{ project: 'c1', since: { triage: bot.since } }]);
    expect(jobs).toHaveLength(1);
    now += TICK_MS;
    await tick();
    expect(noted).toHaveLength(1);
    pages = [{ ok: true, bot: { ...bot, since: '2020-01-01T00:00:00.000Z' } }];
    now += LOOK_MS;
    await tick();
    expect(s.status('c1').wait).toBe('needs-tick');
    expect(jobs).toHaveLength(1);
  });
  it('a keeper nobody ticked here is never looked for nor run; the triage bot carries on', async () => {
    const keeper: BotPage = { ...bot, id: 'keeper', kind: 'keeper' };
    pages = [
      { ok: true, bot },
      { ok: true, bot: keeper },
    ];
    candidates = [7, 8];
    closed = [3];
    const s = start();
    await tick();
    expect(s.status('c1').wait).not.toBe('needs-tick');
    expect(jobs.map((j) => j.itemId)).toEqual([7]);
    now += TICK_MS;
    await tick();
    expect(keeperLooks).toEqual([]);
    expect(keeperJobs).toEqual([]);
    expect(jobs.map((j) => j.itemId)).toEqual([7, 8]);
  });
  it('with no bot ticked at all nothing runs, as at the first switch-on', async () => {
    const keeper: BotPage = { ...bot, id: 'keeper', kind: 'keeper' };
    pages = [
      { ok: true, bot },
      { ok: true, bot: keeper },
    ];
    settings.c1 = on({ accepted: {} });
    candidates = [7];
    closed = [3];
    const s = start();
    await tick();
    expect(s.status('c1').wait).toBe('needs-tick');
    expect(looks).toEqual([]);
    expect(keeperLooks).toEqual([]);
    expect(jobs).toEqual([]);
  });

  it('an item waiting for a bot that was switched off since the look is dropped', async () => {
    const keeper: BotPage = { ...bot, id: 'keeper', kind: 'keeper' };
    pages = [
      { ok: true, bot },
      { ok: true, bot: keeper },
    ];
    settings.c1 = on({
      accepted: { triage: botGrant('triage'), keeper: botGrant('keeper') },
    });
    candidates = [7];
    closed = [3];
    start();
    await tick();
    settings.c1 = on({ off: ['keeper'] });
    candidates = [];
    now += TICK_MS;
    await tick();
    expect(keeperJobs).toEqual([]);
  });

  it('projects take turns: the one that ran longest ago goes first', async () => {
    settings = { c1: on(), c2: on() };
    candidates = [7, 8, 9];
    start();
    await tick();
    now += 60_000;
    await tick();
    expect(jobs.map((j) => j.project)).toEqual(['c1', 'c2']);
  });
  it('look now looks before the five minutes are over', async () => {
    const s = start();
    await tick();
    candidates = [7];
    await s.lookNow('c1');
    expect(jobs).toHaveLength(1);
  });
  it('after quit nothing starts', async () => {
    candidates = [7];
    const s = start();
    await s.quit();
    await tick();
    expect(jobs).toEqual([]);
  });
});

describe('a bot that is removed', () => {
  const other: BotPage = {
    ...bot,
    id: 'other',
    name: 'Other',
    kind: 'custom',
    blocks: {
      starts: 'new-work-item',
      reads: ['work-items'],
      writes: ['comment'],
      tags: [],
      creature: 'puffer',
    },
  };
  /** The next Triage run goes until it is stopped. */
  const untilStopped = () =>
    results.push(
      () =>
        new Promise<BotResult>((resolve) =>
          jobs
            .at(-1)!
            .signal.addEventListener('abort', () =>
              resolve({ outcome: 'stopped', runId: 'r' }),
            ),
        ),
    );
  const started = () =>
    vi.waitFor(() => expect(jobs).toHaveLength(1), { timeout: 15_000 });
  beforeEach(() => {
    pages = [
      { ok: true, bot },
      { ok: true, bot: other },
    ];
    settings.c1 = on({
      accepted: { triage: botGrant(bot), other: botGrant(other) },
    });
  });

  it('its run stops and its line is emptied; the other bot’s line is kept', async () => {
    candidates = [7, 8];
    customNew = [21, 22];
    untilStopped();
    const s = start();
    const running = tick();
    await started();
    await s.dropBot('c1', 'triage');
    await running;
    expect(jobs[0].signal.aborted).toBe(true);
    expect(s.running()).toBeNull();
    const waits = (botId: string, itemId: number) =>
      s.waits('c1', botId, { itemId, repo: null });
    expect(waits('triage', 8)).toBe(false);
    expect(waits('other', 21) && waits('other', 22)).toBe(true);
    pages = [{ ok: true, bot: other }];
    for (let i = 0; i < 2; i += 1) {
      now += TICK_MS;
      await tick();
    }
    // Item 7 is left for nobody but the bot that is gone.
    expect(runOrder).toEqual(['triage 7', 'other 21', 'other 22']);
  });
  it('put back to practising while the look goes, nothing starts live; the next look finds the item', async () => {
    pages = [{ ok: true, bot }];
    const live: string[] = [];
    let end!: () => void;
    let looks = 0;
    start({
      tracker: () =>
        ({
          marks: {
            staleBotClaims: async () => [],
            botCandidates: async () => {
              if ((looks += 1) === 1)
                await new Promise<void>((resolve) => (end = resolve));
              return [item(7)];
            },
          },
        }) as never,
      triage: async () => {
        live.push('live');
        return { outcome: 'posted', runId: 'x' };
      },
      tryItem: async () => {
        live.push('practice');
        return { outcome: 'tried', runId: 'y' };
      },
    });
    const looking = tick();
    await vi.waitFor(() => expect(end).toBeDefined());
    pages = [{ ok: true, bot: { ...bot, shadow: true } }];
    end();
    await looking;
    expect(live).toEqual([]);
    now += LOOK_MS;
    await tick();
    expect(live).toEqual(['practice']);
  });
  it('says whether the run that is going is a practice run, before it has its record', async () => {
    pages = [{ ok: true, bot: { ...bot, shadow: true } }];
    candidates = [7];
    let end!: () => void;
    const s = start({
      tryItem: () =>
        new Promise((resolve) => {
          end = () => resolve({ outcome: 'tried', runId: 'y' });
        }),
    });
    const running = tick();
    await vi.waitFor(() => expect(end).toBeDefined());
    expect(s.running()).toMatchObject({ botId: 'triage', practice: true });
    end();
    await running;
  });
  it('another bot’s run goes on', async () => {
    candidates = [7];
    untilStopped();
    const s = start();
    const running = tick();
    await started();
    await s.dropBot('c1', 'other');
    await s.dropBot('c2', 'triage');
    expect(jobs[0].signal.aborted).toBe(false);
    await s.stopRun();
    await running;
  });
  it('a try of it stops, and one that waits its turn does not start', async () => {
    const tryItem = async (job: TriageJob): Promise<BotResult> => {
      jobs.push(job);
      return new Promise((resolve) =>
        job.signal.addEventListener('abort', () =>
          resolve({ outcome: 'stopped', runId: 'try' }),
        ),
      );
    };
    const s = start({ tryItem });
    const first = s.tryItem('c1', 'triage', 9);
    await started();
    const second = s.tryItem('c1', 'triage', 10);
    const refused = expect(second).rejects.toThrow(
      'That bot is not in the brain',
    );
    pages = [{ ok: true, bot: other }];
    await s.dropBot('c1', 'triage');
    expect((await first).outcome).toBe('stopped');
    await refused;
    expect(jobs).toHaveLength(1);
  });
  it('a removal that comes with a sync stops the run at the next minute, and drops what was kept', async () => {
    candidates = [7];
    untilStopped();
    start();
    const running = tick();
    await started();
    void tick();
    await new Promise((r) => setTimeout(r, 20));
    expect(jobs[0].signal.aborted).toBe(false);
    pages = [{ ok: true, bot: other }];
    void tick();
    await running;
    expect(jobs[0].signal.aborted).toBe(true);
    expect(settings.c1.accepted).toEqual({ other: botGrant(other) });
  });
  it('a try of a bot that is being made is no removed bot’s', async () => {
    const made: BotPage = { ...bot, id: 'made' };
    let end!: (r: BotResult) => void;
    const s = start({
      tryItem: (job) => {
        jobs.push(job);
        return new Promise((resolve) => (end = resolve));
      },
    });
    const tried = s.tryItem('c1', 'made', 9, undefined, made);
    await started();
    void tick();
    await new Promise((r) => setTimeout(r, 20));
    await s.dropBot('c1', 'made');
    expect(jobs[0].signal.aborted).toBe(false);
    end({ outcome: 'tried', runId: 'try' });
    await tried;
  });
  it('gone and added again by a colleague, it needs an OK again with no screen opened', async () => {
    settings.c1 = {
      ...settings.c1,
      agents: { triage: MODEL, other: MODEL, [NEW_BOT]: MODEL },
      limits: { triage: 5 },
    };
    start();
    pages = [{ ok: true, bot: other }];
    await tick();
    expect(settings.c1).toMatchObject({
      accepted: { other: botGrant(other) },
      agents: { other: MODEL, [NEW_BOT]: MODEL },
      limits: {},
    });
    pages = [
      { ok: true, bot },
      { ok: true, bot: other },
    ];
    candidates = [7];
    now += LOOK_MS;
    await tick();
    expect(jobs).toEqual([]);
  });
  it.each([
    ['git failed', () => ((readFails = true), (pages = []))],
    [
      'the page cannot be read',
      () => {
        pages = [
          { ok: false, id: 'triage', reason: 'unreadable' },
          { ok: true, bot: other },
        ];
      },
    ],
  ] as const)('keeps everything, and the run, when %s', async (_why, go) => {
    candidates = [7];
    untilStopped();
    const s = start();
    const running = tick();
    await started();
    const kept = settings.c1;
    go();
    void tick();
    await new Promise((r) => setTimeout(r, 20));
    expect(jobs[0].signal.aborted).toBe(false);
    await s.stopRun();
    await running;
    now += TICK_MS;
    await tick();
    expect(settings.c1.accepted).toEqual(kept.accepted);
  });
  it('keeps everything when the project has no brain', async () => {
    const kept = settings.c1.accepted;
    start({ project: () => ({ place: 'Shellie', brainDir: null, onFor }) });
    await tick();
    expect(settings.c1.accepted).toEqual(kept);
  });
});

describe('two bots on two models', () => {
  const OTHER = 'claude-code:haiku';
  const guard: BotPage = {
    id: 'guard',
    name: 'Guard',
    kind: 'custom',
    since: '2026-12-02T00:00:00.000Z',
    job: 'Guard.',
    blocks: {
      starts: 'new-work-item',
      reads: ['work-items'],
      writes: ['comment'],
      tags: [],
      creature: 'puffer',
    },
  };
  const both = (over: Partial<BotsSettings> = {}) =>
    on({
      accepted: { triage: botGrant(bot), guard: botGrant(guard) },
      agents: { guard: OTHER },
      ...over,
    });
  const failed = (
    kind: BotResult['kind'],
    reason = 'It is signed out',
  ): BotResult => ({ outcome: 'failed', kind, reason, runId: 'r' });
  /** A run of the bot that ended now and used this much. */
  const usedNow = async (botId: string, tokens: number) => {
    const at = new Date(now).toISOString();
    const run: BotRun = {
      id: `u${botId}${now}`,
      botId,
      itemId: 1,
      itemTitle: 'x',
      startedAt: at,
      endedAt: null,
      outcome: 'running',
      reason: null,
      sessionId: null,
      model: MODEL,
      tokens: null,
      eur: null,
      report: null,
      comment: null,
      notes: [],
      read: [],
      posted: false,
      feedback: null,
    };
    await store.start('c1', run);
    await store.finish('c1', run.id, {
      endedAt: at,
      tokens,
      outcome: 'failed',
    });
  };
  beforeEach(() => {
    pages = [
      { ok: true, bot },
      { ok: true, bot: guard },
    ];
    settings.c1 = both();
  });

  it('each runs with its own model', async () => {
    candidates = [7];
    customNew = [17];
    start();
    await tick();
    now += TICK_MS;
    await tick();
    expect(jobs.map((j) => j.model)).toEqual([MODEL]);
    expect(customJobs.map((j) => j.model)).toEqual([OTHER]);
  });

  it('one model failing five times switches off its own bots only; the other bot’s line is kept', async () => {
    candidates = [7, 8];
    customNew = [17, 18];
    results = Array.from({ length: 5 }, () => failed('agent'));
    const s = start();
    await tick();
    expect(runOrder).toEqual(['triage 7']);
    expect(store.modelSetup('c1', MODEL).failures).toBe(1);
    // Without a new look: Triage’s other item is gone from the line, the guard’s are not.
    for (let i = 0; i < 3; i += 1) {
      now += TICK_MS;
      await tick();
    }
    expect(looks).toHaveLength(2);
    expect(runOrder).toEqual(['triage 7', 'guard 17', 'guard 18']);
    customNew = [];
    for (let i = 0; i < 4; i += 1) {
      now += ITEM_SKIP_MS + TICK_MS;
      candidates = [20 + i];
      await tick();
    }
    expect(store.modelSetup('c1', MODEL).off).toBe('It is signed out');
    expect(store.setup('c1')).toEqual({ failures: 0, lastAt: null, off: null });
    now += ITEM_SKIP_MS + TICK_MS;
    customNew = [19];
    const ran = jobs.length;
    await tick();
    expect(jobs).toHaveLength(ran);
    expect(runOrder.at(-1)).toBe('guard 19');
    expect(s.status('c1').held).toEqual([
      { id: 'triage', hold: 'agent-off', reason: 'It is signed out' },
    ]);
  });

  it('two failures of a model hold its bots for an hour, not the project', async () => {
    await store.modelFailed('c1', MODEL, 'x');
    await store.modelFailed('c1', MODEL, 'x');
    candidates = [7];
    customNew = [17];
    const s = start();
    await tick();
    expect(runOrder).toEqual(['guard 17']);
    expect(s.holdOfBot('c1', bot).hold).toBe('agent-waits');
    expect(s.holdOfBot('c1', guard)).toEqual({ hold: null, reason: null });
    customNew = [];
    now += SETUP_BACKOFF_MS;
    await tick();
    expect(runOrder).toEqual(['guard 17', 'triage 7']);
    // It answered: its failures are over.
    expect(store.modelSetup('c1', MODEL).failures).toBe(0);
  });

  it('an item one agent failed on is not kept from a bot with another agent', async () => {
    candidates = [7];
    customNew = [7];
    results = [failed('agent')];
    start();
    await tick();
    now += LOOK_MS;
    await tick();
    expect(runOrder).toEqual(['triage 7', 'guard 7']);
    expect(jobs).toHaveLength(1);
  });

  it('another model answering switches every bot on that model off at once, and no bot on another', async () => {
    const third: BotPage = { ...guard, id: 'third' };
    pages.push({ ok: true, bot: third });
    settings.c1 = both({
      accepted: {
        triage: botGrant(bot),
        guard: botGrant(guard),
        third: botGrant(third),
      },
    });
    candidates = [7, 8];
    customNew = [17];
    results = [failed('agent', WRONG_MODEL)];
    const s = start();
    await tick();
    expect(store.modelSetup('c1', MODEL).off).toBe(WRONG_MODEL);
    expect(store.setup('c1').off).toBeNull();
    // Shown at once, not only a minute later.
    expect(s.status('c1').held).toEqual([
      { id: 'triage', hold: 'agent-off', reason: WRONG_MODEL },
      { id: 'third', hold: 'agent-off', reason: WRONG_MODEL },
    ]);
    for (let i = 0; i < 3; i += 1) {
      now += TICK_MS;
      await tick();
    }
    expect(runOrder).toEqual(['triage 7', 'guard 17']);
  });

  it('the tracker failing five times still switches the project off', async () => {
    candidates = [7];
    results = Array.from({ length: 5 }, () => failed('setup', 'no sign-in'));
    const s = start();
    for (let i = 0; i < 5; i += 1) {
      await tick();
      now += ITEM_SKIP_MS + TICK_MS;
    }
    expect(store.setup('c1').off).toBe('no sign-in');
    expect(store.modelSetup('c1', MODEL).failures).toBe(0);
    customNew = [17];
    await tick();
    expect(s.status('c1').wait).toBe('switched-off');
    expect(customJobs).toEqual([]);
  });

  it('a limit stop counts nothing, backs off nothing and leaves the item first in the line', async () => {
    candidates = [7, 8];
    results = [
      async () => {
        flags.room = false;
        return failed('limit', 'Stopped at today’s limit');
      },
    ];
    const s = start();
    await tick();
    const none = { failures: 0, lastAt: null, off: null };
    expect(store.setup('c1')).toEqual(none);
    expect(store.modelSetup('c1', MODEL)).toEqual(none);
    now += TICK_MS;
    await tick();
    expect(jobs).toHaveLength(1);
    expect(s.status('c1').wait).toBe('limit');
    flags.room = true;
    now += TICK_MS;
    await tick();
    // From the line as it was: both bots looked once.
    expect(looks).toHaveLength(2);
    expect(jobs.map((j) => j.itemId)).toEqual([7, 7]);
  });

  it('a bot at its own limit waits alone, keeps its place, and runs after midnight', async () => {
    now = new Date(2026, 11, 5, 23, 50).getTime();
    settings.c1 = both({ limits: { triage: 1000 } });
    candidates = [7];
    customNew = [17];
    results = [
      async () => {
        await usedNow('triage', 1000);
        return failed('limit');
      },
    ];
    const s = start();
    await tick();
    expect(s.status('c1').held).toEqual([
      { id: 'triage', hold: 'bot-limit', reason: BOT_USED_UP },
    ]);
    for (let i = 0; i < 2; i += 1) {
      now += TICK_MS;
      await tick();
    }
    expect(runOrder).toEqual(['triage 7', 'guard 17']);
    customNew = [];
    // Its item is still in the line.
    expect(s.waits('c1', 'triage', { itemId: 7, repo: null })).toBe(true);
    now = new Date(2026, 11, 6, 0, 1).getTime();
    await tick();
    expect(runOrder.at(-1)).toBe('triage 7');
  });

  it('a bot whose model has no price waits alone under a euro limit', async () => {
    settings.c1 = both({ limit: { kind: 'eur', perDay: 2 } });
    candidates = [7];
    customNew = [17];
    const s = start({ modelPriced: (m) => m === OTHER });
    await tick();
    now += TICK_MS;
    await tick();
    expect(runOrder).toEqual(['guard 17']);
    // The others’ looks go on; no work is looked for under its name.
    expect(asked).not.toContain('new triaged');
    expect(s.status('c1').held).toEqual([
      { id: 'triage', hold: 'no-price', reason: NO_PRICE },
    ]);
    await expect(s.tryItem('c1', 'triage', 9)).rejects.toThrow(NO_PRICE);
    settings.c1 = both({ limit: { kind: 'tokens', perDay: 1000 } });
    customNew = [];
    now += LOOK_MS;
    await tick();
    expect(runOrder).toContain('triage 7');
  });

  it('a model changed during a run counts from the next one; the failure is the old model’s', async () => {
    candidates = [7, 8];
    results = [
      async () => {
        settings.c1 = both({ agents: { guard: OTHER, triage: OTHER } });
        return failed('agent', WRONG_MODEL);
      },
    ];
    start();
    await tick();
    now += TICK_MS;
    await tick();
    expect(jobs.map((j) => [j.itemId, j.model])).toEqual([
      [7, MODEL],
      [8, OTHER],
    ]);
    expect(store.modelSetup('c1', MODEL).off).toBe(WRONG_MODEL);
    expect(store.modelSetup('c1', OTHER).off).toBeNull();
  });

  it('a model changed while the look goes is the one the run starts with; none left starts nothing', async () => {
    candidates = [7];
    let during = () => {
      settings.c1 = both({ agents: { triage: OTHER } });
    };
    const s = start({
      modelKnown: () => true,
      releaseOwnClaims: async () => during(),
    });
    await tick();
    expect(jobs.map((j) => j.model)).toEqual([OTHER]);
    during = () => undefined;
    // The person’s choice goes, and with it the default, after the scheduler let the bot through.
    candidates = [8];
    now += LOOK_MS;
    const look = store.looked.bind(store);
    store.looked = async (p) => {
      settings.c1 = both({ model: null, testedModel: null, agents: {} });
      await look(p);
    };
    await tick();
    expect(jobs).toHaveLength(1);
    expect(s.holdOfBot('c1', bot).hold).toBe('no-model');
  });

  const same = (now: BotsSettings) => now;
  it.each<[string, (now: BotsSettings) => BotsSettings, string]>([
    ['bots switched off', (x) => ({ ...x, enabled: false }), 'off'],
    ['bots paused', (x) => ({ ...x, paused: true }), 'paused'],
    ['this bot off', (x) => ({ ...x, off: ['triage'] }), 'nothing-new'],
    ['the OK gone', (x) => ({ ...x, accepted: {} }), 'nothing-new'],
    ['the team paused', same, 'team-paused'],
  ])(
    '%s while the look goes: nothing runs, and the item keeps its place',
    async (what, change, wait) => {
      candidates = [7];
      const before = settings.c1;
      const look = store.looked.bind(store);
      store.looked = async (p) => {
        settings.c1 = change(settings.c1);
        flags.teamPaused = what === 'the team paused';
        await look(p);
      };
      const s = start();
      await tick();
      expect(runOrder).toEqual([]);
      expect(s.status('c1').wait).toBe(wait);
      expect(s.waits('c1', 'triage', { itemId: 7, repo: null })).toBe(true);
      settings.c1 = before;
      flags.teamPaused = false;
      now += TICK_MS;
      await tick();
      expect(runOrder).toEqual(['triage 7']);
      expect(looks).toHaveLength(2);
    },
  );

  it('a run without the agent leaves the model’s failures counted', async () => {
    await store.modelFailed('c1', MODEL, 'x');
    candidates = [7, 8];
    results = [{ outcome: 'posted', runId: 'r', noAgent: true }];
    settings.c1 = both({ off: ['guard'] });
    start();
    await tick();
    expect(store.modelSetup('c1', MODEL).failures).toBe(1);
    now += TICK_MS;
    await tick();
    expect(store.modelSetup('c1', MODEL).failures).toBe(0);
  });

  it('bots stopped and turned on again: only the one a colleague changed meanwhile waits', async () => {
    settings.c1 = both({ enabled: false });
    pages = [
      { ok: true, bot },
      {
        ok: true,
        bot: {
          ...guard,
          blocks: {
            ...guard.blocks!,
            writes: ['comment', 'tags'],
            tags: ['x'],
          },
        },
      },
    ];
    candidates = [7];
    customNew = [17];
    start();
    await tick();
    expect(runOrder).toEqual([]);
    settings.c1 = { ...settings.c1, enabled: true };
    await tick();
    now += TICK_MS;
    await tick();
    expect(runOrder).toEqual(['triage 7']);
  });

  describe('beside a bot that is not looked for', () => {
    const fixer: BotPage = {
      ...guard,
      id: 'ci-fixer',
      blocks: {
        starts: 'failed-build',
        reads: ['build-log', 'repos'],
        writes: ['fix'],
        tags: [],
        creature: 'shrimp',
      },
    };
    let fixLooks: number;
    let fails: Error;
    const go = () =>
      start({
        fixLook: async () => {
          fixLooks += 1;
          throw fails;
        },
      });
    beforeEach(async () => {
      fixLooks = 0;
      pages = [
        { ok: true, bot },
        { ok: true, bot: fixer },
      ];
      settings.c1 = both({
        accepted: { triage: botGrant(bot), 'ci-fixer': botGrant(fixer) },
        limits: { triage: 10 },
      });
    });
    const held = () => usedNow('triage', 10);

    it.each([
      ['any error', new Error('no Build read')],
      // As Azure DevOps answers a token without the right: 401, like a token that is no good.
      ['a refused token', new TrackerError('unauthorized', 'no Build read')],
    ])(
      'a look that fails is that bot’s own, and not repeated every minute: %s',
      async (_what, error) => {
        fails = error;
        const s = go();
        for (let i = 0; i < 6; i += 1) {
          await held();
          await tick();
          now += 61 * 60_000;
        }
        expect(fixLooks).toBe(6);
        expect(store.setup('c1')).toEqual({
          failures: 0,
          lastAt: null,
          off: null,
        });
        expect(s.status('c1')).toMatchObject({
          wait: 'nothing-new',
          lookFailed: [{ id: 'ci-fixer', reason: 'no Build read' }],
        });
        await held();
        await tick();
        now += TICK_MS;
        await tick();
        expect(fixLooks).toBe(7);
      },
    );
    it('so it is beside a practising bot that had its five runs today', async () => {
      pages[0] = { ok: true, bot: { ...bot, shadow: true } };
      settings.c1 = { ...settings.c1, limits: {} };
      for (let i = 0; i < 5; i += 1) {
        const at = new Date(now).toISOString();
        await usedNow('triage', 1);
        await store.finish('c1', `utriage${now}`, {
          startedAt: at,
          shadow: true,
        });
        now += 1;
      }
      fails = new Error('no Build read');
      go();
      await tick();
      expect(fixLooks).toBe(1);
      expect(store.setup('c1').failures).toBe(0);
    });
    it.each([
      new TrackerError('unreachable', 'offline'),
      new TrackerRateLimited('later'),
    ])('a network that is down still counts for the project: %s', async (e) => {
      fails = e;
      await held();
      const s = go();
      await tick();
      expect(store.setup('c1').failures).toBe(1);
      expect(s.status('c1').wait).toBe('error');
    });
  });

  it('a target given back to a held bot waits until that bot looks again', async () => {
    const seven = { itemId: 7, repo: null };
    await store.modelOff('c1', MODEL, 'why');
    const s = start();
    s.forget('c1', 'triage', seven);
    await s.lookNow('c1');
    expect(s.waits('c1', 'triage', seven)).toBe(true);
    await store.clearModel('c1', MODEL);
    await s.lookNow('c1');
    expect(s.waits('c1', 'triage', seven)).toBe(false);
  });

  it('a try runs with the bot’s own model, and is refused with the reason it is held for', async () => {
    const s = start();
    await s.tryItem('c1', 'guard', 9);
    expect(customJobs.at(-1)?.model).toBe(OTHER);
    // A person may try a bot whose agent only waits.
    await store.modelFailed('c1', OTHER, 'x');
    await store.modelFailed('c1', OTHER, 'x');
    await s.tryItem('c1', 'guard', 9);
    expect(customJobs).toHaveLength(2);
    // What stands behind that wait still holds.
    settings.c1 = both({ limits: { guard: 10 } });
    await usedNow('guard', 10);
    await expect(s.tryItem('c1', 'guard', 9)).rejects.toThrow(BOT_USED_UP);
    settings.c1 = both();
    await store.modelOff('c1', OTHER, WRONG_MODEL);
    await expect(s.tryItem('c1', 'guard', 9)).rejects.toThrow(WRONG_MODEL);
    expect(customJobs).toHaveLength(2);
  });

  it('a try of the bot being made uses the model chosen for it, and has no limit', async () => {
    settings.c1 = both({
      agents: { [NEW_BOT]: OTHER },
      limits: { made: 1 },
    });
    await usedNow('made', 5);
    const s = start();
    const made: BotPage = { ...guard, id: 'made' };
    await s.tryItem('c1', 'made', 9, undefined, made);
    expect(customJobs.at(-1)).toMatchObject({
      model: OTHER,
      bot: { id: 'made' },
    });
  });

  it('a list not read yet holds the bot for that minute only, and a try reads it first', async () => {
    candidates = [7];
    let known = false;
    const s = start({
      modelKnown: (m) => known || m === OTHER || null,
      readModels: async () => {
        known = true;
      },
    });
    await tick();
    expect(s.holdOfBot('c1', bot).hold).toBe('models-unread');
    expect(store.modelSetup('c1', MODEL).failures).toBe(0);
    await s.tryItem('c1', 'triage', 9);
    expect(jobs.map((j) => j.itemId)).toEqual([-9]);
    now += LOOK_MS;
    await tick();
    expect(jobs.map((j) => j.itemId)).toEqual([-9, 7]);
  });
});

describe('whether a build may go on', () => {
  const page = { ...bot, id: 'implementer', kind: 'implementer' } as BotPage;
  const mine = (over: Partial<BotsSettings> = {}) =>
    on({
      agents: { implementer: MODEL },
      accepted: { implementer: botGrant(page, MODEL) },
      acceptedSince: { implementer: page.since },
      ...over,
    });
  beforeEach(() => {
    pages = [{ ok: true, bot: page }];
    settings.c1 = mine();
  });
  const ask = async (practising = false, model = MODEL) => {
    const s = await start();
    return s.buildBlock({
      project: 'c1',
      bot: 'implementer',
      model,
      practising,
    });
  };
  it('goes by the model of the build: an OK for Claude Code holds one with OpenCode, and lets its own go on', async () => {
    settings.c1 = mine({ accepted: { implementer: botGrant(page) } });
    expect(await ask()).toEqual({ wait: 'needs-tick', stops: true });
    expect(await ask(false, 'claude-code:haiku')).toBeNull();
  });
  it('a real build stops when its bot is back to practising; one that practises goes on', async () => {
    pages = [{ ok: true, bot: { ...page, shadow: true } }];
    expect(await ask()).toEqual({ wait: 'practising', stops: true });
    expect(await ask(true)).toBeNull();
  });
  it('whatever the short runs used, and beside a dream', async () => {
    flags.room = false;
    flags.computerRoom = false;
    flags.dream = true;
    expect(await ask()).toBeNull();
  });
  it.each<[string, boolean, () => void]>([
    ['paused', true, () => (settings.c1 = mine({ paused: true }))],
    ['off', true, () => (settings.c1 = mine({ enabled: false }))],
    ['needs-tick', true, () => (settings.c1 = mine({ accepted: {} }))],
    [
      'needs-tick',
      true,
      () =>
        (settings.c1 = mine({
          accepted: { implementer: GRANT_BEFORE_BUILDS },
        })),
    ],
    ['no-bot', true, () => (settings.c1 = mine({ off: ['implementer'] }))],
    ['team-paused', true, () => (flags.teamPaused = true)],
    // The pages could not be read this once.
    [
      'no-bot',
      false,
      () => {
        readFails = true;
        pages = [];
      },
    ],
    ['agents-busy', false, () => (flags.working = true)],
    ['battery', false, () => (flags.battery = true)],
  ])('%s; it stops one under way: %s', async (wait, stops, change) => {
    change();
    expect(await ask()).toEqual({ wait, stops });
  });
});

describe('what a person starts on an item', () => {
  const implementer: BotPage = {
    ...bot,
    id: 'implementer',
    name: 'Implementer',
    kind: 'implementer',
  };
  const ok = (b: BotPage) => ({ ok: true as const, bot: b });
  const both = (over: Partial<BotsSettings> = {}) =>
    on({
      accepted: {
        triage: botGrant('triage'),
        implementer: botGrant(implementer),
      },
      ...over,
    });
  let n = 0;
  const press = (
    s: ReturnType<typeof start>,
    itemId: number,
    botId = 'triage',
    project = 'c1',
  ) =>
    s.start(project, botId, {
      itemId,
      repo: null,
      title: `Item ${itemId}`,
      id: `w${(n += 1)}`,
    });
  const rest = async (s: ReturnType<typeof start>) => {
    for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
    while (s.busy()) await new Promise((r) => setTimeout(r, 1));
  };
  const how = () =>
    store.wishes('c1').map((w) => [w.itemId, w.ended?.why ?? !!w.ended]);
  beforeEach(() => {
    pages = [ok(bot), ok(implementer)];
    settings = { c1: both() };
  });

  it('runs at once, before any look, and before what the bots found', async () => {
    const s = start();
    candidates = [1, 2];
    await tick();
    expect(await press(s, 7)).toEqual({ ok: true });
    await rest(s);
    expect(runOrder).toEqual(['triage 1', 'triage 7']);
    expect(jobs[1]).toMatchObject({ itemId: 7, takeOver: true });
    expect(jobs[1].wish).toBeDefined();
    expect(how()).toEqual([[7, true]]);
    await tick();
    expect(runOrder).toEqual(['triage 1', 'triage 7', 'triage 2']);
  });

  it('goes after what runs now, in the order they were pressed', async () => {
    const s = start();
    let free = () => undefined as void;
    results = [
      () =>
        new Promise((r) => {
          free = () => r({ outcome: 'posted', runId: 'a' });
        }),
    ];
    await press(s, 1);
    await vi.waitFor(() => expect(jobs).toHaveLength(1));
    now += 1;
    await press(s, 2);
    now += 1;
    await press(s, 3, 'implementer');
    expect(s.line().map((w) => w.wish.itemId)).toEqual([2, 3]);
    // The one at work is no longer in line, and a second start of it is refused.
    expect(await press(s, 1)).toMatchObject({ ok: false });
    await s.startOff('c1', { itemId: 2, repo: null });
    free();
    await rest(s);
    expect(jobs.map((j) => j.itemId)).toEqual([1]);
    expect(implementJobs.map((j) => j.itemId)).toEqual([3]);
    expect(how()).toEqual([
      [1, true],
      [3, true],
    ]);
  });

  it('a double press makes one start', async () => {
    const s = start();
    const two = await Promise.all([press(s, 7), press(s, 7)]);
    await rest(s);
    expect(two.filter((r) => r.ok)).toHaveLength(1);
    expect(jobs).toHaveLength(1);
  });

  it('does not wait for an agent at work, the battery, a dream or a day of practice', async () => {
    flags = { ...flags, working: true, battery: true, dream: true };
    pages = [ok({ ...bot, shadow: true })];
    const s = start();
    for (const id of [1, 2, 3, 4, 5]) {
      now += 1;
      await press(s, id);
    }
    await rest(s);
    // A bot that practises runs as its try.
    expect(jobs.map((j) => j.itemId)).toEqual([-1, -2, -3, -4, -5]);
    expect(jobs[0]).toMatchObject({ shadow: true });
  });

  it('its runs are not those of the day of a bot that practises, and its item is done', () => {
    const at = new Date(now).toISOString();
    const run = (id: string, wish?: string) =>
      ({
        id,
        botId: 'triage',
        itemId: Number(id),
        shadow: true,
        startedAt: at,
        outcome: 'tried',
        ...(wish ? { wish } : {}),
      }) as BotRun;
    expect(
      shadowDone(
        { runs: () => [run('1'), run('2', 'w')] },
        'c1',
        'triage',
        now,
      ),
    ).toEqual({ targets: ['1', '2'], today: 1 });
  });

  it('is refused while the bots are paused, off, without an OK, a model or room', async () => {
    const s = start();
    const why = async (botId = 'triage') => {
      const r = await press(s, 7, botId);
      return r.ok ? null : r.reason;
    };
    settings.c1 = both({ paused: true });
    expect(await why()).toBe('Bots are paused on this computer.');
    flags.teamPaused = true;
    expect(await why()).toBe('A colleague paused the bots for the whole team.');
    flags.teamPaused = false;
    settings.c1 = both({ off: ['triage'] });
    expect(await why()).toBe('Triage is switched off on this computer.');
    settings.c1 = both({ accepted: {} });
    expect(await why()).toMatch(/needs your OK/);
    settings.c1 = both({ model: null });
    expect(await why()).toBe('Choose a model first.');
    settings.c1 = both();
    flags.room = false;
    expect(await why()).toMatch(/project’s limit/);
    flags.room = true;
    flags.computerRoom = false;
    expect(await why()).toMatch(/computer’s limit/);
    flags.computerRoom = true;
    settings.c1 = both({ enabled: false });
    expect(await why()).not.toBeNull();
    expect(await s.startable('c1')).toEqual([]);
    expect(store.wishes('c1')).toEqual([]);
  });

  it('gives the menu its bots, with the reason only for an item', async () => {
    const custom: BotPage = { ...bot, id: 'scope', kind: 'custom' };
    pages = [ok({ ...bot, shadow: true }), ok(implementer), ok(custom)];
    const s = start({
      itemBlocked: async (o) =>
        o.bot.kind === 'triage' ? 'Triage has done this item already.' : null,
      buildGate: () => ({ why: 'turn', says: null }),
    });
    expect(await s.startable('c1')).toEqual([
      {
        botId: 'implementer',
        name: 'Implementer',
        kind: 'implementer',
        practising: false,
        why: null,
      },
      {
        botId: 'triage',
        name: 'Triage',
        kind: 'triage',
        practising: true,
        why: null,
      },
    ]);
    const [builds, rates] = await s.startable('c1', { itemId: 7, repo: null });
    // Another build is no reason: the start waits in line for it.
    expect(builds.why).toBeNull();
    expect(rates.why).toBe('Triage has done this item already.');
  });

  it('the Implementer waits for the lane and says so, another bot passes it, and it goes when the lane is free', async () => {
    let taken = true;
    const s = start({
      buildGate: () => (taken ? { why: 'turn', says: null } : null),
    });
    await press(s, 7, 'implementer');
    now += 1;
    await press(s, 8);
    await rest(s);
    expect(jobs.map((j) => j.itemId)).toEqual([8]);
    expect(implementJobs).toEqual([]);
    expect(s.line()).toMatchObject([
      { wish: { itemId: 7 }, why: expect.stringMatching(/one item at a time/) },
    ]);
    taken = false;
    s.kick();
    await rest(s);
    expect(implementJobs.map((j) => j.itemId)).toEqual([7]);
  });

  it('a limit that is used up meanwhile keeps it in line, with why', async () => {
    let taken = true;
    const s = start({
      buildGate: () => (taken ? { why: 'turn', says: null } : null),
    });
    await press(s, 7, 'implementer');
    flags.room = false;
    taken = false;
    await tick();
    expect(implementJobs).toEqual([]);
    expect(s.line()[0].why).toMatch(/project’s limit/);
    flags.room = true;
    await tick();
    expect(implementJobs).toHaveLength(1);
  });

  it('a limit that stops its run keeps it in line, and it is not run over and over', async () => {
    results = [
      { outcome: 'failed', kind: 'limit', reason: 'Used up', runId: 'a' },
    ];
    const s = start();
    await press(s, 7);
    await rest(s);
    await tick();
    expect(jobs).toHaveLength(1);
    expect(s.line()[0].why).toBe('Used up.');
    now += LOOK_MS + 1;
    await tick();
    expect(jobs).toHaveLength(2);
    expect(how()).toEqual([[7, true]]);
  });

  it('ends with the reason when the item can no longer be taken, or the OK is gone', async () => {
    let taken = true;
    let blocked: string | null = null;
    const s = start({
      buildGate: () => (taken ? { why: 'turn', says: null } : null),
      itemBlocked: async () => blocked,
    });
    await press(s, 7, 'implementer');
    await rest(s);
    blocked = 'The item is closed.';
    taken = false;
    await tick();
    expect(how()).toEqual([[7, 'The item is closed.']]);
    // Put away by the person, or started again.
    await s.startOff('c1', { itemId: 7, repo: null });
    expect(how()).toEqual([]);
    blocked = null;
    taken = true;
    await press(s, 8, 'implementer');
    await rest(s);
    settings.c1 = both({ accepted: { triage: botGrant('triage') } });
    await tick();
    expect(how()).toEqual([[8, expect.stringMatching(/needs your OK/)]]);
    expect(implementJobs).toEqual([]);
  });

  it('is not run for real when it was started as practice', async () => {
    let taken = true;
    pages = [ok({ ...implementer, shadow: true })];
    const s = start({
      buildGate: () => (taken ? { why: 'turn', says: null } : null),
    });
    await press(s, 7, 'implementer');
    await rest(s);
    pages = [ok(implementer)];
    taken = false;
    await tick();
    expect(implementJobs).toEqual([]);
    expect(how()).toEqual([[7, expect.stringMatching(/works for real/)]]);
  });

  it('survives a restart, and claims an earlier session left come off first', async () => {
    const first = start({ buildGate: () => ({ why: 'turn', says: null }) });
    await press(first, 7, 'implementer');
    await first.quit();
    store = new BotStore(dir, () => now);
    await store.load();
    const order: string[] = [];
    start({
      releaseOwnClaims: async () => void order.push('release'),
      implement: async (job) => {
        order.push(`run ${job.itemId}`);
        return { outcome: 'posted', runId: null };
      },
    });
    await tick();
    expect(order).toEqual(['release', 'run 7']);
    expect(how()).toEqual([[7, true]]);
  });

  it('one whose run ended before Shellie was gone is not run twice', async () => {
    await store.addWish('c1', {
      id: 'w',
      botId: 'triage',
      bot: 'Triage',
      itemId: 7,
      repo: null,
      title: 'Item',
      at: new Date(now).toISOString(),
      practising: false,
      claim: 'c0c0c0',
    });
    await store.start('c1', {
      id: 'r',
      botId: 'triage',
      itemId: 7,
      itemTitle: 'Item',
      outcome: 'posted',
      reason: null,
      wish: 'w',
      startedAt: new Date(now).toISOString(),
      endedAt: new Date(now).toISOString(),
      sessionId: null,
      model: MODEL,
      tokens: null,
      eur: null,
      report: null,
      comment: null,
      notes: [],
      read: [],
      posted: true,
      feedback: null,
    });
    start();
    await tick();
    expect(jobs).toEqual([]);
    expect(store.wishes('c1')[0].ended).toMatchObject({ runId: 'r' });
  });

  it('a stop ends it; sleep only puts it off', async () => {
    const s = start();
    const untilStopped = () =>
      new Promise<BotResult>((r) => {
        jobs
          .at(-1)!
          .signal.addEventListener('abort', () =>
            r({ outcome: 'stopped', runId: null }),
          );
      });
    results = [untilStopped, untilStopped];
    await press(s, 7);
    await vi.waitFor(() => expect(jobs).toHaveLength(1));
    s.suspend();
    await rest(s);
    expect(jobs).toHaveLength(1);
    expect(how()).toEqual([[7, false]]);
    const going = tick();
    await vi.waitFor(() => expect(jobs).toHaveLength(2));
    await s.stopRun();
    await going;
    expect(how()).toEqual([[7, 'You stopped it.']]);
  });

  it('one another computer took first says who has it, and a failure is not counted against the others', async () => {
    results = [
      { outcome: 'lost-claim', runId: null },
      { outcome: 'failed', kind: 'agent', reason: 'Signed out', runId: 'a' },
    ];
    const s = start({
      itemBlocked: async () =>
        jobs.length === 1 && !how()[0][1]
          ? 'Triage is at work on another computer.'
          : null,
    });
    await press(s, 7);
    await rest(s);
    expect(how()).toEqual([[7, 'Triage is at work on another computer.']]);
    await press(s, 8);
    await rest(s);
    expect(how()[1]).toEqual([8, 'Signed out']);
    expect(store.modelSetup('c1', MODEL).failures).toBe(0);
    expect(store.setup('c1').failures).toBe(0);
  });

  it('a tracker that does not answer keeps it in line', async () => {
    let fails = false;
    let taken = true;
    const s = start({
      buildGate: () => (taken ? { why: 'turn', says: null } : null),
      itemBlocked: async () => {
        if (fails) throw new Error('No network');
        return null;
      },
    });
    await press(s, 7, 'implementer');
    await rest(s);
    fails = true;
    taken = false;
    await tick();
    expect(s.line()[0].why).toBe('It could not start yet: No network');
    fails = false;
    await tick();
    expect(implementJobs).toHaveLength(1);
  });

  it('what changes while the tracker is asked still counts', async () => {
    const changes: [string, () => void, unknown][] = [
      [
        'the OK',
        () => void (settings.c1 = both({ accepted: {} })),
        /needs your OK/,
      ],
      [
        'practising',
        () => void (pages = [ok({ ...implementer, shadow: true })]),
        /practises since/,
      ],
      ['the bot', () => void (pages = [ok(bot)]), /no such bot/],
      ['the team', () => void (flags.teamPaused = true), false],
      ['the limit', () => void (flags.room = false), false],
      ['a pause', () => void (settings.c1 = both({ paused: true })), false],
    ];
    for (const [what, change, end] of changes) {
      pages = [ok(bot), ok(implementer)];
      settings = { c1: both() };
      flags = { ...flags, teamPaused: false, room: true };
      let asked = 0;
      const s = start({
        itemBlocked: async () => {
          asked += 1;
          // The press asks for both bots; the third is when it has its turn.
          if (asked === 3) change();
          return null;
        },
      });
      await press(s, 7, 'implementer');
      await rest(s);
      expect(asked, what).toBe(3);
      expect(implementJobs, what).toEqual([]);
      expect(tryImplementJobs, what).toEqual([]);
      expect(how(), what).toEqual([
        [7, end instanceof RegExp ? expect.stringMatching(end) : end],
      ]);
      if (end === false) expect(s.line()[0].why, what).not.toBeNull();
      await s.startOff('c1', { itemId: 7, repo: null });
      await s.quit();
    }
  });

  it('a pause of the team during its run lets it wait', async () => {
    const s = start();
    results = [
      () =>
        new Promise<BotResult>((r) => {
          jobs[0].signal.addEventListener('abort', () =>
            r({ outcome: 'stopped', runId: null }),
          );
        }),
    ];
    await press(s, 7);
    await vi.waitFor(() => expect(jobs).toHaveLength(1));
    flags.teamPaused = true;
    await s.stopRun('pause');
    await rest(s);
    expect(s.line()).toMatchObject([{ why: expect.stringMatching(/paused/) }]);
    flags.teamPaused = false;
    await tick();
    expect(jobs).toHaveLength(2);
    expect(how()).toEqual([[7, true]]);
  });

  it('its claim has one mark, over a sleep and a new start, and comes off when it does not go on', async () => {
    const freed: string[] = [];
    let blocked: string | null = null;
    const asked: (string | undefined)[] = [];
    const s = start({
      itemBlocked: async (o) => {
        asked.push(o.claim);
        return blocked;
      },
      freeStart: async (o) => void freed.push(o.wish.claim),
    });
    results = [
      () =>
        new Promise<BotResult>((r) => {
          jobs[0].signal.addEventListener('abort', () =>
            r({ outcome: 'stopped', runId: null }),
          );
        }),
    ];
    await press(s, 7);
    await vi.waitFor(() => expect(jobs).toHaveLength(1));
    s.suspend();
    await rest(s);
    const { claim } = jobs[0];
    expect(claim).toMatch(/^[0-9a-f]{6}$/);
    expect(store.wishes('c1')[0].claim).toBe(claim);
    expect(freed).toEqual([]);
    blocked = 'The item is closed.';
    await tick();
    expect(asked.at(-1)).toBe(claim);
    expect(freed).toEqual([claim]);
    blocked = null;
    await press(s, 7);
    await rest(s);
    expect(jobs[1].claim).toBe(claim);
    // One that went well took its claim off itself.
    expect(freed).toHaveLength(1);
  });

  it('a question that is on the item although its run failed ends the start well, once the tracker answers', async () => {
    const at = new Date(now).toISOString();
    let answers = false;
    const s = start({
      implement: async (job) => {
        implementJobs.push(job);
        await store.start('c1', {
          ...newRun({ newId: () => 'r', now: () => now }, job, {
            title: 'Item',
          }),
          endedAt: at,
          outcome: 'failed',
          reason: 'No network',
          comment: 'Which?',
          implement: {
            result: 'asked',
            criteria: [],
            repositories: [],
            approach: null,
            questions: [],
            round: 1,
            asked: false,
          },
        });
        return {
          outcome: 'failed',
          kind: 'setup',
          reason: 'No network',
          runId: 'r',
        };
      },
      settleStart: async () => {
        if (!store.run('c1', 'r')) return;
        if (!answers) throw new Error('No network');
        await store.finish('c1', 'r', { outcome: 'posted', reason: null });
      },
    });
    await press(s, 7, 'implementer');
    await rest(s);
    expect(s.line()[0].why).toMatch(/may be on the item already/);
    answers = true;
    now += LOOK_MS + 1;
    await tick();
    expect(implementJobs).toHaveLength(1);
    expect(store.wishes('c1')[0].ended).toMatchObject({
      why: null,
      runId: 'r',
    });
  });

  it('puts away the rows whose item is done with, at most every five minutes', async () => {
    const over: number[] = [];
    let asked = 0;
    const s = start({
      isRowOver: async (o) => {
        asked += 1;
        return over.includes(o.itemId);
      },
    });
    await press(s, 7);
    await rest(s);
    await press(s, 8);
    await rest(s);
    over.push(7);
    await s.startable('c1');
    await vi.waitFor(() => expect(how()).toEqual([[8, true]]));
    await s.startable('c1');
    await rest(s);
    expect(asked).toBe(2);
    // Nobody looked at them for two weeks.
    now += 15 * 24 * 3_600_000;
    expect(how()).toEqual([]);
  });

  it('a row that says why it could not stays a day, also of an item that is closed', async () => {
    const closedNow = 'The item is closed.';
    let asked = 0;
    const s = start({
      itemBlocked: async () => ((asked += 1) > 2 ? closedNow : null),
      isRowOver: async () => true,
    });
    await press(s, 7);
    await rest(s);
    expect(how()).toEqual([[7, closedNow]]);
    now += 23 * 3_600_000;
    await s.startable('c1');
    await rest(s);
    expect(how()).toEqual([[7, closedNow]]);
    now += 2 * 3_600_000;
    await s.startable('c1');
    await rest(s);
    expect(how()).toEqual([]);
  });

  describe('taken off after its run was cut off', () => {
    /** A start whose run a sleep ended, back in the line. */
    const cutOff = async (o: Parameters<typeof start>[0]) => {
      results = [
        () =>
          new Promise<BotResult>((done) => {
            jobs[0].signal.addEventListener('abort', () =>
              done({ outcome: 'stopped', runId: null }),
            );
          }),
      ];
      const s = start(o);
      await press(s, 7);
      await vi.waitFor(() => expect(jobs).toHaveLength(1));
      s.suspend();
      await rest(s);
      expect(how()).toEqual([[7, false]]);
      return s;
    };
    const target = { itemId: 7, repo: null };

    it('its question is put right before the start is forgotten', async () => {
      const done: unknown[] = [];
      const s = await cutOff({
        settleStart: async () => void done.push(['settle', how().length]),
        freeStart: async () => void done.push(['free', how().length]),
      });
      done.length = 0;
      await s.startOff('c1', target);
      expect(done).toEqual([
        ['settle', 1],
        ['free', 0],
      ]);
    });

    it('without the tracker it stays, says why, and goes later without a run', async () => {
      let online = true;
      const freed: number[] = [];
      const s = await cutOff({
        settleStart: async () => {
          if (!online) throw new Error('No network');
        },
        freeStart: async (o) => void freed.push(o.wish.itemId),
      });
      online = false;
      await s.startOff('c1', target);
      expect(how()).toEqual([[7, false]]);
      expect(s.line()[0].why).toMatch(/taken off.*No network/);
      expect(freed).toEqual([]);
      now += LOOK_MS + 1;
      await tick();
      expect(how()).toEqual([[7, false]]);
      online = true;
      now += LOOK_MS + 1;
      await tick();
      expect(how()).toEqual([]);
      expect(freed).toEqual([7]);
      expect(jobs).toHaveLength(1);
    });

    it('leaves the claim of a bot that is at work on the item now', async () => {
      const freed: number[] = [];
      let release = (): void => undefined;
      const s = await cutOff({
        freeStart: async (o) => void freed.push(o.wish.itemId),
      });
      // The start waits, and a look of the bot's own takes the item.
      await store.dropWish('c1', store.wishes('c1')[0].id);
      candidates = [7];
      results = [
        () =>
          new Promise<BotResult>((done) => {
            release = () => done({ outcome: 'posted', runId: null });
          }),
      ];
      const running = tick();
      await vi.waitFor(() => expect(jobs).toHaveLength(2));
      await store.addWish('c1', {
        ...target,
        id: 'late',
        botId: 'implementer',
        bot: 'Implementer',
        title: 'Item 7',
        at: new Date(now).toISOString(),
        practising: false,
        claim: 'c0c0c0',
      });
      await s.startOff('c1', target);
      expect(how()).toEqual([]);
      expect(freed).toEqual([]);
      release();
      await running;
    });
  });

  it('a used-up monthly budget holds what starts by itself, not what a person starts', async () => {
    const s = start({
      budgetStops: (m) => (m === 'claude-code:haiku' ? 'month' : null),
    });
    const model = 'claude-code:haiku';
    settings.c1 = both({ model, testedModel: model });
    implementFinds = { found: [{ itemId: 9, takeOver: false }] };
    await tick();
    expect(s.status('c1').wait).toBe('held');
    expect(new Set(s.status('c1').held.map((h) => h.hold))).toEqual(
      new Set(['budget']),
    );
    expect(implementJobs).toEqual([]);
    const o = {
      project: 'c1',
      bot: 'implementer',
      model,
      practising: false,
      claim: 'c0c0c0',
    };
    // A build under way ends its step and begins no other.
    expect(await s.buildBlock(o)).toEqual({ wait: 'held', stops: false });
    expect(await s.buildBlock({ ...o, person: true })).toBeNull();
    await s.tryItem('c1', 'implementer', 7);
    expect(tryImplementJobs).toMatchObject([{ itemId: 7 }]);
  });

  describe('a second model', () => {
    const [FIRST, SECOND] = ['claude-code:haiku', 'openai/gpt'];
    const has = (over: Partial<BotsSettings> = {}) => {
      settings.c1 = on({
        accepted: { triage: botGrant('triage') },
        model: FIRST,
        testedModel: FIRST,
        seconds: { triage: SECOND },
        ...over,
      });
      candidates = [7];
    };

    it('does what starts by itself while a budget holds the first, and says why', async () => {
      const s = start({ budgetStops: (m) => (m === FIRST ? 'today' : null) });
      has();
      await tick();
      expect(jobs).toMatchObject([
        { itemId: 7, model: SECOND, instead: { of: FIRST, why: 'today' } },
      ]);
      expect(s.status('c1').held).toEqual([]);
    });
    it('is left alone while the first has room', async () => {
      start({ budgetStops: () => null });
      has();
      await tick();
      expect(jobs).toMatchObject([{ model: FIRST }]);
      expect(jobs[0]).not.toHaveProperty('instead');
    });
    it('waits with the first when its own budget is used, or it is gone', async () => {
      const s = start({ budgetStops: () => 'today' });
      has();
      await tick();
      expect(jobs).toEqual([]);
      expect(s.status('c1').held.map((h) => h.hold)).toEqual(['budget-today']);
    });
    it('is not taken for another reason than a budget', async () => {
      start({ modelKnown: (m) => m !== FIRST });
      has();
      await tick();
      expect(jobs).toEqual([]);
    });
    it('takes over at the limit of the plan too, which holds the bot without one', async () => {
      const s = start({ budgetStops: (m) => (m === FIRST ? 'plan' : null) });
      expect(s.holdOfBot('c1', { id: 'triage' }).hold).toBeNull();
      const all = start({ budgetStops: () => 'plan' });
      expect(all.holdOfBot('c1', { id: 'triage' })).toEqual({
        hold: 'plan-limit',
        reason: 'Its agent has reached the limit of your plan',
      });
    });
    it('that fails is held itself: the first is not switched off for it', async () => {
      const s = start({ budgetStops: (m) => (m === FIRST ? 'today' : null) });
      has();
      results = [
        { outcome: 'failed', kind: 'agent', reason: 'Signed out', runId: 'r' },
      ];
      await tick();
      expect(store.modelSetup('c1', SECOND).failures).toBe(1);
      expect(store.modelSetup('c1', FIRST).failures).toBe(0);
      expect(s.secondHold('c1', bot)).toBeNull();
      // The second failure in a row holds it, as it does any model.
      await store.modelFailed('c1', SECOND, 'Signed out');
      expect(s.holdOfBot('c1', { id: 'triage' }).hold).toBe('budget-today');
      // The hold names the first; that the second cannot take over is said on its own.
      expect(s.secondHold('c1', bot)).not.toBeNull();
    });
    const usedUp: BotResult = {
      outcome: 'failed',
      kind: 'used-up',
      reason: 'Out of credits',
      runId: 'a',
    };
    it('takes the item over once the first is used up, and that is no failure of the first', async () => {
      let isUsedUp = false;
      start({
        budgetStops: (m) => (isUsedUp && m === FIRST ? 'plan' : null),
      });
      has();
      for (let i = 0; i < 6; i += 1) {
        candidates = [7 + i];
        isUsedUp = false;
        results = [
          async () => {
            isUsedUp = true;
            return usedUp;
          },
        ];
        now += LOOK_MS;
        await tick();
        await tick();
      }
      expect(jobs.slice(0, 2)).toMatchObject([
        { itemId: 7, model: FIRST },
        { itemId: 7, model: SECOND, instead: { of: FIRST, why: 'plan' } },
      ]);
      expect(jobs).toHaveLength(12);
      expect(store.modelSetup('c1', FIRST)).toMatchObject({
        failures: 0,
        off: null,
      });
    });
    describe('an item that ends used up again and again', () => {
      let isUsedUp = false;
      const begin = () => {
        isUsedUp = false;
        const s = start({ budgetStops: () => (isUsedUp ? 'plan' : null) });
        has({ seconds: {} });
        candidates = [7, 8];
        return s;
      };
      const refused = async () => {
        isUsedUp = true;
        return usedUp;
      };
      /** The plan has room again, and this is how the next run ends. */
      const runs = async (end: (typeof results)[number], later = 0) => {
        isUsedUp = false;
        results = [end];
        now += later;
        await tick();
      };
      const done: BotResult = { outcome: 'posted', runId: null };
      const ran = () => jobs.map((j) => j.itemId);

      it.each([
        ['in the same line', 0],
        ['also after a new look', LOOK_MS],
      ])('goes behind the others after three times, %s', async (_, later) => {
        begin();
        for (let i = 0; i < 3; i += 1) await runs(refused, later);
        expect(ran()).toEqual([7, 7, 7]);
        await runs(done, later);
        expect(ran().at(-1)).toBe(8);
        candidates = [7];
        await runs(done, later);
        expect(ran().at(-1)).toBe(7);
        expect(store.modelSetup('c1', FIRST).failures).toBe(0);
      });

      it('starts anew when a person gives it back', async () => {
        const s = begin();
        for (let i = 0; i < 3; i += 1) await runs(refused);
        s.forget('c1', 'triage', { itemId: 7, repo: null });
        await runs(refused, LOOK_MS);
        await runs(done);
        expect(ran()).toEqual([7, 7, 7, 7, 7]);
      });

      it('goes first again once it ended in another way', async () => {
        begin();
        await runs(refused);
        await runs(refused);
        await runs(done);
        await runs(refused, LOOK_MS);
        expect(ran()).toEqual([7, 7, 7, 7]);
        await runs(done);
        expect(ran().at(-1)).toBe(7);
      });
    });
    it('used up without a hold is a failure as any other', async () => {
      start({ budgetStops: () => null });
      has();
      results = [usedUp];
      await tick();
      expect(store.modelSetup('c1', FIRST).failures).toBe(1);
    });
    it('does not do what a person starts', async () => {
      const s = start({ budgetStops: (m) => (m === FIRST ? 'month' : null) });
      has();
      await s.tryItem('c1', 'implementer', 7);
      expect(tryImplementJobs).toMatchObject([{ model: FIRST }]);
    });
    it('goes away with its bot', () => {
      has();
      expect(withoutBot(settings.c1, 'triage').seconds).toEqual({});
    });
  });

  it('today’s used-up share holds every bot, not a build that is there: its lane would stand still', async () => {
    const model = 'claude-code:haiku';
    const s = start({ budgetStops: () => 'today' });
    settings.c1 = both({ model, testedModel: model });
    await tick();
    expect(new Set(s.status('c1').held.map((h) => h.hold))).toEqual(
      new Set(['budget-today']),
    );
    const o = {
      project: 'c1',
      bot: 'implementer',
      model,
      practising: false,
      claim: 'c0c0c0',
    };
    expect(await s.buildBlock(o)).toBeNull();
  });

  it('its build goes on beside an agent at work and on the battery', async () => {
    flags = { ...flags, working: true, battery: true };
    const s = start();
    const model = 'claude-code:haiku';
    settings.c1 = both({ model, testedModel: model });
    const o = {
      project: 'c1',
      bot: 'implementer',
      model,
      practising: false,
      claim: 'c0c0c0',
    };
    expect(await s.buildBlock(o)).toMatchObject({ wait: 'agents-busy' });
    expect(await s.buildBlock({ ...o, person: true })).toBeNull();
  });
});

describe('the Security auditor', () => {
  const auditor: BotPage = {
    ...bot,
    id: 'security-auditor',
    name: 'Security auditor',
    kind: 'auditor',
    runner: { installId: 'here', name: 'Robin' },
  };
  const elsewhere = { ...auditor, runner: { installId: 'there', name: 'Kim' } };
  const ok = (b: BotPage) => ({ ok: true as const, bot: b });
  const mine = (over: Partial<BotsSettings> = {}) =>
    on({
      accepted: {
        triage: botGrant('triage'),
        'security-auditor': botGrant('auditor'),
      },
      ...over,
    });
  type Audit = NonNullable<BotSchedulerDeps['audit']>;
  type Looked = Parameters<Audit['look']>[0];
  let auditLooks: Looked[];
  let audits: TriageJob[];
  /** The part that is next in each project; none when nothing is due. */
  let due: Record<string, number | null>;
  let auditLook: ((o: Looked) => Promise<void>) | null;
  /** Why nothing would start by hand. */
  let auditWhy: (o: Pick<Looked, 'skip'>) => string | null;
  let changes: number;
  /** How the next audits end, as `results` says it of Triage's runs. */
  let ends: typeof results;

  const startAudit = (over: Partial<BotSchedulerDeps> = {}) =>
    start({
      changed: () => (changes += 1),
      audit: {
        look: async (o) => {
          auditLooks.push(o);
          await auditLook?.(o);
          const n = due[o.project];
          return n == null || o.skip(auditKey(n))
            ? null
            : { itemId: auditKey(n), takeOver: false };
        },
        whyNot: async (o) => auditWhy(o),
        run: async (job) => {
          audits.push(job);
          runOrder.push(`${job.project} audit`);
          const r = ends.shift() ?? { outcome: 'posted', runId: 'a' };
          if (r instanceof Error) throw r;
          return typeof r === 'function' ? r() : r;
        },
      },
      ...over,
    });
  /** A run that goes until it is stopped, or freed. */
  const going = () => {
    let free = () => undefined as void;
    ends.push(
      () =>
        new Promise((r) => {
          free = () => r({ outcome: 'posted', runId: 'a' });
          audits
            .at(-1)!
            .signal.addEventListener('abort', () =>
              r({ outcome: 'stopped', runId: 'a' }),
            );
        }),
    );
    return () => free();
  };
  const rest = async (s: ReturnType<typeof start>) => {
    for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
    while (s.busy()) await new Promise((r) => setTimeout(r, 1));
  };
  const failed = (
    kind: 'agent' | 'used-up' | 'setup' | 'item' | 'repository',
  ) => ({
    outcome: 'failed' as const,
    kind,
    reason: 'why',
    runId: 'a',
  });
  const nextLook = async () => {
    now += LOOK_MS;
    await tick();
  };

  beforeEach(() => {
    pages = [ok(bot), ok(auditor)];
    settings = { c1: mine() };
    auditLooks = [];
    audits = [];
    due = { c1: 4 };
    auditLook = null;
    auditWhy = () => null;
    changes = 0;
    ends = [];
  });

  describe('by itself', () => {
    it('goes after what Triage found, in a pass of its own', async () => {
      candidates = [1, 2];
      startAudit();
      await tick();
      await tick();
      expect(runOrder).toEqual(['triage 1', 'triage 2']);
      expect(auditLooks).toEqual([]);
      await tick();
      expect(runOrder).toEqual(['triage 1', 'triage 2', 'c1 audit']);
      expect(audits[0]).toMatchObject({
        project: 'c1',
        place: 'Shellie',
        bot: auditor,
        itemId: auditKey(4),
        repo: null,
        model: MODEL,
      });
      expect(auditLooks[0]).toMatchObject({ project: 'c1', byHand: false });
      // Never run as Triage.
      expect(jobs.map((j) => j.bot.id)).toEqual(['triage', 'triage']);
    });

    it('needs nothing of the tracker: only its own runs of an earlier session are ended first', async () => {
      pages = [ok(auditor)];
      const asked: (string | undefined)[] = [];
      startAudit({
        releaseOwnClaims: async (o) => {
          asked.push(o.only);
          if (o.only !== 'auditor') throw new Error('The token is refused');
        },
      });
      await tick();
      expect(audits).toHaveLength(1);
      await nextLook();
      expect(audits).toHaveLength(2);
      expect(asked).toEqual(['auditor']);
    });

    it('goes after what another project’s bots found', async () => {
      settings = { c1: mine(), c2: mine() };
      due = { c1: 4 };
      candidates = [1];
      startAudit();
      await tick();
      await tick();
      expect(runOrder).toEqual(['triage 1', 'triage 1']);
      await tick();
      expect(runOrder[2]).toBe('c1 audit');
    });

    it('an item in line whose bot may still run holds it up; one whose bot is held does not', async () => {
      const second: BotPage = { ...bot, id: 'second', name: 'Second' };
      pages = [ok(bot), ok(second), ok(auditor)];
      const accepted = { ...mine().accepted, second: botGrant(second) };
      settings.c1 = mine({ accepted });
      candidates = [1];
      // Triage is taken away while its item is on its way: the other's stays in line, and this pass runs nothing.
      let reads = 0;
      startAudit({
        readPages: async () => {
          reads += 1;
          return {
            bots:
              reads === 2 ? [second, auditor] : pages.map((p) => p.ok && p.bot),
            broken: [],
          } as never;
        },
      });
      await tick();
      expect(runOrder).toEqual([]);
      expect(auditLooks).toEqual([]);
      settings.c1 = mine({ accepted, limits: { second: 1 } });
      vi.spyOn(store, 'usedBy').mockImplementation((_p, id) => ({
        tokens: id === 'second' ? 1 : 0,
        eur: 0,
      }));
      await tick();
      expect(runOrder).toEqual(['c1 audit']);
      vi.restoreAllMocks();
    });

    it('looks at most every five minutes', async () => {
      due = {};
      startAudit();
      await tick();
      now += TICK_MS;
      await tick();
      expect(auditLooks).toHaveLength(1);
      now += LOOK_MS - TICK_MS;
      await tick();
      expect(auditLooks).toHaveLength(2);
    });

    it('is not looked for on a computer its page does not name', async () => {
      pages = [ok(bot), ok(elsewhere)];
      const s = startAudit();
      await tick();
      const { runner: _none, ...unnamed } = auditor;
      pages = [ok(bot), ok(unnamed)];
      await nextLook();
      expect(auditLooks).toEqual([]);
      expect(s.status('c1').wait).toBe('nothing-new');
    });

    it('projects take turns: the one audited longest ago goes first', async () => {
      settings = { c1: mine(), c2: mine(), c3: mine() };
      due = { c1: 1, c2: 2, c3: 3 };
      startAudit();
      await tick();
      await nextLook();
      await nextLook();
      await nextLook();
      expect(audits.map((a) => a.project)).toEqual(['c1', 'c2', 'c3', 'c1']);
    });

    it('its runs do not change whose turn it is among the other bots', async () => {
      settings = { c1: mine(), c2: mine() };
      const run = (id: string, over: Partial<BotRun>) =>
        newRun(
          { newId: () => id, now: () => now },
          {
            bot,
            model: MODEL,
            itemId: 1,
            repo: null,
          },
          { title: 'x', record: over },
        );
      const at = (h: number) => ({
        startedAt: new Date(now - h * 3_600_000).toISOString(),
      });
      await store.start('c2', run('t2', at(2)));
      await store.start('c1', run('t1', at(3)));
      await store.start(
        'c1',
        run('a1', {
          ...at(1),
          botId: auditor.id,
          kind: 'auditor',
          itemId: auditKey(4),
        }),
      );
      candidates = [1];
      startAudit();
      await tick();
      expect(jobs[0].project).toBe('c1');
    });

    it.each<[string, () => void]>([
      ['paused here', () => (settings.c1 = mine({ paused: true }))],
      ['paused by a colleague', () => (flags.teamPaused = true)],
      ['off here', () => (settings.c1 = mine({ off: [auditor.id] }))],
      ['without an OK', () => (settings.c1 = on())],
      ['an agent works', () => (flags.working = true)],
      ['on the battery', () => (flags.battery = true)],
      ['a dream runs', () => (flags.dream = true)],
    ])('waits as any bot: %s', async (_why, change) => {
      change();
      startAudit();
      await tick();
      expect(auditLooks).toEqual([]);
    });

    it('waits for the budget its model is paid from', async () => {
      startAudit({ budgetStops: () => 'month' });
      await tick();
      expect(auditLooks).toEqual([]);
    });

    it('the limits of the project and the computer do not hold it, its own does', async () => {
      flags.room = false;
      flags.computerRoom = false;
      const s = startAudit({ modelPriced: () => false });
      settings.c1 = mine({ limit: { kind: 'eur', perDay: 1 } });
      await tick();
      expect(audits).toHaveLength(1);
      vi.spyOn(store, 'usedBy').mockReturnValue({
        tokens: AUDIT_LIMIT_DEFAULT,
        eur: null,
      });
      await nextLook();
      expect(auditLooks).toHaveLength(1);
      expect(s.holdOfBot('c1', auditor).hold).toBe('bot-limit');
      expect(s.holdOfBot('c1', elsewhere).hold).toBeNull();
      vi.restoreAllMocks();
    });

    it('is asked again after the look: a pause or another computer meanwhile starts nothing', async () => {
      startAudit();
      auditLook = async () => void (settings.c1 = mine({ paused: true }));
      await tick();
      settings.c1 = mine();
      auditLook = async () => void (pages = [ok(bot), ok(elsewhere)]);
      await nextLook();
      expect(auditLooks).toHaveLength(2);
      expect(audits).toEqual([]);
    });

    it('what a person starts while it looks goes first', async () => {
      const s = startAudit();
      auditLook = async () => {
        auditLook = null;
        await s.start('c1', 'triage', {
          itemId: 7,
          repo: null,
          title: 'x',
          id: 'w',
        });
      };
      await tick();
      await rest(s);
      expect(runOrder).toEqual(['triage 7']);
      await tick();
      expect(runOrder).toEqual(['triage 7', 'c1 audit']);
    });

    it('closes the run an earlier session left before it looks', async () => {
      startAudit();
      auditLook = async () => void runOrder.push(`released ${released}`);
      await tick();
      expect(runOrder).toEqual(['released c1', 'c1 audit']);
    });
  });

  describe('a run that goes', () => {
    it('stops when its page names another computer', async () => {
      going();
      const s = startAudit();
      const pass = tick();
      await vi.waitFor(() => expect(audits).toHaveLength(1));
      void tick();
      for (let i = 0; i < 20; i += 1)
        await new Promise((r) => setTimeout(r, 0));
      expect(audits[0].signal.aborted).toBe(false);
      pages = [ok(bot), ok(elsewhere)];
      void tick();
      await pass;
      expect(audits[0].signal.aborted).toBe(true);
      expect(s.running()).toBeNull();
    });

    it('shows, and the project then says again what it said', async () => {
      const free = going();
      const s = startAudit();
      const pass = tick();
      await vi.waitFor(() => expect(audits).toHaveLength(1));
      expect(s.status('c1').wait).toBe('running');
      expect(s.running()).toMatchObject({
        project: 'c1',
        botId: auditor.id,
        itemId: auditKey(4),
      });
      free();
      await pass;
      expect(s.status('c1').wait).toBe('nothing-new');
    });

    it('that sleep cuts off is no failure, and goes again', async () => {
      going();
      const s = startAudit();
      const pass = tick();
      await vi.waitFor(() => expect(audits).toHaveLength(1));
      s.suspend();
      await pass;
      expect(s.status('c1')).toMatchObject({
        wait: 'nothing-new',
        lookFailed: [],
      });
      await nextLook();
      expect(auditLooks[1].skip(auditKey(4))).toBe(false);
      expect(audits).toHaveLength(2);
    });

    it('that a person stops leaves its part for an hour', async () => {
      going();
      const s = startAudit();
      void tick();
      await vi.waitFor(() => expect(audits).toHaveLength(1));
      await s.stopRun();
      await nextLook();
      expect(auditLooks[1].skip(auditKey(4))).toBe(true);
      expect(auditLooks[1].skip(auditKey(5))).toBe(false);
      expect(audits).toHaveLength(1);
      now += ITEM_SKIP_MS;
      await tick();
      expect(audits).toHaveLength(2);
    });
  });

  describe('what goes wrong', () => {
    it('a part that failed is left for an hour and counts for nobody', async () => {
      startAudit();
      ends = [
        async () => {
          await store.itemFailed('c1', auditKey(4));
          return failed('item');
        },
      ];
      await tick();
      await nextLook();
      expect(auditLooks[1].skip(auditKey(4))).toBe(true);
      expect(audits).toHaveLength(1);
      expect(store.setup('c1').failures).toBe(0);
      expect(store.modelSetup('c1', MODEL).failures).toBe(0);
    });

    it('an agent that is used up waits for its plan, and nobody failed', async () => {
      let isUsedUp = false;
      const s = startAudit({ budgetStops: () => (isUsedUp ? 'plan' : null) });
      ends = [
        async () => {
          isUsedUp = true;
          return failed('used-up');
        },
      ];
      await tick();
      await nextLook();
      expect(audits).toHaveLength(1);
      expect(store.modelSetup('c1', MODEL).failures).toBe(0);
      expect(s.holdOfBot('c1', auditor).hold).toBe('plan-limit');
      isUsedUp = false;
      await nextLook();
      expect(audits).toHaveLength(2);
      expect(auditLooks.at(-1)!.skip(auditKey(4))).toBe(false);
    });

    it('the agent’s failures are its model’s, the rest nobody else’s', async () => {
      startAudit();
      ends = [failed('agent')];
      await tick();
      expect(store.modelSetup('c1', MODEL).failures).toBe(1);
      expect(store.setup('c1').failures).toBe(0);
      due.c1 = 5;
      ends = [failed('setup')];
      await nextLook();
      expect(store.setup('c1').failures).toBe(0);
      expect(store.modelSetup('c1', MODEL).failures).toBe(1);
      due.c1 = 6;
      ends = [{ ...failed('agent'), reason: WRONG_MODEL }];
      await nextLook();
      expect(store.modelSetup('c1', MODEL).off).toBe(WRONG_MODEL);
    });

    it('without a repository to read it rests, and the others do not', async () => {
      const s = startAudit();
      ends = [failed('repository')];
      await tick();
      await nextLook();
      expect(auditLooks).toHaveLength(1);
      expect(s.holdOfBot('c1', auditor).hold).toBe('repository-unread');
      expect(s.holdOfBot('c1', bot).hold).toBeNull();
      expect(store.setup('c1').failures).toBe(0);
    });

    it('a run that ends well takes back its model’s failures, and none of the project’s', async () => {
      pages = [ok(auditor)];
      startAudit();
      await store.setupFailed('c1', 'theirs');
      await store.modelFailed('c1', 'opencode/other', 'theirs');
      await store.modelFailed('c1', MODEL, 'theirs');
      await tick();
      expect(audits).toHaveLength(1);
      expect(store.setup('c1').failures).toBe(1);
      expect(store.modelSetup('c1', 'opencode/other').failures).toBe(1);
      expect(store.modelSetup('c1', MODEL).failures).toBe(0);
    });

    /** The token is refused: every turn of Triage throws, from the first on. */
    const refused = () =>
      startAudit({
        releaseOwnClaims: async (o) => {
          if (o.only !== 'auditor') throw new Error('The token is refused');
        },
      });
    const aDayOfLooks = async () => {
      for (let i = 0; i < 24 * 12; i += 1) await nextLook();
    };
    it('what holds or switches off the project’s bots does not hold it', async () => {
      const s = refused();
      const waits = new Set<string>();
      for (let i = 0; i < 24 * 12; i += 1) {
        await nextLook();
        waits.add(s.status('c1').wait);
      }
      // Triage tried, waited and was switched off, as without an auditor.
      expect([...waits]).toEqual(['error', 'backing-off', 'switched-off']);
      expect(jobs).toEqual([]);
      expect(audits).toHaveLength(24 * 12);
      const { off, failures } = store.setup('c1');
      expect(off).toBe('The token is refused');
      // Five of Triage's: the auditor's runs cleared none of them.
      expect(failures).toBe(5);
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      await rest(s);
      expect(audits).toHaveLength(24 * 12 + 1);
      expect(auditLooks.at(-1)!.byHand).toBe(true);
      expect(store.setup('c1')).toMatchObject({ off, failures });
      expect(await gateWhy(s)).toBe(
        'Bots switched themselves off here: The token is refused',
      );
    });
    /** Why Triage does not start for a person. */
    const gateWhy = async (s: ReturnType<typeof start>) =>
      (await s.startable('c1', { itemId: 7, repo: null })).find(
        (b) => b.botId === 'triage',
      )?.why;

    it('Try again starts at once beside a Triage that was switched off', async () => {
      await switchedOff('The token is refused');
      const s = refused();
      due = {};
      await tick();
      const ran = audits.length;
      const target = { itemId: auditKey(4), repo: null };
      due.c1 = 4;
      s.forget('c1', auditor.id, target);
      await s.lookNow('c1');
      await rest(s);
      expect(audits.slice(ran).map((j) => j.itemId)).toEqual([auditKey(4)]);
      expect(auditLooks.at(-1)!.byHand).toBe(true);
      expect(s.waits('c1', auditor.id, target)).toBe(false);
      expect(jobs).toEqual([]);
      expect(store.setup('c1').off).toBe('The token is refused');
    });

    it('its own failures do not count in the project’s, which stand as they were', async () => {
      const s = refused();
      auditLook = () => Promise.reject(new Error('The disk is full'));
      await aDayOfLooks();
      expect(auditLooks.length).toBeLessThan(7);
      expect(noted(s)).toEqual(['The disk is full']);
      expect(store.setup('c1').failures).toBe(5);
    });

    it.each<[string, () => void]>([
      ['switched bots off', () => (settings.c1 = mine({ enabled: false }))],
      ['switched it off', () => (settings.c1 = mine({ off: [auditor.id] }))],
      ['paused them', () => (settings.c1 = mine({ paused: true }))],
    ])('while a person %s it does nothing there either', async (_what, by) => {
      await switchedOff('The token is refused');
      by();
      const s = refused();
      await nextLook();
      expect(await s.auditNow('c1')).toMatchObject({ ok: false });
      await rest(s);
      expect(auditLooks).toEqual([]);
    });

    /** Triage finds an item at every look, for a day; the audit gets the pass after it. */
    const aDay = async () => {
      candidates = [1];
      const from = now;
      const at: number[] = [];
      while (now < from + 24 * 3_600_000) {
        const before = auditLooks.length;
        await tick();
        await tick();
        if (auditLooks.length > before) at.push((now - from) / 60_000);
        now += LOOK_MS;
      }
      expect(jobs).toHaveLength((24 * 60) / 5);
      expect(store.setup('c1')).toEqual({
        failures: 0,
        lastAt: null,
        off: null,
      });
      return at;
    };
    const noted = (s: ReturnType<typeof start>) =>
      s.status('c1').lookFailed.map((n) => n.reason);

    it('a look that keeps failing makes it rest an hour, then a day; Triage goes on', async () => {
      const s = startAudit();
      auditLook = () => Promise.reject(new Error('The disk is full'));
      expect(await aDay()).toEqual([0, 5, 65, 125, 185]);
      expect(noted(s)).toEqual(['The disk is full']);
      // The day is over.
      now += 185 * 60_000;
      await tick();
      await tick();
      expect(auditLooks).toHaveLength(6);
    });

    it('so does a run that keeps failing on the setup', async () => {
      const s = startAudit();
      // Another part each time: the one that failed is left alone.
      auditLook = async () => void (due.c1! += 1);
      ends = Array.from({ length: 9 }, () => failed('setup'));
      expect(await aDay()).toEqual([0, 5, 65, 125, 185]);
      expect(audits).toHaveLength(5);
      expect(noted(s)).toEqual(['why']);
    });

    it('a look that works takes back what looks failed on, a run that ends well all', async () => {
      const s = startAudit();
      const works = auditLook;
      const fails = () => Promise.reject(new Error('no'));
      auditLook = fails;
      await tick();
      expect(noted(s)).toEqual(['no']);
      auditLook = works;
      ends = [failed('setup')];
      await nextLook();
      expect(noted(s)).toEqual(['why']);
      // One failed run is left; with the look's it would rest now.
      auditLook = fails;
      await nextLook();
      expect(auditLooks).toHaveLength(3);
      // The run's and this look's: two.
      await nextLook();
      expect(auditLooks).toHaveLength(3);
      auditLook = works;
      due.c1 = 5;
      now += 3_600_000;
      await tick();
      await tick();
      expect(audits).toHaveLength(2);
      expect(noted(s)).toEqual([]);
      auditLook = fails;
      await nextLook();
      await nextLook();
      expect(auditLooks).toHaveLength(6);
    });

    it('a person who asks for it does not wait for the rest', async () => {
      const s = startAudit();
      const works = auditLook;
      auditLook = () => Promise.reject(new Error('no'));
      await tick();
      await nextLook();
      await nextLook();
      expect(auditLooks).toHaveLength(2);
      auditLook = works;
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      await rest(s);
      expect(audits).toHaveLength(1);
      expect(noted(s)).toEqual([]);
    });

    it('one project’s that throws does not cost the others their turn', async () => {
      settings = { c1: mine(), c2: mine() };
      due = { c1: 1, c2: 2 };
      const s = startAudit();
      const skipped = store.skippedItems.bind(store);
      let asks = 0;
      vi.spyOn(store, 'skippedItems').mockImplementation((p, ms) => {
        // Triage's look asks first.
        if (p === 'c1' && (asks += 1) > 1) throw new Error('odd');
        return skipped(p, ms);
      });
      await tick();
      expect(audits.map((a) => a.project)).toEqual(['c2']);
      expect(noted(s)).toEqual(['odd']);
      expect(store.setup('c1').failures).toBe(0);
      vi.restoreAllMocks();
    });

    it('a run that a limit ends is nobody’s failure, and its part is next again', async () => {
      const s = startAudit();
      ends = [
        {
          outcome: 'failed',
          kind: 'limit',
          reason: BOT_USED_UP,
          runId: 'a',
        },
      ];
      await tick();
      expect(noted(s)).toEqual([]);
      expect(store.setup('c1').failures).toBe(0);
      expect(store.modelSetup('c1', MODEL).failures).toBe(0);
      await nextLook();
      expect(audits.map((a) => a.itemId)).toEqual([auditKey(4), auditKey(4)]);
    });

    const unreadable = () =>
      new AuditUnreadable(path.join(dir, 'c1', 'audit.json'));
    const note = () => [
      {
        id: auditor.id,
        reason: `Its file with findings cannot be read, so it stopped. The file is audit.json in ${path.join(dir, 'c1')}.`,
      },
    ];
    it('a file that cannot be read is a note on the bot and no failure', async () => {
      const s = startAudit();
      auditLook = () => Promise.reject(unreadable());
      await tick();
      expect(s.status('c1').lookFailed).toEqual(note());
      // Triage's own look does not wipe it.
      await nextLook();
      expect(looks).toHaveLength(2);
      expect(s.status('c1').lookFailed).toEqual(note());
      expect(store.setup('c1').failures).toBe(0);
      expect(audits).toEqual([]);
      auditLook = null;
      now += 3_600_000;
      await tick();
      expect(s.status('c1').lookFailed).toEqual([]);
    });
    it('so it is when the run finds it', async () => {
      const s = startAudit();
      ends = [unreadable()];
      await tick();
      expect(audits).toHaveLength(1);
      expect(s.status('c1').lookFailed).toEqual(note());
      expect(store.setup('c1').failures).toBe(0);
    });
    it('the note goes when another computer runs it, or it is removed', async () => {
      const s = startAudit();
      auditLook = () => Promise.reject(unreadable());
      await tick();
      pages = [ok(bot), ok(elsewhere)];
      now += TICK_MS;
      await tick();
      expect(s.status('c1').lookFailed).toEqual([]);
      pages = [ok(bot), ok(auditor)];
      await nextLook();
      expect(s.status('c1').lookFailed).toEqual(note());
      await s.dropBot('c1', auditor.id);
      expect(s.status('c1').lookFailed).toEqual([]);
    });
  });

  describe('alone in a project', () => {
    it.each<[string, () => void]>([
      ['needs-tick', () => (settings.c1 = on())],
      ['battery', () => (flags.battery = true)],
      ['paused', () => (settings.c1 = mine({ paused: true }))],
      ['nothing-new', () => (due = {})],
    ])('the project says what it waits for: %s', async (wait, change) => {
      pages = [ok(auditor)];
      change();
      const s = startAudit();
      await tick();
      expect(s.status('c1').wait).toBe(wait);
      changes = 0;
      now += TICK_MS;
      await tick();
      // The screens are not told every minute.
      expect(changes).toBe(0);
    });

    it('the status is of now, also while another project keeps the turn', async () => {
      const page = (brainDir: string) =>
        brainDir === 'one' ? [auditor] : [bot];
      settings = { c1: mine({ paused: true }), c2: on() };
      candidates = [];
      const s = startAudit({
        project: (id) => ({
          place: 'Shellie',
          brainDir: id === 'c1' ? 'one' : 'two',
          onFor,
        }),
        readPages: async (d) => ({ bots: page(d), broken: [] }),
      });
      await tick();
      expect(s.status('c1').wait).toBe('paused');
      settings.c1 = mine();
      candidates = [1];
      await nextLook();
      expect(runOrder).toEqual(['triage 1']);
      expect(s.status('c1').wait).toBe('nothing-new');
    });

    it('on another computer it asks nothing of this person', async () => {
      pages = [ok(elsewhere)];
      settings.c1 = on({ model: null, testedModel: null });
      const s = startAudit();
      await tick();
      expect(s.status('c1')).toEqual({
        wait: 'no-bot',
        broken: [],
        lookFailed: [],
        didNothing: [],
        notFor: [],
        held: [],
      });
      expect(s.holdOfBot('c1', elsewhere)).toEqual({
        hold: null,
        reason: null,
      });
      expect(s.holdOfBot('c1', auditor).hold).toBe('no-model');
    });

    it('beside another bot it says nothing for the project', async () => {
      settings.c1 = on();
      const s = startAudit();
      await tick();
      expect(s.status('c1').wait).toBe('nothing-new');
    });
  });

  describe('on one item', () => {
    const NO = 'This bot goes through the code and works on no item.';
    it('is not tried, nor as a draft', async () => {
      const tries: TriageJob[] = [];
      const s = startAudit({
        tryItem: async (job) => {
          tries.push(job);
          return { outcome: 'tried', runId: 't' };
        },
      });
      await expect(s.tryItem('c1', 'security-auditor', 7)).rejects.toThrow(NO);
      await expect(
        s.tryItem('c1', 'made', 7, undefined, { ...auditor, id: 'made' }),
      ).rejects.toThrow(NO);
      expect(tries).toEqual([]);
    });

    it('is not started, nor offered', async () => {
      const s = startAudit();
      const item = { itemId: 7, repo: null, title: 'x', id: 'w1' };
      expect(await s.start('c1', 'security-auditor', item)).toEqual({
        ok: false,
        reason: NO,
      });
      expect((await s.startable('c1')).map((b) => b.botId)).not.toContain(
        'security-auditor',
      );
      expect(store.wishes('c1')).toEqual([]);
    });
  });

  describe('when a person asks for it now', () => {
    it('runs at once, on the battery and beside an agent at work', async () => {
      flags.battery = true;
      flags.working = true;
      candidates = [1];
      const s = startAudit();
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      await rest(s);
      expect(runOrder).toEqual(['c1 audit']);
      expect(auditLooks[0].byHand).toBe(true);
    });

    it('does not wait for the five minutes', async () => {
      due = {};
      const s = startAudit();
      await tick();
      await s.auditNow('c1');
      await rest(s);
      expect(auditLooks.map((l) => l.byHand)).toEqual([false, true]);
      // Nothing to look at: it ends quietly.
      expect(audits).toEqual([]);
      await tick();
      expect(auditLooks).toHaveLength(2);
    });

    it.each<[string, () => void]>([
      [
        'Bots are paused on this computer.',
        () => (settings.c1 = mine({ paused: true })),
      ],
      [
        'A colleague paused the bots for the whole team.',
        () => (flags.teamPaused = true),
      ],
      [
        'It needs your OK first. Give it on the bot’s page.',
        () => (settings.c1 = on()),
      ],
      ['It runs on Kim’s computer.', () => (pages = [ok(bot), ok(elsewhere)])],
      [
        'It runs on no computer yet.',
        () => (pages = [ok({ ...auditor, runner: undefined })]),
      ],
      ['The project has no Security auditor.', () => (pages = [ok(bot)])],
    ])('is refused: %s', async (reason, change) => {
      change();
      const s = startAudit();
      expect(await s.auditNow('c1')).toEqual({ ok: false, reason });
      await rest(s);
      expect(auditLooks).toEqual([]);
    });

    it('is refused when there is nothing it would do, by what rests now', async () => {
      const s = startAudit();
      auditWhy = (o) => (o.skip(auditKey(4)) ? 'It rests.' : null);
      ends = [failed('setup')];
      await tick();
      expect(audits).toHaveLength(1);
      expect(await s.auditNow('c1')).toEqual({
        ok: false,
        reason: 'It rests.',
      });
      await rest(s);
      expect(auditLooks).toHaveLength(1);
      now += ITEM_SKIP_MS;
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      await rest(s);
      expect(audits).toHaveLength(2);
    });

    it('is refused with why its file cannot be read', async () => {
      const s = startAudit();
      auditWhy = () => {
        throw new Error('It cannot be read.');
      };
      expect(await s.auditNow('c1')).toEqual({
        ok: false,
        reason: 'It cannot be read.',
      });
    });

    it('says why with the bot when only the look showed that nothing is left', async () => {
      const s = startAudit();
      await tick();
      due = {};
      auditLook = async () => {
        auditWhy = () => 'It rests.';
      };
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      await rest(s);
      // It is no failure, and the page does not say it as one.
      expect(s.status('c1')).toMatchObject({
        lookFailed: [],
        didNothing: [{ id: auditor.id, reason: 'It rests.' }],
      });
      auditLook = null;
      await nextLook();
      expect(s.status('c1').didNothing).toEqual([]);
    });

    it('is refused at its own limit and at the budget, not at the limits of the others', async () => {
      flags.room = false;
      flags.computerRoom = false;
      let budget: 'month' | null = null;
      const s = startAudit({ budgetStops: () => budget });
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      await rest(s);
      budget = 'month';
      expect(await s.auditNow('c1')).toEqual({
        ok: false,
        reason: 'The monthly budget is used up.',
      });
      budget = null;
      vi.spyOn(store, 'usedBy').mockReturnValue({
        tokens: AUDIT_LIMIT_DEFAULT,
        eur: 0,
      });
      expect(await s.auditNow('c1')).toEqual({
        ok: false,
        reason: `${BOT_USED_UP}.`,
      });
      vi.restoreAllMocks();
    });

    /** Triage at work on item 1, until it is freed. */
    const triaging = async () => {
      let free = () => undefined as void;
      results = [
        () =>
          new Promise((r) => {
            free = () => r({ outcome: 'posted', runId: 't' });
          }),
      ];
      candidates = [1, 2];
      void tick();
      await vi.waitFor(() => expect(jobs).toHaveLength(1));
      return () => free();
    };
    const press = (s: ReturnType<typeof start>, itemId: number) =>
      s.start('c1', 'triage', {
        itemId,
        repo: null,
        title: 'x',
        id: `w${itemId}`,
      });

    it('waits for the run that goes and for earlier starts of a person, and a second press changes nothing', async () => {
      const s = startAudit();
      const free = await triaging();
      await press(s, 7);
      now += 1;
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      now += 1;
      await press(s, 8);
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      expect(audits).toEqual([]);
      free();
      await rest(s);
      expect(runOrder).toEqual([
        'triage 1',
        'triage 7',
        'c1 audit',
        'triage 8',
      ]);
      await tick();
      expect(runOrder.at(-1)).toBe('triage 2');
      expect(audits).toHaveLength(1);
    });

    it('asked while an audit goes, it goes once more after it', async () => {
      const free = going();
      const s = startAudit();
      await s.auditNow('c1');
      await vi.waitFor(() => expect(audits).toHaveLength(1));
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      free();
      await rest(s);
      expect(audits).toHaveLength(2);
    });

    it('is dropped when it may no longer run at its turn', async () => {
      const s = startAudit();
      const free = await triaging();
      expect(await s.auditNow('c1')).toEqual({ ok: true });
      settings.c1 = mine({ paused: true });
      free();
      await rest(s);
      settings.c1 = mine();
      candidates = [];
      flags.battery = true;
      await tick();
      expect(auditLooks).toEqual([]);
    });
  });

  it('Try again looks at once', async () => {
    pages = [ok(auditor)];
    due = {};
    const s = startAudit();
    await tick();
    const target = { itemId: auditKey(4), repo: null };
    s.forget('c1', auditor.id, target);
    expect(s.waits('c1', auditor.id, target)).toBe(true);
    await s.lookNow('c1');
    // The next day it is due is no reason to do nothing: a person asked.
    expect(auditLooks.map((l) => l.byHand)).toEqual([false, true]);
    expect(s.waits('c1', auditor.id, target)).toBe(false);
  });

  it('Try again says why it started nothing, as Run now does', async () => {
    due = {};
    auditWhy = () => 'It rests.';
    const s = startAudit();
    await tick();
    expect(s.status('c1').didNothing).toEqual([]);
    s.forget('c1', auditor.id, { itemId: auditKey(4), repo: null });
    await s.lookNow('c1');
    await rest(s);
    expect(s.status('c1').didNothing).toEqual([
      { id: auditor.id, reason: 'It rests.' },
    ]);
  });

  it.each<[string, (s: ReturnType<typeof start>) => Promise<unknown>]>([
    ['a pause', async () => (settings.c1 = mine({ paused: true }))],
    [
      'a person’s start',
      (s) =>
        s.start('c1', 'triage', { itemId: 7, repo: null, title: 'x', id: 'w' }),
    ],
  ])('Try again is kept over %s while it looks', async (_what, meanwhile) => {
    due = {};
    const s = startAudit();
    await tick();
    const target = { itemId: auditKey(4), repo: null };
    s.forget('c1', auditor.id, target);
    due = { c1: 4 };
    auditLook = async () => {
      auditLook = null;
      await meanwhile(s);
    };
    await tick();
    await rest(s);
    expect(audits).toEqual([]);
    expect(s.waits('c1', auditor.id, target)).toBe(true);
    settings.c1 = mine();
    await tick();
    expect(audits).toHaveLength(1);
    expect(s.waits('c1', auditor.id, target)).toBe(false);
  });

  it('Try again after a look that failed keeps to the rests', async () => {
    const s = startAudit();
    auditLook = () => Promise.reject(new Error('no'));
    await tick();
    s.forget('c1', auditor.id, { itemId: auditKey(4), repo: null });
    await tick();
    await tick();
    await nextLook();
    expect(auditLooks).toHaveLength(2);
  });

  it('starts nothing once Shellie closes while it looks', async () => {
    const s = startAudit();
    auditLook = async () => s.stop();
    await tick();
    expect(audits).toEqual([]);
  });
});
