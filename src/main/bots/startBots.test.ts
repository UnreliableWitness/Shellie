import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botGrant, defaultBots, type BotsAll } from '../../shared/bots';
import { BotStore } from './BotStore';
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
