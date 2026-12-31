import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultBots, type BotPage } from '../../shared/bots';
import type { BudgetRecord } from '../../shared/budget';
import type { CostRecord } from '../../shared/ledger';
import type { Connection } from '../../shared/types';
import { attributionContext } from '../ledger/attribute';
import { LedgerService } from '../ledger/LedgerService';
import { LedgerStore } from '../ledger/LedgerStore';
import {
  codexAnswer,
  codexBegin,
  codexRequest,
  CODEX_SESSION as SESSION,
} from '../test-helpers/codex';
import { testPlatform } from '../test-helpers/shell';
import { loadsGuard } from '../test-helpers/writeGuard';
import { BotStore, type BotRun } from './BotStore';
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
    names: { type: 'system', subtype: 'init', session_id: SESSION },
  },
  OpenCode: {
    model: 'opencode/glm-5.3',
    tool: 'opencode',
    names: { type: 'step_start', sessionID: SESSION, part: {} },
  },
  Codex: {
    model: 'codex:gpt-5.6-luna',
    tool: 'codex',
    names: codexBegin,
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
/** What the agent waits for once it named its session, and once its first request is in the ledger. */
let named: () => Promise<void>;
let firstRead: () => Promise<void>;

/** The session a try's agent named is on disk. Of a real run only Codex's is kept while it runs. */
const sessionKept = async () => {
  if (store.run('c1', 'run-1')?.unbilledUntilPosted)
    await vi.waitFor(
      () => expect(store.run('c1', 'run-1')?.sessionId).toBe(SESSION),
      { timeout: 4000, interval: 5 },
    );
};

const request = (agent: Agent, id: string): BudgetRecord => ({
  id,
  tool: AGENTS[agent].tool,
  sessionId: SESSION,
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
  named = sessionKept;
  firstRead = async () => undefined;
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
      codex: {
        home: path.join(data, 'codex'),
        find: async () => ({
          found: true,
          version: '0.180.0',
          path: '/bin/codex',
        }),
      },
      reader: { sessionModels: () => [AGENTS[agent].model] },
      run: loadsGuard(async (_cmd, o) => {
        o.onLine?.(JSON.stringify(AGENTS[agent].names));
        await named();
        unread.push(request(agent, 'while it runs'));
        await ledger.pass();
        await firstRead();
        // Read only once the run is over, as what an agent asked last mostly is.
        unread.push(request(agent, 'at the end'));
        if (ends === 'stopped') stop.abort();
        if (agent === 'Codex')
          codexRequest(path.join(data, 'codex'), 'r1', 'gpt-5.6-luna');
        if (ends !== 'well') throw new Error('killed');
        if (agent === 'Codex')
          for (const l of codexAnswer('done')) o.onLine?.(JSON.stringify(l));
        return [
          AGENTS[agent].names,
          { type: 'text', sessionID: SESSION, part: { text: 'done' } },
          {
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: SESSION,
            result: 'done',
            modelUsage: { 'claude-haiku-5-5': { inputTokens: 1000 } },
          },
        ]
          .map((l) => JSON.stringify(l))
          .join('\n');
      }),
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

  it('is billed for one look when that comes before its session is on disk, and put right by the next', async () => {
    let write = (): void => undefined;
    const slow = new Promise<void>((done) => (write = done));
    const finish = store.finish.bind(store);
    vi.spyOn(store, 'finish').mockImplementation(async (...o) => {
      await slow;
      return finish(...o);
    });
    named = async () => undefined;
    let first: CostRecord[] = [];
    let next: CostRecord[] = [];
    let sentAgain: string[] = [];
    firstRead = async () => {
      first = kept.all();
      // The cost server can have it by then.
      await kept.markSent(first);
      write();
      await sessionKept();
      await ledger.pass();
      next = kept.all();
      sentAgain = kept.dirty(10).map((r) => r.id);
    };
    await tryBot(deps(agent), toy, job(agent));
    expect(first.map((r) => [r.id, r.billable])).toEqual([
      ['while it runs', true],
    ]);
    expect(next).toEqual([{ ...first[0], billable: false }]);
    expect(sentAgain).toEqual(['while it runs']);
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
    'a real run that %s is billed: whole on Codex, which tells its session at once',
    async (how) => {
      ends = how;
      await runBot(deps(agent), toy, job(agent));
      await ledger.pass();
      expect(billed()).toEqual({
        'while it runs': true,
        'at the end': agent === 'Codex',
      });
    },
  );
});

describe('a run from before a failed try was not billed', () => {
  /** A run as an older Shellie kept it: nothing on it says that it is not billed. */
  const old = (id: string, over: Partial<BotRun> = {}): BotRun => ({
    id,
    botId: 'toy',
    itemId: 7,
    itemTitle: 'Export fails',
    startedAt: '2026-12-10T10:00:00.000Z',
    endedAt: '2026-12-10T10:05:00.000Z',
    outcome: 'failed',
    reason: null,
    sessionId: id,
    model: 'claude-code:haiku',
    tokens: null,
    eur: null,
    report: null,
    comment: null,
    notes: [],
    read: [],
    posted: false,
    feedback: null,
    ...over,
  });
  /** The ledger and the cost server have a request of each run; then the app starts again with the runs as given. */
  const updated = async (runs: BotRun[], stored: BotRun['outcome']) => {
    for (const r of runs) {
      await store.start('c1', old(r.id, { outcome: stored }));
      unread.push({ ...request('Claude Code', r.id), sessionId: r.id });
    }
    await ledger.pass();
    await kept.markSent(kept.all());
    await kept.flushSent();
    for (const r of runs) await store.finish('c1', r.id, r);
    const before = kept.all();
    newLedger();
    await ledger.pass();
    // And at a later look, when a new try has the ledger go over all it has.
    await store.start(
      'c1',
      old('new', { outcome: 'tried', try: true, itemId: 8 }),
    );
    await ledger.pass();
    return { before, sentAgain: kept.dirty(10).map((r) => r.id) };
  };

  it.each([
    ['a failed try', { try: true }],
    ['a stopped try', { try: true, outcome: 'stopped' }],
    ['a failed practice run', { shadow: true }],
    ['a stopped practice run', { shadow: true, outcome: 'stopped' }],
    // The update closed Shellie during it: the ledger can look before the run is closed.
    ['a try cut off by the update', { try: true, outcome: 'running' }],
  ] as const)(
    '%s keeps its record, and it is not sent again',
    async (_what, over) => {
      const { before, sentAgain } = await updated([old('r1', over)], 'failed');
      expect(before.map((r) => r.billable)).toEqual([true]);
      expect(kept.all()).toEqual(before);
      expect(sentAgain).toEqual([]);
      // What the ledger reads of it only now gets what it got before.
      unread.push({ ...request('Claude Code', 'late'), sessionId: 'r1' });
      await ledger.pass();
      expect(billed()).toEqual({ r1: true, late: true });
    },
  );

  it('a failed try that stands as not billable stays that, and is not sent again', async () => {
    const { before, sentAgain } = await updated(
      [old('r1', { try: true })],
      'tried',
    );
    expect(before.map((r) => r.billable)).toEqual([false]);
    expect(kept.all()).toEqual(before);
    expect(sentAgain).toEqual([]);
  });

  it('one that ended well, a draft’s, or one that was posted follows the rule there was, at once', async () => {
    const { sentAgain } = await updated(
      [
        old('well', { outcome: 'tried', try: true }),
        old('draft', { draft: true, try: true }),
      ],
      'failed',
    );
    expect(billed()).toEqual({ well: false, draft: false });
    expect(sentAgain.sort()).toEqual(['draft', 'well']);
  });

  it('one that was posted and stands as not billable is billable at once', async () => {
    await updated([old('r1', { outcome: 'posted', try: true })], 'tried');
    expect(billed()).toEqual({ r1: true });
  });
});
