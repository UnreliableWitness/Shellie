import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  botGrant,
  defaultBots,
  renderBotPage,
  type BotsAll,
  type BotsSettings,
} from '../../shared/bots';
import { GitClient } from '../services/GitClient';
import { AdoClient } from '../services/AdoClient';
import { adoItems, type AdoItems } from '../test-helpers/adoItems';
import {
  startAdoServer,
  type AdoServer,
  type Recorded,
} from '../test-helpers/adoServer';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  makeRepo,
} from '../test-helpers/gitRepo';
import { AzureDevOpsTracker } from '../trackers/AzureDevOpsTracker';
import { BotStore } from './BotStore';
import { BOT_USED_UP } from './ceiling';
import { auditKey } from '../../shared/botAudit';
import { buildKey } from '../../shared/botFix';
import type { CostRecord } from '../../shared/ledger';
import { serverRecord } from '../ledger/serverRecord';
import {
  BUILDS_ON,
  botRunsFor,
  botsDirOf,
  remoteRepoName,
  startBots,
} from './startBots';
import { noCodex } from '../test-helpers/codex';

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
    codex: noCodex,
    run: (async () => {
      asked.push('run');
      return '';
    }) as never,
    reader: {
      dreamTokens: () => ({ tokens: 0, requests: [] }),
      sessionModels: () => [],
      sessionFolder: () => null,
      sessionTitled: () => null,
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
    tasks: () => [],
    verify: async () => {
      asked.push('verify');
      throw new Error('not connected');
    },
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
  it('clears the OpenCode folders of a Shellie that is gone, whatever the bots use, and no other', async () => {
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    const [left, used] = [gone, process.ppid].map((pid) =>
      fs.mkdtempSync(path.join(os.tmpdir(), `shellie-call-${pid}-`)),
    );
    try {
      fs.writeFileSync(path.join(left, 'opencode.json'), '{}');
      await start();
      await vi.waitFor(() => expect(fs.existsSync(left)).toBe(false));
      expect(fs.existsSync(used)).toBe(true);
    } finally {
      for (const d of [left, used])
        fs.rmSync(d, { recursive: true, force: true });
    }
  });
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
  it('has the ledger look again when a try got its session or was posted, not when one starts', async () => {
    await store.load();
    const key = botRunsFor(store, dir).triesKey!;
    const none = key();
    await store.start('c1', {
      id: 'r1',
      botId: 'triage',
      itemId: 7,
      itemTitle: 'Export fails',
      startedAt: '2026-12-31T10:00:00.000Z',
      endedAt: null,
      outcome: 'running',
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
      try: true,
      unbilledUntilPosted: true,
      feedback: null,
    });
    expect(key()).toBe(none);
    await store.finish('c1', 'r1', { sessionId: 'ses_1' });
    const one = key();
    expect(one).not.toBe(none);
    await store.finish('c1', 'r1', { sessions: ['ses_1', 'ses_2'] });
    expect(key()).not.toBe(one);
    // A first call that named no session leaves only the second one's.
    await store.finish('c1', 'r1', { sessionId: null, sessions: ['ses_2'] });
    expect(key()).not.toBe(none);
    await store.finish('c1', 'r1', { sessions: [] });
    expect(key()).toBe(none);
    await store.finish('c1', 'r1', { sessionId: 'ses_1', outcome: 'posted' });
    expect(key()).toBe(none);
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
    for (const outcome of ['failed', 'stopped', 'running'] as const) {
      await store.finish('c1', 'r1', { outcome });
      expect(runs.triedOf!('ses_1')).toBe(false);
      for (const by of ['try', 'shadow'] as const) {
        // From before it was not billed: the ledger keeps what it has.
        await store.finish('c1', 'r1', { [by]: true });
        expect(runs.triedOf!('ses_1')).toBeNull();
        await store.finish('c1', 'r1', { unbilledUntilPosted: true });
        expect(runs.triedOf!('ses_1')).toBe(true);
        await store.finish('c1', 'r1', {
          [by]: undefined,
          unbilledUntilPosted: undefined,
        });
      }
    }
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
    // Nor is an audit, and what it looked at stays on this computer: the cost server is told of the project only.
    await store.start('c1', {
      ...run,
      id: 'r3',
      botId: 'auditor',
      itemId: auditKey(4),
      itemTitle: 'Sign-in lets anyone in',
    });
    await store.finish('c1', 'r3', {
      outcome: 'posted',
      sessionId: 'ses_3',
      sessions: ['ses_3', 'ses_4'],
    });
    for (const session of ['ses_3', 'ses_4']) {
      const of = runs.runOf('c1', session)!;
      expect(of).toEqual({
        bot: 'auditor',
        itemId: null,
        itemTitle: 'Security audit',
      });
      const sent = serverRecord({
        id: 'cc:1',
        attribution: {
          level: 'bot',
          organization: 'https://dev.azure.com/acme',
          project: 'Shop',
          bot: of.bot,
          workItemId: of.itemId,
          workItemTitle: of.itemTitle,
        },
      } as CostRecord);
      expect(sent?.attribution.level).toBe('repo');
      expect(JSON.stringify(sent)).not.toMatch(/Sign-in|audit/i);
    }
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

describe('the Implementer, on the app’s services', () => {
  const MODEL = 'claude-code:haiku';
  const HOUR = 60 * 60_000;
  const READY = ['triaged', 'size-s', 'risk-low'];
  let server: AdoServer;
  let ado: AdoItems;
  let brain: string;
  let web: string;
  let report: unknown;
  /** The folders the agent worked in. */
  let agentIn: string[];
  let visibility: string;

  const isWrite = (r: Recorded) =>
    r.method === 'PATCH' ||
    (r.method === 'POST' && r.path.includes('/comments'));
  const writes = () => server.requests.filter(isWrite).length;
  const page = (shadow: boolean) => {
    fs.mkdirSync(path.join(brain, 'bots'), { recursive: true });
    commitFile(
      brain,
      'bots/implementer.md',
      renderBotPage({
        id: 'implementer',
        name: 'Implementer',
        kind: 'implementer',
        since: new Date(Date.now() - 24 * HOUR).toISOString(),
        job: 'Work as we do here.',
        ...(shadow ? { shadow } : {}),
      }),
    );
  };
  const begin = () =>
    start({
      git: new GitClient(),
      brainOf: () => ({ dir: brain }),
      trackers: {
        tracker: () =>
          new AzureDevOpsTracker(
            new AdoClient(server.url, async () => 'pat'),
            server.url,
          ),
      },
      repos: () => [
        { id: 'web', name: 'web', path: web, connectionId: 'c1' } as never,
      ],
      // Its real origin is a folder beside it: nothing here goes to the network.
      remotes: {
        remoteUrl: async () => 'https://dev.azure.com/acme/Shop/_git/web',
      },
      platform: {
        claudeCommand: () => ({ file: 'claude', args: [] }),
      } as never,
      run: (async () => {
        const root = path.join(botsDirOf(dir), 'c1', 'implement');
        agentIn.push(root);
        fs.writeFileSync(
          path.join(root, 'out', 'report.json'),
          JSON.stringify(report),
        );
        return JSON.stringify({
          type: 'result',
          subtype: 'success',
          session_id: 's-1',
          modelUsage: { 'claude-haiku-5-5': { outputTokens: 1200 } },
        });
      }) as never,
    });
  beforeEach(async () => {
    // A real run waits up to twenty seconds first, so that computers claim apart.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    server = await startAdoServer();
    ado = adoItems(server, { org: '', project: 'Shop', now: Date.now });
    server.route('GET', '/Shop/_apis/wit/workitemtypes', {
      body: { value: [{ name: 'To Do', category: 'Proposed' }] },
    });
    visibility = 'private';
    server.route('GET', '/_apis/projects/', () => ({ body: { visibility } }));
    ado.add(7, {
      'System.WorkItemType': 'Bug',
      'System.Tags': READY.join('; '),
    });
    brain = makeRepo('brain');
    web = makeRepo('web');
    addOrigin(web);
    page(true);
    agentIn = [];
    report = {
      verdict: 'unclear',
      questions: [{ question: 'Which list?', why: 'Two.', otherwise: 'One.' }],
    };
    bots = {
      projects: {
        c1: {
          ...defaultBots(),
          enabled: true,
          when: 'open',
          model: MODEL,
          testedModel: MODEL,
          accepted: { implementer: botGrant('implementer') },
        },
      },
    };
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await server.close();
    cleanupTempRepos();
  });

  it('practises, posts when a person says so, and then runs on the answer for real', async () => {
    const s = await begin();
    await tick();
    const [tried] = store.runs('c1');
    expect(tried).toMatchObject({
      kind: 'implementer',
      outcome: 'tried',
      shadow: true,
      tokens: 1200,
      implement: { result: 'asked', asked: false },
    });
    expect(agentIn).toHaveLength(1);
    expect(writes()).toBe(0);
    expect(ado.tags(7)).toEqual(READY);

    expect(await s.postTry('c1', tried.id)).toEqual({ ok: true });
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual([...READY, 'implementer-asked']);
    // Nobody answered yet.
    await s.lookNow('c1');
    expect(agentIn).toHaveLength(1);

    const item = ado.items.get(7)!;
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    item.comments[0].at = ago(HOUR);
    item.comments.push({ text: 'The second', by: 'Robin', at: ago(HOUR / 2) });
    item.rev += 1;
    report = {
      verdict: 'clear',
      criteria: [{ text: 'The total is right', from: { item: true } }],
      repositories: ['web'],
      approach: 'Change the sum.',
      questions: [],
    };
    await s.lookNow('c1');
    expect(agentIn).toHaveLength(2);
    expect(ado.tags(7)).toEqual([...READY, 'implementer-clear']);
    expect(store.runs('c1')[0]).toMatchObject({
      outcome: 'posted',
      implement: { result: 'clear' },
    });
    expect(store.runs('c1')[0].shadow).toBeUndefined();
  });

  it('live, it asks on the item at once', async () => {
    page(false);
    await begin();
    await tick();
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual([...READY, 'implementer-asked']);
  });

  it('Give it an item writes nothing until it is posted, and works on any item', async () => {
    page(false);
    bots.projects.c1.enabled = false;
    ado.retag(7, 'size-l');
    const s = await begin();
    const r = await s.tryItem('c1', 'implementer', 7);
    expect(r.outcome).toBe('tried');
    expect(writes()).toBe(0);
    expect(store.run('c1', r.runId!)).toMatchObject({
      try: true,
      implement: { picked: true },
    });
    expect(await s.postTry('c1', r.runId!)).toEqual({ ok: true });
    expect(ado.tags(7)).toEqual(['size-l', 'implementer-asked']);
  });

  it('says with the bot why it does not look', async () => {
    visibility = 'public';
    const s = await begin();
    await tick();
    expect(s.status('c1').lookFailed).toEqual([
      {
        id: 'implementer',
        reason:
          'web is public, so anyone could give this bot work. It does not run here.',
      },
    ]);
    expect(store.setup('c1').failures).toBe(0);
    expect(agentIn).toEqual([]);
  });

  it('a repository the tracker does not find is a note, however often: never a failed look', async () => {
    server.route('GET', '/_apis/projects/', { status: 404, body: {} });
    const s = await begin();
    await tick();
    for (let i = 0; i < 5; i += 1) await s.lookNow('c1');
    expect(s.status('c1').lookFailed).toEqual([
      {
        id: 'implementer',
        reason:
          'Shellie cannot tell whether web is public, so this bot does not run here.',
      },
    ]);
    expect(store.setup('c1').failures).toBe(0);
    expect(bots.projects.c1.enabled).toBe(true);
    expect(agentIn).toEqual([]);
  });

  it('given back with its question still open, it looks again and asks nothing twice', async () => {
    page(false);
    const s = await begin();
    await tick();
    expect(ado.comments(7)).toHaveLength(1);
    // What `bot:retry` does.
    ado.retag(7, READY.join('; '));
    s.forget('c1', 'implementer', { itemId: 7, repo: null });
    // The agent words it otherwise this time.
    report = {
      verdict: 'unclear',
      questions: [{ question: 'And now?', why: 'Two.', otherwise: 'One.' }],
    };
    await s.lookNow('c1');
    expect(agentIn).toHaveLength(2);
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual([...READY, 'implementer-asked']);
  });

  it('after a crash its own claim comes off', async () => {
    page(false);
    ado.retag(
      7,
      [...READY, 'implementer-checking', 'implementer-checking-00c1a1'].join(
        '; ',
      ),
    );
    await store.load();
    await store.start('c1', {
      id: 'lost',
      botId: 'implementer',
      kind: 'implementer',
      itemId: 7,
      itemTitle: 'x',
      startedAt: new Date().toISOString(),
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
      claimRev: ado.items.get(7)!.rev,
      feedback: null,
    });
    // Nothing is looked for: only the claim is at stake.
    visibility = 'public';
    await begin();
    await tick();
    expect(ado.tags(7)).toEqual(READY);
    expect(store.run('c1', 'lost')?.outcome).toBe('stopped');
  });
});

describe('the Security auditor, on the app’s services', () => {
  const MODEL = 'claude-code:haiku';
  let brain: string;
  let web: string;
  let events: string[];
  /** What the agent does, given the folder it works for. */
  let agent: (root: string) => void;
  const plan = {
    parts: [
      {
        name: 'Zebrafish sign-in',
        repo: 'web',
        folders: ['src'],
        weight: 'high',
        why: 'Lets people in.',
      },
    ],
  };
  const audited = () => path.join(botsDirOf(dir), 'c1', 'audit.json');
  const begin = (over: Parameters<typeof start>[0] = {}) =>
    start({
      git: new GitClient(),
      brainOf: () => ({ dir: brain }),
      trackers: { tracker: () => ({ items: {}, marks: {} }) as never },
      repos: () => [
        { id: 'web', name: 'web', path: web, connectionId: 'c1' } as never,
        // Another project's: no part of this audit.
        { id: 'x', name: 'x', path: '/nowhere', connectionId: 'c2' } as never,
      ],
      event: (name: string) => void events.push(name),
      platform: {
        claudeCommand: () => ({ file: 'claude', args: [] }),
      } as never,
      run: (async () => {
        agent(path.join(botsDirOf(dir), 'c1'));
        return JSON.stringify({
          type: 'result',
          subtype: 'success',
          session_id: 's-1',
          modelUsage: { 'claude-haiku-5-5': { outputTokens: 1200 } },
        });
      }) as never,
      ...over,
    });
  beforeEach(() => {
    brain = makeRepo('brain');
    web = makeRepo('web');
    fs.mkdirSync(path.join(web, 'src'));
    commitFile(web, 'src/login.ts', 'export const login = 1;\n');
    addOrigin(web);
    fs.mkdirSync(path.join(brain, 'bots'));
    commitFile(
      brain,
      'bots/security-auditor.md',
      renderBotPage({
        id: 'security-auditor',
        name: 'Security auditor',
        kind: 'auditor',
        since: '2026-12-01T00:00:00.000Z',
        job: 'Look well.',
        runner: { installId: 'i1', name: 'Robin' },
      }),
    );
    events = [];
    agent = (root) =>
      fs.writeFileSync(
        path.join(root, 'out', 'report.json'),
        JSON.stringify(plan),
      );
    bots = {
      projects: {
        c1: {
          ...defaultBots(),
          enabled: true,
          when: 'open',
          model: MODEL,
          testedModel: MODEL,
          accepted: { 'security-auditor': botGrant('auditor') },
        },
      },
    };
  });
  afterEach(cleanupTempRepos);

  it('makes its plan by itself, with a limit and a count of its own', async () => {
    const s = await begin();
    await tick();
    expect(store.runs('c1')[0]).toMatchObject({
      kind: 'auditor',
      outcome: 'posted',
      tokens: 1200,
      audit: { part: null },
    });
    expect((await s.audits.read('c1')).parts).toMatchObject([
      { name: 'Zebrafish sign-in', repo: 'web', folders: ['src'] },
    ]);
    const { reported } = JSON.parse(
      fs.readFileSync(path.join(dir, 'bots.json'), 'utf8'),
    ).projects.c1;
    expect(reported).toBeNull();
    // No event tells the server that it ran, nor what it looked at.
    expect(events).toEqual([]);
  });

  it('runs on this computer only when its page names it', async () => {
    const s = await begin({ installId: 'i2' });
    await tick();
    expect(await s.auditNow('c1')).toEqual({
      ok: false,
      reason: 'It runs on Robin’s computer.',
    });
    expect(store.runs('c1')).toEqual([]);
    expect(fs.existsSync(audited())).toBe(false);
  });

  it('without the project’s connection it does not run, says so, and holds up nobody', async () => {
    const s = await begin({
      trackers: {
        tracker: () => {
          throw new Error('not connected');
        },
      },
    });
    await tick();
    expect(s.status('c1').lookFailed).toEqual([
      {
        id: 'security-auditor',
        reason: 'The project’s connection is not there',
      },
    ]);
    expect(store.setup('c1').failures).toBe(0);
    expect(store.runs('c1')).toEqual([]);
  });

  it('nothing it did is posted on an item', async () => {
    const s = await begin({ installId: 'i2' });
    await store.start('c1', {
      id: 'r1',
      botId: 'security-auditor',
      kind: 'auditor',
      itemId: 7,
      itemTitle: 'x',
      startedAt: '2026-12-28T09:00:00.000Z',
      endedAt: '2026-12-28T09:01:00.000Z',
      outcome: 'tried',
      reason: null,
      sessionId: null,
      model: MODEL,
      tokens: null,
      eur: null,
      report: {
        size: 'm',
        risk: 'low',
        summary: 'x',
        brain: [],
        code: [],
        closeTo: [],
        missing: [],
        dropped: 0,
      },
      comment: 'x',
      notes: [],
      read: [],
      posted: false,
      feedback: null,
    });
    expect(await s.postTry('c1', 'r1')).toEqual({
      ok: false,
      reason: 'This bot goes through the code and works on no item.',
    });
  });

  it('a file that breaks while it runs is a note, not a failure of the project', async () => {
    agent = (root) => {
      fs.writeFileSync(
        path.join(root, 'out', 'report.json'),
        JSON.stringify(plan),
      );
      fs.writeFileSync(audited(), 'broken');
    };
    const s = await begin();
    await tick();
    expect(store.runs('c1')[0].outcome).toBe('failed');
    expect(s.status('c1').lookFailed).toEqual([
      {
        id: 'security-auditor',
        reason: `Its file with findings cannot be read, so it stopped. The file is audit.json in ${path.dirname(audited())}.`,
      },
    ]);
    expect(store.setup('c1').failures).toBe(0);
    expect(fs.readFileSync(audited(), 'utf8')).toBe('broken');
  });
});

it('is switched on in the app', () => {
  expect(BUILDS_ON).toBe(true);
});

it('builds nothing without what building needs: no lane, and no file of it', async () => {
  const s = await start();
  expect(s.lane).toBeNull();
  expect(s.atWork()).toBe(false);
  s.wake();
  await s.quit();
  expect(fs.readdirSync(dir)).toEqual([]);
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
