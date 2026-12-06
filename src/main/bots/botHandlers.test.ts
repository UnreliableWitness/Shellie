import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  botGrant,
  botsOf,
  defaultBotsAll,
  parseBotPage,
  type BotsAll,
  type BotsSettings,
} from '../../shared/bots';
import { BOT_REFUSALS } from '../../shared/botView';
import type { Connection } from '../../shared/types';
import { AdoClient } from '../services/AdoClient';
import { GitClient } from '../services/GitClient';
import { adoItems, type AdoItems } from '../test-helpers/adoItems';
import { startAdoServer, type AdoServer } from '../test-helpers/adoServer';
import { cleanupTempRepos, git, makeRepo } from '../test-helpers/gitRepo';
import { AzureDevOpsTracker } from '../trackers/AzureDevOpsTracker';
import { createBotHandlers, type BotHandlerDeps } from './botHandlers';
import type { KeeperProposal } from '../../shared/botKeeper';
import { noteRun, readKeeper } from './keeper/store';
import { BotStore, type BotRun } from './BotStore';
import type { Bots } from './startBots';

const MODEL = 'opencode/glm-5.3';
const P = 'c1';
const NOW = Date.parse('2026-12-05T10:00:00Z');
const connection = {
  id: P,
  name: 'Fenix',
  organizationUrl: 'https://dev.azure.com/acme',
  project: 'Shellie',
  user: 'Dries Hoebeke',
} as Connection;

let server: AdoServer;
let ado: AdoItems;
let store: BotStore;
let data: string;
let brain: string | null;
let all: BotsAll;
let scheduler: ReturnType<typeof fakeScheduler>;
let changed: number;
let sent: string[];
let steps: { project: string; runId: string | null; step: string }[];
let testAnswer: { message: string } | null;

type Running = ReturnType<Bots['running']>;
const fakeScheduler = () => {
  const s = {
    now: null as Running,
    looked: [] as string[],
    stopped: 0,
    tries: [] as { project: string; botId: string; itemId: number }[],
    endTry: null as ((r: Awaited<ReturnType<Bots['tryItem']>>) => void) | null,
    posted: [] as string[],
    postAnswer: { ok: true } as Awaited<ReturnType<Bots['postTry']>>,
  };
  const bots = {
    status: () => ({ wait: 'nothing-new' as const, broken: [] }),
    running: () => s.now,
    stopRun: async () => {
      s.stopped += 1;
      s.now = null;
    },
    lookNow: async (project: string) => {
      s.looked.push(project);
    },
    tryItem: (project: string, botId: string, itemId: number) => {
      s.tries.push({ project, botId, itemId });
      return new Promise<Awaited<ReturnType<Bots['tryItem']>>>((resolve) => {
        s.endTry = resolve;
      });
    },
    postTry: async (_project: string, runId: string) => {
      s.posted.push(runId);
      return s.postAnswer;
    },
    runLog: async (project: string, runId: string) => ({
      log: `log of ${project}/${runId}`,
      truncated: false,
      output: null,
      outFiles: [],
    }),
  } as unknown as Bots;
  return { s, bots };
};

const deps = (over: Partial<BotHandlerDeps> = {}): BotHandlerDeps => ({
  store,
  settings: {
    get: () => ({ bots: all }),
    updateBotsOf: async (id, fn) => {
      all = { projects: { ...all.projects, [id]: fn(botsOf(all, id)) } };
    },
  },
  bots: () => scheduler.bots,
  git: new GitClient(),
  installId: 'install-me',
  connection: (id) => (id === P ? connection : null),
  tracker: () =>
    new AzureDevOpsTracker(new AdoClient(server.url, async () => 'pat')),
  brainOf: () =>
    brain ? { id: 'b1', name: 'Fenix', dir: brain, shared: true } : null,
  usage: () => ({ day: '2026-12-05', tokens: 41_200, eur: 0.1 }),
  testModel: async () => testAnswer,
  afterBrainCommit: (id) => sent.push(id),
  changed: () => (changed += 1),
  progress: (p) => steps.push(p),
  now: () => NOW,
  ...over,
});
const api = (over: Partial<BotHandlerDeps> = {}) =>
  createBotHandlers(deps(over));
