import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultBots, type BotPage } from '../../shared/bots';
import type { BudgetRecord } from '../../shared/budget';
import type { Connection } from '../../shared/types';
import { attributionContext } from '../ledger/attribute';
import { LedgerService } from '../ledger/LedgerService';
import { LedgerStore } from '../ledger/LedgerStore';
import { testPlatform } from '../test-helpers/shell';
import { BotStore } from './BotStore';
import { botLimit } from './limit';
import { projectCalls } from './projectCalls';
import {
  postTried,
  runBot,
  tryBot,
  type BotJob,
  type BotPath,
  type Folder,
} from './run/driver';
import { createRunLogs } from './runLog';
import { botRunsFor, botsDirOf } from './startBots';

/** From the agent's call to what the ledger keeps: the real driver, bots' store and ledger; only the agent is made up. */

const AGENTS = {
  'Claude Code': {
    model: 'claude-code:haiku',
    tool: 'claude-code',
    names: { type: 'system', subtype: 'init', session_id: 'ses-1' },
  },
  OpenCode: {
    model: 'opencode/glm-5.3',
    tool: 'opencode',
    names: { type: 'step_start', sessionID: 'ses-1', part: {} },
  },
} as const;
type Agent = keyof typeof AGENTS;

let data: string;
let store: BotStore;
let ledger: LedgerService;
let kept: LedgerStore;
let unread: BudgetRecord[];
let stop: AbortController;
/** How the agent's call ends once its first request is in the ledger. */
let ends: 'well' | 'failed' | 'stopped';

const request = (agent: Agent, id: string): BudgetRecord => ({
  id,
  tool: AGENTS[agent].tool,
  sessionId: 'ses-1',
  model: 'claude-haiku-5-5',
  provider: 'anthropic',
  at: '2026-12-31T10:00:00.000Z',
  cwd: path.join(botsDirOf(data), 'c1', 'work'),
  fast: false,
  inputTokens: 1000,
  outputTokens: 10,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
});

const newLedger = () => {
  kept = new LedgerStore(path.join(data, 'ledger'));
  ledger = new LedgerService({
    store: kept,
    claude: {
      read: async (cursors) => ({
        records: unread.splice(0),
        cursors,
        found: true,
      }),
    },
    openCode: { read: (cursor) => ({ records: [], cursor, found: true }) },
    codex: {
      read: async (cursors) => ({
        records: [],
        cursors,
        found: true,
        uncounted: [],
      }),
    },
    usageRecords: () => [],
    context: () =>
      attributionContext(
        [],
        [],
        [
          {
            id: 'c1',
            organizationUrl: 'https://dev.azure.com/acme',
            project: 'Shop',
          } as Connection,
        ],
        undefined,
        [],
        '',
        botRunsFor(store, data),
      ),
    isBillable: () => true,
    // As main does: a stored record is only looked at again when something it depends on changed.
    billableVersion: () => 0,
    developer: () => null,
    version: '9.9.0',
    toUsage: () => undefined,
    changed: () => undefined,
    telemetry: () => undefined,
  });
};

beforeEach(async () => {
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-tries-')),
  );
  for (const f of ['work', 'out'])
    fs.mkdirSync(path.join(botsDirOf(data), 'c1', f), { recursive: true });
  store = new BotStore(data);
  await store.load();
  unread = [];
  stop = new AbortController();
  ends = 'well';
  newLedger();
  await ledger.pass();
});
afterEach(() => {
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
});

type Said = { says: string; notes: string[] };
const toy: BotPath<{ title: string }, Folder, Said> = {
  find: async () => ({ title: 'Export fails' }),
  gone: 'Gone',
  lock: {
    jitterMs: 0,
    claim: async () => ({
      record: {},
      release: async () => undefined,
      failed: async () => undefined,
    }),
  },
  about: (n) => ({ title: n.title }),
  prepare: async () => ({
    folder: {
      work: path.join(botsDirOf(data), 'c1', 'work'),
      out: path.join(botsDirOf(data), 'c1', 'out'),
    },
  }),
  prompt: () => 'Say it.',
  decide: async () => ({ says: 'Hello', notes: [] }),
  record: (m) => ({ comment: m.says }),
  post: async (_n, _m, wrote) => {
    wrote();
    return {};
  },
  tried: {
    made: (run) => ({ says: run.comment ?? '', notes: [] }),
    lost: async () => 'Someone else has it',
  },
};

