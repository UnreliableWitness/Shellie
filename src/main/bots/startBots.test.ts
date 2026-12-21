import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  botGrant,
  defaultBots,
  renderBotPage,
  type BotsAll,
  type BotsSettings,
} from '../../shared/bots';
import { GitClient } from '../services/GitClient';
import { commitFile, makeRepo } from '../test-helpers/gitRepo';
import { BotStore } from './BotStore';
import { BOT_USED_UP } from './ceiling';
import { buildKey } from '../../shared/botFix';
import { botRunsFor, botsDirOf, remoteRepoName, startBots } from './startBots';

let dir: string;
let store: BotStore;
let asked: string[];
let bots: BotsAll;
let tick: () => Promise<void>;

const start = (over: Partial<Parameters<typeof startBots>[0]> = {}) =>
  startBots({
    userData: dir,
    installId: 'i1',
    store,
    settings: { get: () => ({ bots }), updateBotsOf: async () => undefined },
    git: {
      run: async () => {
        asked.push('git');
        return '';
      },
    } as never,
    platform: {} as never,
    run: (async () => {
      asked.push('run');
      return '';
    }) as never,
    reader: {
      dreamTokens: () => ({ tokens: 0, byModel: {} }),
      sessionModels: () => [],
    },
    trackers: {
      tracker: () => {
        asked.push('tracker');
        throw new Error('not connected');
      },
    },
    connections: () => [
      {
        id: 'c1',
        organizationUrl: 'https://dev.azure.com/acme',
        project: 'Shop',
      } as never,
    ],
    repos: () => [],
    brainOf: () => {
      asked.push('brain');
      return null;
    },
    configBase: async () => 'main',
    models: { known: () => null, get: async () => null },
    onBattery: () => false,
    agentWorking: () => false,
    dreamRunning: () => false,
    changed: () => undefined,
    every: (_ms, fn) => {
      tick = fn;
      return () => undefined;
    },
    ...over,
  });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-startbots-'));
  store = new BotStore(dir);
  asked = [];
  bots = { projects: {} };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('starting bots', () => {
  it('with bots off it starts no run and asks nothing of anyone', async () => {
    bots = { projects: { c1: defaultBots() } };
    const s = await start();
    await tick();
    expect(asked).toEqual([]);
    expect(s.status('c1').wait).toBe('off');
    expect(s.running()).toBeNull();
    expect(fs.existsSync(botsDirOf(dir))).toBe(false);
  });
  it('switched on without a brain it waits, and still makes no Azure DevOps call', async () => {
    bots = {
      projects: {
        c1: {
          ...defaultBots(),
          enabled: true,
          model: 'opencode/x',
          testedModel: 'opencode/x',
          accepted: { triage: botGrant('triage') },
        },
      },
    };
    const s = await start();
    await tick();
    expect(s.status('c1').wait).toBe('no-brain');
    expect(asked).toEqual(['brain']);
  });
  it('takes a GitHub project switched on like any: without a brain it waits for one', async () => {
    bots = {
      projects: {
        g1: {
          ...defaultBots(),
          enabled: true,
          model: 'opencode/x',
          testedModel: 'opencode/x',
          accepted: { triage: botGrant('triage') },
        },
      },
    };
    const s = await start({
      connections: () => [
        {
          id: 'g1',
          organizationUrl: 'https://github.com/acme',
          project: 'Roadmap',
          provider: 'github',
        } as never,
      ],
    });
    await tick();
    expect(s.status('g1').wait).toBe('no-brain');
    expect(asked).toEqual(['brain']);
  });
  it('tells the ledger which run a session was, and the running one before its session is known', async () => {
    await store.load();
    const runs = botRunsFor(store, dir);
    expect(runs.dir).toBe(botsDirOf(dir));
    expect(runs.runOf('c1', 'ses_1')).toBeNull();
    const run = {
      id: 'r1',
      botId: 'triage',
      itemId: 7,
      itemTitle: 'Export fails',
      startedAt: '2026-12-05T10:00:00.000Z',
      endedAt: null,
      outcome: 'running' as const,
      reason: null,
      sessionId: null,
      model: 'opencode/x',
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
    const told = { bot: 'triage', itemId: 7, itemTitle: 'Export fails' };
    expect(runs.runOf('c1', 'ses_1')).toEqual(told);
    // What was asked in the project's ask folder meanwhile is never the running run's.
    expect(runs.runOf('c1', 'ses_ask', true)).toBeNull();
    expect(runs.runOf('c2', 'ses_1')).toBeNull();
    expect(runs.triedOf!('ses_1')).toBeNull();
    await store.finish('c1', 'r1', { outcome: 'tried', sessionId: 'ses_1' });
    expect(runs.triedOf!('ses_1')).toBe(true);
    await store.finish('c1', 'r1', { outcome: 'posted', sessionId: 'ses_1' });
    expect(runs.triedOf!('ses_1')).toBe(false);
    expect(runs.runOf('c1', 'ses_1')).toEqual(told);
    expect(runs.runOf('c1', 'ses_other')).toBeNull();
    // A run on a failed build is about no work item: its key is not put in the ledger as one.
    await store.start('c1', {
      ...run,
      id: 'r2',
      itemId: buildKey(31),
      itemTitle: 'CI 20261206.3',
    });
    await store.finish('c1', 'r2', { outcome: 'posted', sessionId: 'ses_2' });
    expect(runs.runOf('c1', 'ses_2')?.itemId).toBeNull();
  });
});

describe('one bot’s own agent and limit', () => {
  const MODEL = 'claude-code:haiku';
  const c1 = (over: Partial<BotsSettings> = {}): BotsAll => ({
    projects: {
      c1: {
        ...defaultBots(),
        enabled: true,
        model: MODEL,
        testedModel: MODEL,
        ...over,
      },
    },
  });
  it('says why one bot is held, with its own model’s failures, price and limit', async () => {
    const s = await start();
    const hold = (id: string) => s.holdOfBot('c1', { id }).hold;
    bots = c1({ model: null, testedModel: null, agents: { a: MODEL } });
    expect(hold('a')).toBeNull();
    expect(hold('b')).toBe('no-model');
    // OpenCode's list was not read yet: nobody knows whether the model is gone.
    bots = c1({ agents: { b: 'opencode/no-such-model' } });
    expect(hold('b')).toBe('models-unread');
    const without = await start({
      models: { known: () => ['opencode/other'], get: async () => null },
    });
    expect(without.holdOfBot('c1', { id: 'b' }).hold).toBe('model-gone');
    const listed = await start({
      models: {
        known: () => ['opencode/no-such-model'],
        get: async () => null,
      },
    });
    expect(listed.holdOfBot('c1', { id: 'b' })).toEqual({
      hold: null,
      reason: null,
    });
    bots = c1({
      agents: { b: 'opencode/no-such-model' },
      limit: { kind: 'eur', perDay: 2 },
    });
    // Claude's models are priced under their own names.
    expect(listed.holdOfBot('c1', { id: 'a' }).hold).toBeNull();
    expect(listed.holdOfBot('c1', { id: 'b' }).hold).toBe('no-price');
    await store.modelOff('c1', MODEL, 'why');
    expect(s.holdOfBot('c1', { id: 'a' })).toEqual({
      hold: 'agent-off',
      reason: 'why',
    });
  });
  it('the screens hear it when OpenCode’s list was read, and not when it could not be', async () => {
    bots = c1({ agents: { b: 'opencode/x' } });
    let list: string[] | null = null;
    let answer: string[] | null = null;
    let changed = 0;
    const s = await start({
      models: { known: () => list, get: async () => (list = answer) },
      changed: () => (changed += 1),
    });
    const hold = () => s.holdOfBot('c1', { id: 'b' }).hold;
    expect(hold()).toBe('models-unread');
    await new Promise((r) => setTimeout(r, 0));
    expect(changed).toBe(0);
    answer = ['opencode/x'];
    expect(hold()).toBe('models-unread');
    await new Promise((r) => setTimeout(r, 0));
    expect(changed).toBe(1);
    expect(hold()).toBeNull();
  });
  it('what is kept for a bot that left the brain goes with the scheduler’s own look', async () => {
    const kept = c1({ limits: { gone: 5 }, agents: { gone: MODEL } });
    const c = kept.projects.c1;
    bots = {
      projects: {
        c1: {
          ...c,
          enabled: true,
          accepted: { ...c.accepted, gone: 'x' },
          off: ['gone'],
        },
      },
    };
    await start({
      git: new GitClient(),
      brainOf: () => ({ dir: makeRepo('brain') }),
      settings: {
        get: () => ({ bots }),
        updateBotsOf: async (id, fn) => {
          bots = { projects: { [id]: fn(bots.projects[id]) } };
        },
      },
    });
    await tick();
    expect(bots.projects.c1).toMatchObject({
      limits: {},
      agents: {},
      accepted: {},
      off: [],
    });
  });
  it('a run is held to what is left of its bot’s own limit when the agent starts', async () => {
    const brain = makeRepo('brain');
    fs.mkdirSync(path.join(brain, 'bots'));
    commitFile(
      brain,
      'bots/triage.md',
      renderBotPage({
        id: 'triage',
        name: 'Triage',
        kind: 'triage',
        since: '2026-12-01T00:00:00.000Z',
        job: 'Rate it.',
      }),
    );
    bots = c1({ limits: { triage: 1000 } });
    const run = {
      id: 'r1',
      botId: 'triage',
      itemId: 1,
      itemTitle: 'x',
      startedAt: new Date().toISOString(),
      endedAt: null,
      outcome: 'running' as const,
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
    const s = await start({
      git: new GitClient(),
      brainOf: () => ({ dir: brain }),
      trackers: {
        tracker: () =>
          ({
            items: {
              forBot: async () => ({
                id: 9,
                repo: null,
                title: 'Export fails',
                tags: [],
                rev: 1,
              }),
              details: async () => ({
                title: 'Export fails',
                place: 'Shop',
                headline: [],
                texts: [],
                other: [],
                url: null,
                links: [],
                comments: [],
              }),
              // The rest of the limit goes between the start of the try and that of its agent.
              recent: async () => {
                await store.start('c1', run);
                await store.finish('c1', 'r1', {
                  endedAt: new Date().toISOString(),
                  outcome: 'failed',
                  tokens: 1000,
                });
                return [];
              },
            },
          }) as never,
      },
    });
    const r = await s.tryItem('c1', 'triage', 9);
    expect(r).toMatchObject({ outcome: 'failed', reason: BOT_USED_UP });
    expect(asked).not.toContain('run');
  });
});

describe('remoteRepoName', () => {
  it('names the repository of an Azure Repos remote and of a GitHub one', () => {
    expect(
      remoteRepoName('https://dev.azure.com/org/Shellie/_git/fenix%20export'),
    ).toBe('fenix export');
    expect(remoteRepoName('git@github.com:acme/web.git')).toBe('web');
    expect(remoteRepoName('https://github.com/acme/api')).toBe('api');
    expect(remoteRepoName('https://gitlab.com/acme/web.git')).toBeNull();
  });
});