const h = (over: Partial<BotHandlerDeps> = {}) => api(over).handlers;
const set = (s: Partial<BotsSettings>) => {
  all = { projects: { [P]: { ...botsOf(all, P), ...s } } };
};
const tested = () => set({ model: MODEL, testedModel: MODEL });
const page = (id: string) =>
  parseBotPage(id, git(brain!, 'show', `HEAD:bots/${id}.md`));
const run = (over: Partial<BotRun>): BotRun => ({
  id: 'r1',
  botId: 'triage',
  itemId: 7,
  itemTitle: 'Export fails',
  startedAt: '2026-12-05T09:00:00.000Z',
  endedAt: '2026-12-05T09:01:00.000Z',
  outcome: 'posted',
  reason: null,
  sessionId: null,
  model: MODEL,
  tokens: 9400,
  eur: 0.03,
  report: null,
  comment: null,
  notes: [],
  read: [],
  posted: true,
  feedback: null,
  ...over,
});
const report = (risk: 'low' | 'high') => ({
  size: 'm' as const,
  risk,
  summary: 'It is.',
  brain: [],
  code: [],
  closeTo: [],
  missing: [],
  dropped: 0,
});

beforeEach(async () => {
  server = await startAdoServer();
  ado = adoItems(server, { org: '', project: 'Shellie', now: () => NOW });
  brain = makeRepo('brain');
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-bothandlers-')),
  );
  store = new BotStore(data);
  await store.load();
  all = defaultBotsAll();
  scheduler = fakeScheduler();
  changed = 0;
  sent = [];
  steps = [];
  testAnswer = null;
});
afterEach(async () => {
  await server.close();
  cleanupTempRepos();
  fs.rmSync(data, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

describe('adding a bot and its job', () => {
  it('adds the Triage bot to the brain with the shipped job', async () => {
    await h()['bot:add'](P);
    const p = page('triage');
    expect(p).toMatchObject({
      ok: true,
      bot: {
        name: 'Triage',
        kind: 'triage',
        since: '2026-12-05T10:00:00.000Z',
      },
    });
    expect(git(brain!, 'log', '-1', '--format=%s').trim()).toBe(
      'Brain: bot triage',
    );
    expect(git(brain!, 'log', '-1', '--format=%an').trim()).toBe(
      'Dries Hoebeke',
    );
    expect(sent).toEqual(['b1']);
    expect(changed).toBeGreaterThan(0);
  });
  it('refuses a second one, and a project without a brain', async () => {
    await h()['bot:add'](P);
    await expect(h()['bot:add'](P)).rejects.toThrow(BOT_REFUSALS.exists);
    brain = null;
    await expect(h()['bot:add'](P)).rejects.toThrow(BOT_REFUSALS.brain);
  });
  it('saves a changed job as typed and keeps since', async () => {
    await h()['bot:add'](P);
    const job = 'Rate it.\n\n<b>Be brief</b> & plain.';
    await h({ now: () => NOW + 60_000 })['bot:saveJob'](
      P,
      'triage',
      `${job}\n`,
    );
    const p = page('triage');
    expect(p.ok && p.bot.job).toBe(job);
    expect(p.ok && p.bot.since).toBe('2026-12-05T10:00:00.000Z');
  });
  it('refuses an empty job and a bot that is not there', async () => {
    await h()['bot:add'](P);
    await expect(h()['bot:saveJob'](P, 'triage', '  \n')).rejects.toThrow(
      BOT_REFUSALS.emptyJob,
    );
    await expect(h()['bot:saveJob'](P, 'other', 'x')).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
  });
});

describe('switching on', () => {
  it('needs the tick, a brain, a bot and a tested model, in that order', async () => {
    const on = (ack: boolean) => h()['bot:switchOn'](P, ack);
    await expect(on(false)).rejects.toThrow(BOT_REFUSALS.tick);
    await expect(on(true)).rejects.toThrow(BOT_REFUSALS.none);
    await h()['bot:add'](P);
    await expect(on(true)).rejects.toThrow(BOT_REFUSALS.model);
    set({ model: MODEL, testedModel: 'opencode/other' });
    await expect(on(true)).rejects.toThrow(BOT_REFUSALS.model);
    expect(botsOf(all, P).enabled).toBe(false);
    const saved = brain;
    brain = null;
    await expect(on(true)).rejects.toThrow(BOT_REFUSALS.brain);
    brain = saved;
    expect(botsOf(all, P).enabled).toBe(false);
  });
  it('switches on: enabled, every bot accepted, this computer on the list, a look at once', async () => {
    await h()['bot:add'](P);
    tested();
    set({ paused: true });
    await store.switchOff(P, 'another model answered');
    const s = await h()['bot:switchOn'](P, true);
    expect(s).toMatchObject({
      enabled: true,
      paused: false,
      accepted: { triage: botGrant('triage') },
    });
    expect(
      JSON.parse(fs.readFileSync(path.join(brain!, 'brain/bots.json'), 'utf8'))
        .runners,
    ).toEqual([
      {
        installId: 'install-me',
        name: 'Dries Hoebeke',
        since: '2026-12-05T10:00:00.000Z',
      },
    ]);
    expect(store.setup(P).off).toBeNull();
    expect(scheduler.s.looked).toEqual([P]);
    const view = await h()['bot:get'](P);
    expect(view.runners).toEqual([
      { name: 'Dries Hoebeke', since: '2026-12-05T10:00:00.000Z', me: true },
    ]);
    expect(view.bots[0].state).toBe('on');
  });
  it('a bot switched off here is not accepted by switching on', async () => {
    await h()['bot:add'](P);
    tested();
    set({ off: ['triage'] });
    const s = await h()['bot:switchOn'](P, true);
    expect(s.accepted).toEqual({});
  });
  it('saving the setup never switches on, picks a model or accepts', async () => {
    const s = await h()['bot:save'](P, {
      limit: { kind: 'tokens', perDay: 100_000 },
      when: 'open',
      mainsOnly: false,
      enabled: true,
      model: MODEL,
      testedModel: MODEL,
      accepted: { triage: 'x' },
    } as never);
    expect(s).toMatchObject({
      enabled: false,
      model: null,
      testedModel: null,
      accepted: {},
      when: 'open',
      mainsOnly: false,
      limit: { kind: 'tokens', perDay: 100_000 },
    });
    await expect(
      h()['bot:save'](P, {
        limit: 'lots',
        when: 'open',
        mainsOnly: true,
      } as never),
    ).rejects.toThrow();
  });
  it('a new bot waits for its own tick', async () => {
    await h()['bot:add'](P);
    tested();
    set({ enabled: true });
    expect((await h()['bot:get'](P)).bots[0].state).toBe('needs-tick');
    await expect(h()['bot:accept'](P, 'triage', false)).rejects.toThrow(
      BOT_REFUSALS.tick,
    );
    await expect(h()['bot:accept'](P, 'nope', true)).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    const s = await h()['bot:accept'](P, 'triage', true);
    expect(s.accepted).toEqual({ triage: botGrant('triage') });
    expect((await h()['bot:get'](P)).bots[0].state).toBe('on');
  });
  it('switches off: not enabled, off the list, a run of this project stopped', async () => {
    await h()['bot:add'](P);
    tested();
    await h()['bot:switchOn'](P, true);
    scheduler.s.now = { project: P, itemId: 7, runId: null };
    const s = await h()['bot:switchOff'](P);
    expect(s.enabled).toBe(false);
    expect(scheduler.s.stopped).toBe(1);
    expect(
      JSON.parse(fs.readFileSync(path.join(brain!, 'brain/bots.json'), 'utf8'))
        .runners,
    ).toEqual([]);
    expect((await h()['bot:get'](P)).bots[0].state).toBe('not-on');
  });
  it('switching off works when the brain is gone', async () => {
    set({ enabled: true });
    brain = null;
    expect((await h()['bot:switchOff'](P)).enabled).toBe(false);
  });
  it('pauses, carries on, and switches one bot off here and on again', async () => {
    set({ enabled: true, accepted: { triage: botGrant('triage') } });
    await h()['bot:add'](P);
    expect((await h()['bot:pause'](P, true)).paused).toBe(true);
    expect((await h()['bot:pause'](P, false)).paused).toBe(false);
    expect((await h()['bot:botOff'](P, 'triage', true)).off).toEqual([
      'triage',
    ]);
    expect((await h()['bot:botOff'](P, 'triage', true)).off).toEqual([
      'triage',
    ]);
    expect((await h()['bot:get'](P)).bots[0].state).toBe('off-here');
    expect((await h()['bot:botOff'](P, 'triage', false)).off).toEqual([]);
  });
});

describe('the model test', () => {
  it('saves the model as chosen and tested, and clears a switch-off', async () => {
    await store.switchOff(P, 'another model answered');
    expect(await h()['bot:test'](P, MODEL)).toEqual({ ok: true });
    expect(botsOf(all, P)).toMatchObject({ model: MODEL, testedModel: MODEL });
    expect(store.setup(P).off).toBeNull();
  });
  it('a failed test saves nothing', async () => {
    testAnswer = { message: `${MODEL} did not answer` };
    expect(await h()['bot:test'](P, MODEL)).toEqual({
      ok: false,
      message: `${MODEL} did not answer`,
    });
    expect(botsOf(all, P).model).toBeNull();
    const asked = vi.fn(async () => null);
    expect(
      await h({ testModel: asked })['bot:test'](P, 'not a model' as never),
    ).toEqual({
      ok: false,
      message: 'not a model is not a model a bot can run with',
    });
    expect(
      await h({ testModel: asked })['bot:test'](P, 'claude-code:gpt' as never),
    ).toEqual({
      ok: false,
      message: 'claude-code:gpt is not a model a bot can run with',
    });
    expect(asked).not.toHaveBeenCalled();
  });

  it('a Claude Code model is tested and kept like an OpenCode one, and its limit can be in euros', async () => {
    const asked = vi.fn(async () => null);
    const handlers = h({ testModel: asked });
    expect((await handlers['bot:get'](P)).euroLimitOffered).toBe(false);
    expect(await handlers['bot:test'](P, 'claude-code:sonnet')).toEqual({
      ok: true,
    });
    expect(asked).toHaveBeenCalledWith('claude-code:sonnet', P);
    expect(botsOf(all, P)).toMatchObject({
      model: 'claude-code:sonnet',
      testedModel: 'claude-code:sonnet',
      enabled: false,
    });
    expect((await handlers['bot:get'](P)).euroLimitOffered).toBe(true);
  });
});

describe('the view', () => {
  it('a project without a brain, and one without bots', async () => {
    brain = null;
    expect(await h()['bot:get'](P)).toMatchObject({
      project: 'Shellie',
      brain: null,
      bots: [],
      wait: 'nothing-new',
      signedInAs: 'Dries Hoebeke',
      usage: { tokens: 41_200, limit: { kind: 'tokens', perDay: 500_000 } },
    });
    brain = makeRepo('brain2');
    expect(await h()['bot:get'](P)).toMatchObject({
      brain: { id: 'b1', name: 'Fenix', shared: true },
      bots: [],
    });
    await expect(h()['bot:get']('gone')).rejects.toThrow(
      'The project is not in Shellie any more',
    );
  });
  it('before the scheduler started the view still opens', async () => {
    const v = await h({ bots: () => null })['bot:get'](P);
    expect(v).toMatchObject({ wait: 'off', running: null });
  });
  it('a bot card: creature, who changed it, the week on this computer', async () => {
    await h()['bot:add'](P);
    await store.start(P, run({ id: 'a', report: report('high') }));
    await store.start(P, run({ id: 'b', itemId: 8, report: report('low') }));
    await store.start(
      P,
      run({ id: 'c', itemId: 9, outcome: 'failed', posted: false, eur: null }),
    );
    await store.start(
      P,
      run({ id: 'old', itemId: 3, startedAt: '2026-11-20T09:00:00.000Z' }),
    );
    await store.start(
      P,
      run({ id: 't', itemId: 4, outcome: 'tried', posted: false }),
    );
    const v = await h()['bot:get'](P);
    expect(v.bots[0]).toMatchObject({
      creature: 'octopus',
      state: 'not-on',
      changed: { by: 'Dries Hoebeke' },
      week: { posted: 2, failed: 1, highRisk: 1, tokens: 37_600 },
    });
    expect(v.bots[0].week.eur).toBeCloseTo(0.09);
    expect(v.runs.map((r) => r.id)).toEqual(['t', 'old', 'c', 'b', 'a']);
    expect(v.runs.at(-1)).toMatchObject({ size: 'm', risk: 'high' });
  });
  it('a page that cannot be run is listed as broken', async () => {
    fs.mkdirSync(path.join(brain!, 'bots'));
    fs.writeFileSync(
      path.join(brain!, 'bots', 'prepare.md'),
      '---\nname: Prepare\nkind: prepare\nsince: 2026-12-05T09:00:00Z\n---\n\nDo it.\n',
    );
    git(brain!, 'add', '.');
    git(brain!, 'commit', '-q', '-m', 'a newer bot');
    const v = await h()['bot:get'](P);
    expect(v.broken).toEqual([{ id: 'prepare', reason: 'newer-shellie' }]);
    expect(v.bots).toEqual([]);
  });
  it('a run that is going, with its step; a try is told apart', async () => {
    await h()['bot:add'](P);
    await store.start(
      P,
      run({ id: 'now', outcome: 'running', endedAt: null, posted: false }),
    );
    scheduler.s.now = { project: P, itemId: 7, runId: 'now' };
    const a = api();
    a.line(
      P,
      'now',
      JSON.stringify({
        type: 'tool_use',
        part: {
          tool: 'read',
          state: { input: { filePath: '/x/work/brain/wiki/exports.md' } },
        },
      }),
    );
    a.line(P, 'now', 'noise');
    expect(steps).toEqual([
      { project: P, runId: 'now', step: 'Reading the brain: wiki/exports.md' },
    ]);
    expect((await a.handlers['bot:get'](P)).running).toEqual({
      runId: 'now',
      botId: 'triage',
      itemId: 7,
      itemTitle: 'Export fails',
      startedAt: '2026-12-05T09:00:00.000Z',
      kind: 'run',
      step: 'Reading the brain: wiki/exports.md',
    });
    // Another project's run is not this project's.
    scheduler.s.now = { project: 'other', itemId: 7, runId: 'now' };
    expect((await a.handlers['bot:get'](P)).running).toBeNull();
    // What it opened is kept with the run once it ended.
    await store.finish(P, 'now', { outcome: 'posted', endedAt: 'x' });
    await vi.waitFor(() =>
      expect(store.run(P, 'now')?.read).toEqual(['brain/wiki/exports.md']),
    );
  });
});

describe('trying a bot', () => {
  beforeEach(async () => {
    await h()['bot:add'](P);
  });
  it('needs a tested model and a bot that is there', async () => {
    await expect(h()['bot:try'](P, 'triage', 7)).rejects.toThrow(
      BOT_REFUSALS.model,
    );
    tested();
    await expect(h()['bot:try'](P, 'nope', 7)).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    await expect(
      h({ bots: () => null })['bot:try'](P, 'triage', 7),
    ).rejects.toThrow(BOT_REFUSALS.notStarted);
    expect(scheduler.s.tries).toEqual([]);
  });
  it('answers at once; the view says queued, then running, then tried', async () => {
    tested();
    const a = api();
    scheduler.s.now = { project: P, itemId: 5, runId: null };
    expect(await a.handlers['bot:try'](P, 'triage', 7)).toEqual({
      queued: true,
    });
    expect(scheduler.s.tries).toEqual([
      { project: P, botId: 'triage', itemId: 7 },
    ]);
    let v = await a.handlers['bot:get'](P);
    expect(v.queuedTry).toEqual({ itemId: 7 });
    expect(v.running?.kind).toBe('run');
    // One try at a time.
    await expect(a.handlers['bot:try'](P, 'triage', 8)).rejects.toThrow(
      'A try is already going or waiting',
    );
    scheduler.s.now = { project: P, itemId: 7, runId: null };
    v = await a.handlers['bot:get'](P);
    expect(v.queuedTry).toBeNull();
    expect(v.running?.kind).toBe('try');
    scheduler.s.now = null;
    scheduler.s.endTry!({ outcome: 'tried', runId: 'r9' });
    await vi.waitFor(async () =>
      expect((await a.handlers['bot:get'](P)).tried).toEqual({
        itemId: 7,
        runId: 'r9',
        reason: null,
      }),
    );
    expect(await a.handlers['bot:try'](P, 'triage', 8)).toEqual({
      queued: false,
    });
    expect((await a.handlers['bot:get'](P)).tried).toBeNull();
  });
  it('a try that failed says why', async () => {
    tested();
    const a = api();
    await a.handlers['bot:try'](P, 'triage', 7);
    scheduler.s.endTry!({
      outcome: 'failed',
      kind: 'item',
      reason: 'The bot handed back no report',
      runId: 'r9',
    });
    await vi.waitFor(async () =>
      expect((await a.handlers['bot:get'](P)).tried).toEqual({
        itemId: 7,
        runId: 'r9',
        reason: 'The bot handed back no report',
      }),
    );
  });
  it('posts a try through the engine and passes its refusal on', async () => {
    expect(await h()['bot:postTry'](P, 'r9')).toEqual({ ok: true });
    scheduler.s.postAnswer = {
      ok: false,
      reason: 'The item was triaged in the meantime',
    };
    expect(await h()['bot:postTry'](P, 'r9')).toEqual({
      ok: false,
      reason: 'The item was triaged in the meantime',
    });
    expect(scheduler.s.posted).toEqual(['r9', 'r9']);
  });
  it('throws a try away, and only a try', async () => {
    await store.start(P, run({ id: 't', outcome: 'tried', posted: false }));
    await store.start(P, run({ id: 'p' }));
    await h()['bot:dropTry'](P, 't');
    await h()['bot:dropTry'](P, 'p');
    expect(store.runs(P).map((r) => r.id)).toEqual(['p']);
  });
  it('stops the run of this project only', async () => {
    scheduler.s.now = { project: 'other', itemId: 7, runId: null };
    await h()['bot:stop'](P);
    expect(scheduler.s.stopped).toBe(0);
    scheduler.s.now = { project: P, itemId: 7, runId: null };
    await h()['bot:stop'](P);
    expect(scheduler.s.stopped).toBe(1);
  });
});

describe('runs', () => {
  it('one run with what is kept of it', async () => {
    await h()['bot:add'](P);
    await store.start(
      P,
      run({
        id: 'a',
        report: report('high'),
        comment: '**Size M**',
        read: ['x'],
      }),
    );
    const v = await h()['bot:run'](P, 'a');
    expect(v).toMatchObject({
      run: {
        id: 'a',
        model: MODEL,
        comment: '**Size M**',
        read: ['x'],
        eur: 0.03,
      },
      bot: { id: 'triage' },
      itemUrl: 'https://dev.azure.com/acme/Shellie/_workitems/edit/7',
    });
    expect(await h()['bot:run'](P, 'nope')).toBeNull();
  });
  it('keeps feedback on this computer', async () => {
    await store.start(P, run({ id: 'a' }));
    await h()['bot:feedback'](P, 'a', false, '  Two days at most.  ');
    expect(store.run(P, 'a')?.feedback).toEqual({
      right: false,
      note: 'Two days at most.',
    });
    await expect(h()['bot:feedback'](P, 'nope', true, '')).rejects.toThrow(
      'That run is not kept any more',
    );
    expect(server.requests).toEqual([]);
  });
});

describe('what Azure DevOps knows', () => {
  beforeEach(async () => {
    await h()['bot:add'](P);
    ado.add(7, {
      'System.Title': 'Export fails',
      'System.Tags': 'triaging; triaging-beef00',
    });
    ado.add(8, {
      'System.Title': 'Rotate the keys',
      'System.Tags': 'triaged; size-m; risk-high',
    });
    ado.add(9, { 'System.Title': 'Typo on the upload page' });
    ado.add(10, {
      'System.Title': 'Left alone',
      'System.Tags': 'triage-failed',
    });
  });
  it('who is triaging and what was triaged', async () => {
    const t = await h()['bot:team'](P);
    expect(t.claims).toMatchObject([
      { itemId: 7, title: 'Export fails', by: 'Anna' },
    ]);
    expect(t.triaged).toMatchObject([
      { itemId: 8, by: 'Anna', size: 'm', risk: 'high' },
    ]);
  });
  it("the item this computer is triaging is not a colleague's", async () => {
    scheduler.s.now = { project: P, itemId: 7, runId: null };
    expect((await h()['bot:team'](P)).claims).toEqual([]);
  });
  it('fails when Azure DevOps cannot be asked', async () => {
    await expect(h({ tracker: () => null })['bot:team'](P)).rejects.toThrow(
      'The Azure DevOps connection is not there',
    );
  });
  it('items to try: recent ones, by words, by number', async () => {
    const items = h()['bot:items'];
    expect((await items(P, '')).map((i) => [i.id, i.state])).toEqual(
      expect.arrayContaining([
        [7, 'claimed'],
        [8, 'triaged'],
        [9, 'new'],
        [10, 'left'],
      ]),
    );
    expect((await items(P, 'UPLOAD typo')).map((i) => i.id)).toEqual([9]);
    expect((await items(P, '#8'))[0]).toMatchObject({
      id: 8,
      title: 'Rotate the keys',
      size: 'm',
      risk: 'high',
    });
    expect(await items(P, '999')).toEqual([]);
  });
  it("a colleague's triage: the comment that is on the item", async () => {
    const text = '**Size M, risk high.** Because.\n\nTriage, by Shellie';
    server.route('GET', '/Shellie/_apis/wit/workItems/8/comments', {
      body: {
        comments: [
          {
            text,
            createdBy: { displayName: 'Bram' },
            createdDate: '2026-12-04T17:20:00Z',
          },
          {
            text: 'Thanks',
            createdBy: { displayName: 'Anna' },
            createdDate: 'x',
          },
        ],
      },
    });
    expect(await h()['bot:teamRun'](P, 8)).toMatchObject({
      itemId: 8,
      title: 'Rotate the keys',
      comment: text,
      by: 'Bram',
      tags: ['triaged', 'size-m', 'risk-high'],
      itemUrl: 'https://dev.azure.com/acme/Shellie/_workitems/edit/8',
    });
  });
  it('gives an item that was left alone to the bots again', async () => {
    await store.itemFailed(P, 10);
    await h()['bot:retry'](P, 10);
    expect(ado.tags(10)).toEqual([]);
    expect(store.itemFailures(P, 10)).toBeNull();
    expect(scheduler.s.looked).toEqual([P]);
  });
});

describe('the Brain keeper on the screens', () => {
  const PAGE = '# Orders\n\n## Reordering\n\nReordering copies every line.\n';
  const writer = {
    git: new GitClient(),
    person: { installId: 'other', name: 'Anna Peeters' },
  };
  const proposal = (over: Partial<KeeperProposal> = {}): KeeperProposal => ({
    id: 'p1',
    itemId: 7,
    itemTitle: 'Reorder',
    prs: [8],
    page: 'wiki/orders.md',
    section: 'Reordering',
    before: 'copies every line',
    after: 'copies only orderable lines',
    why: 'Decided in the item.',
    evidence: [{ kind: 'pr', id: 8 }],
    by: 'Anna Peeters',
    at: '2026-12-05T09:00:00.000Z',
    state: 'open',
    answered: null,
    ...over,
  });
  const note = (p: KeeperProposal | null, question = false) =>
    noteRun(writer, brain!, {
      itemId: 7,
      prs: [8],
      at: '2026-12-05T09:00:00.000Z',
      proposal: p,
      question: question
        ? {
            id: 'q1',
            itemId: 9,
            itemTitle: 'Quotes',
            question: 'Do quotes keep their prices?',
            by: 'Anna Peeters',
            at: '2026-12-05T09:30:00.000Z',
            state: 'open',
            answered: null,
          }
        : null,
    });
  const pageNow = () =>
    fs.readFileSync(path.join(brain!, 'wiki', 'orders.md'), 'utf8');
  beforeEach(() => {
    fs.mkdirSync(path.join(brain!, 'wiki'), { recursive: true });
    fs.mkdirSync(path.join(brain!, 'brain'), { recursive: true });
    fs.writeFileSync(path.join(brain!, 'wiki', 'orders.md'), PAGE);
    git(brain!, 'add', '-A');
    git(brain!, 'commit', '-q', '-m', 'page');
  });

  it('adds a bot of a kind, once, and says which kinds are still to add', async () => {
    expect((await h()['bot:get'](P)).addable).toEqual(['triage', 'keeper']);
    await h()['bot:add'](P, 'keeper');
    expect(page('keeper')).toMatchObject({
      ok: true,
      bot: { id: 'keeper', kind: 'keeper', name: 'Brain keeper' },
    });
    await expect(h()['bot:add'](P, 'keeper')).rejects.toThrow(
      BOT_REFUSALS.exists,
    );
    await expect(h()['bot:add'](P, 'nope' as never)).rejects.toThrow(
      BOT_REFUSALS.kind,
    );
    const v = await h()['bot:get'](P);
    expect(v.addable).toEqual(['triage']);
    expect(v.bots[0].keeper).toEqual({
      checked: 0,
      proposed: 0,
      covered: 0,
      asked: 0,
      accepted: 0,
      declined: 0,
    });
  });

  it('shows what waits, with the page’s title and whether it still fits', async () => {
    await note(proposal(), true);
    const v = await h()['bot:get'](P);
    expect(v.proposals).toMatchObject([
      {
        id: 'p1',
        pageTitle: 'Orders',
        fits: true,
        itemUrl: expect.stringContaining('/_workitems/edit/7'),
      },
    ]);
    expect(v.questions).toMatchObject([
      { id: 'q1', itemUrl: expect.stringContaining('/_workitems/edit/9') },
    ]);
    expect(v.keeperUnreadable).toBe(false);
    fs.writeFileSync(path.join(brain!, 'wiki', 'orders.md'), '# Orders\n');
    expect((await h()['bot:get'](P)).proposals[0].fits).toBe(false);
  });

  it('accepting changes the page in the colleague’s name and sends the brain on', async () => {
    await note(proposal());
    expect(await h()['bot:proposal'](P, 'p1', { accept: true })).toBe('ok');
    expect(pageNow()).toContain('copies only orderable lines');
    expect(git(brain!, 'log', '-1', '--format=%an|%s').trim()).toBe(
      'Dries Hoebeke|Brain: bot keeper, wiki/orders.md from #7',
    );
    expect(sent).toEqual(['b1']);
    expect((await h()['bot:get'](P)).proposals).toEqual([]);
    expect(await h()['bot:proposal'](P, 'p1', { accept: false })).toBe(
      'answered',
    );
    expect(sent).toEqual(['b1']);
  });

  it('accepts as edited, declines with a reason, and counts the team’s answers', async () => {
    await note(proposal());
    await note(proposal({ id: 'p2', section: 'Other', itemId: 8, prs: [] }));
    await h()['bot:add'](P, 'keeper');
    expect(
      await h()['bot:proposal'](P, 'p1', {
        accept: true,
        after: 'copies what can still be ordered',
      }),
    ).toBe('ok');
    expect(pageNow()).toContain('Reordering copies what can still be ordered.');
    // The page moved on under the second one.
    expect(await h()['bot:proposal'](P, 'p2', { accept: true })).toBe('stale');
    expect(
      await h()['bot:proposal'](P, 'p2', {
        accept: false,
        reason: 'Out of date.',
      }),
    ).toBe('ok');
    const file = await readKeeper(brain!);
    expect(file.proposals.map((p) => [p.state, p.answered?.reason])).toEqual([
      ['accepted', undefined],
      ['declined', 'Out of date.'],
    ]);
    expect((await h()['bot:get'](P)).bots[0].keeper).toMatchObject({
      accepted: 1,
      declined: 1,
    });
  });

  it('a question is answered or set aside, once', async () => {
    await note(null, true);
    expect(
      await h()['bot:question'](P, 'q1', { answer: ' They do, for 30 days. ' }),
    ).toBe('ok');
    expect((await readKeeper(brain!)).questions[0]).toMatchObject({
      state: 'answered',
      answered: { by: 'Dries Hoebeke', answer: 'They do, for 30 days.' },
    });
    expect(await h()['bot:question'](P, 'q1', { dismiss: true })).toBe(
      'answered',
    );
    expect((await h()['bot:get'](P)).questions).toEqual([]);
  });

  it('a keeper file from a newer Shellie is shown as nothing, and said so', async () => {
    fs.writeFileSync(
      path.join(brain!, 'brain', 'keeper.json'),
      '{"format":2,"proposals":[{}]}',
    );
    const v = await h()['bot:get'](P);
    expect(v.keeperUnreadable).toBe(true);
    expect(v.proposals).toEqual([]);
    await expect(
      h()['bot:proposal'](P, 'p1', { accept: true }),
    ).rejects.toThrow('cannot be read');
  });

  it('a keeper’s run row says what it came to, and its week is counted', async () => {
    await h()['bot:add'](P, 'keeper');
    for (const [id, result] of [
      ['k1', 'proposal'],
      ['k2', 'nothing'],
      ['k3', 'skipped'],
      ['k4', 'question'],
    ] as const)
      await store.start(
        P,
        run({
          id,
          botId: 'keeper',
          kind: 'keeper',
          outcome: 'posted',
          report: null,
          keeper: { result, ref: null },
        }),
      );
    const v = await h()['bot:get'](P);
    expect(v.runs.map((r) => r.keeper).sort()).toEqual([
      'nothing',
      'proposal',
      'question',
      'skipped',
    ]);
    expect(v.bots[0].keeper).toMatchObject({
      checked: 4,
      proposed: 1,
      covered: 2,
      asked: 1,
    });
  });
});