const deps = (agent: Agent) => ({
  store,
  wait: async () => undefined,
  random: () => 0,
  now: Date.now,
  newId: () => 'run-1',
  ...projectCalls(
    {
      store,
      settings: () => ({ projects: { c1: defaultBots() } }),
      limit: botLimit({
        reader: { dreamTokens: () => ({ tokens: 0, requests: [] }) },
        limit: () => null,
        reported: (project, day) => store.reportedOn(project, day),
        computer: {
          projects: () => ['c1'],
          limit: () => ({ kind: 'tokens', perDay: 1_000_000 }),
        },
        now: Date.now,
      }),
      logs: createRunLogs(data),
      platform: testPlatform(),
      reader: { sessionModels: () => [AGENTS[agent].model] },
      run: async (_cmd, o) => {
        o.onLine?.(JSON.stringify(AGENTS[agent].names));
        await new Promise((done) => setTimeout(done, 20));
        unread.push(request(agent, 'while it runs'));
        await ledger.pass();
        // Read only once the run is over, as what an agent asked last mostly is.
        unread.push(request(agent, 'at the end'));
        if (ends === 'stopped') stop.abort();
        if (ends !== 'well') throw new Error('killed');
        return [
          AGENTS[agent].names,
          { type: 'text', sessionID: 'ses-1', part: { text: 'done' } },
          {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: 'ses-1',
            result: 'done',
            modelUsage: { 'claude-haiku-5-5': { inputTokens: 1000 } },
          },
        ]
          .map((l) => JSON.stringify(l))
          .join('\n');
      },
    },
    'c1',
  ),
});
const job = (agent: Agent, over: Partial<BotJob> = {}): BotJob => ({
  project: 'c1',
  place: 'Shop',
  bot: { id: 'toy', name: 'Toy', kind: 'custom', job: 'Say.' } as BotPage,
  itemId: 7,
  repo: null,
  model: AGENTS[agent].model,
  signal: stop.signal,
  ...over,
});
const billed = () =>
  Object.fromEntries(kept.all().map((r) => [r.id, r.billable]));

describe.each(Object.keys(AGENTS) as Agent[])('a try on %s', (agent) => {
  it.each([
    ['a person’s', {}, 'well', 'tried'],
    ['a person’s', {}, 'failed', 'failed'],
    ['a person’s', {}, 'stopped', 'stopped'],
    ['a draft’s', { draft: true }, 'failed', 'failed'],
    ['a practice', { shadow: true }, 'well', 'tried'],
    ['a practice', { shadow: true }, 'failed', 'failed'],
    ['a practice', { shadow: true }, 'stopped', 'stopped'],
  ] as const)(
    '%s run is not billed (%o, ends %s)',
    async (_whose, over, how, outcome) => {
      ends = how;
      const r = await tryBot(deps(agent), toy, job(agent, over));
      expect(r.outcome).toBe(outcome);
      await ledger.pass();
      expect(billed()).toEqual({ 'while it runs': false, 'at the end': false });
      // It is still known whose it was.
      for (const rec of kept.all())
        expect(rec.attribution).toMatchObject({ bot: 'toy', workItemId: 7 });
      // Nor after a restart.
      newLedger();
      await ledger.pass();
      expect(billed()).toEqual({ 'while it runs': false, 'at the end': false });
    },
  );

  it('is not billed while it runs', async () => {
    let meanwhile: object = {};
    const d = deps(agent);
    await tryBot(
      d,
      {
        ...toy,
        decide: async () => {
          meanwhile = billed();
          return { says: 'Hello', notes: [] };
        },
      },
      job(agent),
    );
    expect(meanwhile).toEqual({ 'while it runs': false });
  });

  it('that was posted is billed from then on, without a restart', async () => {
    await tryBot(deps(agent), toy, job(agent));
    await ledger.pass();
    expect(
      await postTried({ store }, toy, {
        project: 'c1',
        place: 'Shop',
        runId: 'run-1',
      }),
    ).toEqual({ ok: true });
    await ledger.pass();
    expect(billed()).toEqual({ 'while it runs': true, 'at the end': true });
  });

  it.each(['failed', 'stopped'] as const)(
    'a real run that %s is billed as before',
    async (how) => {
      ends = how;
      await runBot(deps(agent), toy, job(agent));
      await ledger.pass();
      expect(billed()['while it runs']).toBe(true);
    },
  );
});

it('an old failed try: corrected at the first pass when its session was kept, else left as it was', async () => {
  const old = (id: string, sessionId: string | null) => ({
    id,
    botId: 'toy',
    itemId: 7,
    itemTitle: 'Export fails',
    startedAt: '2026-12-10T10:00:00.000Z',
    endedAt: null,
    outcome: 'running' as const,
    reason: null,
    sessionId,
    model: 'claude-code:haiku',
    tokens: null,
    eur: null,
    report: null,
    comment: null,
    notes: [],
    read: [],
    posted: false,
    feedback: null,
  });
  // As an older Shellie stored them: billable.
  await store.start('c1', old('r1', 'known'));
  await store.start('c1', old('r2', null));
  unread.push(
    { ...request('Claude Code', 'known'), sessionId: 'known' },
    { ...request('Claude Code', 'unknown'), sessionId: 'unknown' },
  );
  await ledger.pass();
  expect(billed()).toEqual({ known: true, unknown: true });
  for (const id of ['r1', 'r2'])
    await store.finish('c1', id, { outcome: 'failed', try: true });
  newLedger();
  await ledger.pass();
  expect(billed()).toEqual({ known: false, unknown: true });
});
