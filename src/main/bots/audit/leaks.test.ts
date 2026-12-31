import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { format } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  botGrant,
  botsOf,
  defaultBots,
  renderBotPage,
  type BotsAll,
} from '../../../shared/bots';
import type { Connection, Repo } from '../../../shared/types';
import { ClaudeTranscriptReader } from '../../budget/claudeTranscripts';
import { attributionContext } from '../../ledger/attribute';
import { LedgerService } from '../../ledger/LedgerService';
import { LedgerStore } from '../../ledger/LedgerStore';
import { serverRecord } from '../../ledger/serverRecord';
import { GitClient } from '../../services/GitClient';
import { reportLoggedErrors } from '../../telemetry/loggedErrors';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { createDraftStore } from '../ask/draftStore';
import { createBotHandlers } from '../botHandlers';
import { BotStore } from '../BotStore';
import { botRunsFor, botsDirOf, startBots } from '../startBots';
import { noCodex } from '../../test-helpers/codex';

/**
 * What the Security auditor finds stays in `audit.json` and its logs, on this computer. Whole runs as the app makes
 * them, with a stand-in for the agent only; every text of its reports holds the word below in a spelling of its own, so
 * that one found elsewhere names where it came from.
 */
const SAID = /zebrafish-\w+/gi;

const P = 'c1';
const ID = 'security-auditor';
const MODEL = 'claude-code:haiku';
const project = {
  id: P,
  name: 'Fenix',
  organizationUrl: 'https://dev.azure.com/acme',
  project: 'Shop',
  user: 'Robin',
} as Connection;

const plan = {
  parts: [
    { name: 'Sign-in', repo: 'web', folders: ['src/auth'], weight: 'high' },
    { name: 'Orders', repo: 'jobs', folders: ['src/orders'] },
  ].map((p) => ({ ...p, why: `Zebrafish-why: ${p.name} is open to all.` })),
};
const finding = (repo: string, file: string) => ({
  title: `Zebrafish-title in ${file}`,
  severity: 'high',
  repo,
  file,
  line: 1,
  wrong: 'Zebrafish-wrong: anyone can come in.',
  fix: 'Zebrafish-fix: ask who it is.',
});
const look = {
  findings: [
    finding('web', 'src/auth/login.ts'),
    finding('web', 'src/auth/token.ts'),
  ],
  known: [],
  pages: [],
  more: false,
};
const stands = {
  checks: [1, 2].map((n) => ({ n, stands: true, why: 'Zebrafish-stands' })),
};

type Answer = {
  /** What it writes as its report. */
  report?: unknown;
  /** What its last line says instead of that it went well. */
  error?: string;
  /** It ends badly, with this on its error output. */
  dies?: string;
};

let root: string;
let data: string;
let brain: string;
let repos: Repo[];
let store: BotStore;
let bots: BotsAll;
/** What the agent does, call by call. */
let answers: Answer[];
let calls: number;
/** All that was handed to telemetry, the log's lines too, each as JSON. */
let events: string[];
let logged: string[];
let unreport: () => void;
let app: Awaited<ReturnType<typeof startBots>>;
let tick: () => Promise<void>;
let ledger: LedgerService;
let ledgerStore: LedgerStore;

const usage = { input_tokens: 900, output_tokens: 300 };
/** The agent as Claude Code: it says what it does, writes its report, and keeps a transcript in its own folder. */
const agent = (async (
  _cmd: unknown,
  o: { cwd: string; onLine?: (line: string) => void },
) => {
  const n = (calls += 1);
  const answer = answers.shift();
  if (!answer) throw new Error('The agent was called once too often');
  const message = {
    id: `msg_${n}`,
    model: 'claude-haiku-5-5',
    usage,
    content: [{ type: 'text', text: 'Zebrafish-talk: I see it.' }],
  };
  const transcripts = path.join(root, 'claude', 'x');
  fs.mkdirSync(transcripts, { recursive: true });
  fs.writeFileSync(
    path.join(transcripts, `s-${n}.jsonl`),
    `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), sessionId: `s-${n}`, cwd: o.cwd, message })}\n`,
  );
  if (answer.report !== undefined)
    fs.writeFileSync(
      path.join(botsDirOf(data), P, 'out', 'report.json'),
      JSON.stringify(answer.report),
    );
  const lines = [
    { type: 'assistant', session_id: `s-${n}`, message },
    {
      type: 'result',
      session_id: `s-${n}`,
      ...(answer.error
        ? { subtype: 'error_during_execution', is_error: true }
        : { subtype: 'success' }),
      result: answer.error ?? 'Zebrafish-done',
      modelUsage: { 'claude-haiku-5-5': usage },
    },
  ].map((l) => JSON.stringify(l));
  for (const line of lines) o.onLine?.(line);
  if (answer.dies) throw new Error(answer.dies);
  return lines.join('\n');
}) as never;

const settings = {
  get: () => ({ bots }),
  updateBotsOf: async (
    id: string,
    fn: (s: ReturnType<typeof botsOf>) => ReturnType<typeof botsOf>,
  ) => {
    bots = { projects: { ...bots.projects, [id]: fn(botsOf(bots, id)) } };
  },
};

beforeEach(async () => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-leaks-')),
  );
  data = path.join(root, 'data');
  fs.mkdirSync(data);
  brain = makeRepo('brain');
  for (const dir of ['bots', 'wiki']) fs.mkdirSync(path.join(brain, dir));
  commitFile(brain, 'wiki/sign-in.md', '# Sign-in\n\nOnly staff signs in.\n');
  commitFile(
    brain,
    `bots/${ID}.md`,
    renderBotPage({
      id: ID,
      name: 'Security auditor',
      kind: 'auditor',
      since: '2026-12-01T00:00:00.000Z',
      job: 'Look well.',
      runner: { installId: 'i1', name: 'Robin' },
    }),
  );
  repos = ['web', 'jobs'].map((name) => {
    const dir = makeRepo(name);
    for (const file of [
      'src/auth/login.ts',
      'src/auth/token.ts',
      'src/orders/export.ts',
    ]) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      commitFile(dir, file, 'export const open = true;\n');
    }
    addOrigin(dir);
    return { id: name, name, path: dir, connectionId: P } as Repo;
  });
  bots = {
    projects: {
      [P]: {
        ...defaultBots(),
        enabled: true,
        when: 'open',
        model: MODEL,
        testedModel: MODEL,
        accepted: { [ID]: botGrant('auditor') },
      },
    },
  };
  [answers, calls, events, logged] = [[], 0, [], []];
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(format(...args));
    });
  // Not as the log prints it: that cuts what is deep, and an Error has nothing in JSON of its own.
  const deep = (_key: string, v: unknown) =>
    v instanceof Error
      ? { ...v, message: v.message, stack: v.stack, cause: v.cause }
      : v;
  const note = (...args: unknown[]) =>
    void events.push(JSON.stringify(args, deep));
  unreport = reportLoggedErrors(
    () => ({ exception: note, exceptionParts: note }) as never,
  );
  store = new BotStore(data);
  app = await startBots({
    userData: data,
    installId: 'i1',
    store,
    settings,
    git: new GitClient(),
    platform: { claudeCommand: () => ({ file: 'claude', args: [] }) } as never,
    run: agent,
    codex: noCodex,
    reader: {
      dreamTokens: () => ({ tokens: 0, requests: [] }),
      sessionModels: () => [],
      sessionFolder: () => null,
      sessionTitled: () => null,
    },
    trackers: { tracker: () => ({ items: {}, marks: {} }) as never },
    connections: () => [project],
    repos: () => repos,
    tasks: () => [],
    verify: async () => project,
    brainOf: () => ({ dir: brain }),
    configBase: async () => 'main',
    models: { known: () => null, get: async () => null },
    onBattery: () => false,
    agentWorking: () => false,
    dreamRunning: () => false,
    changed: () => undefined,
    event: note,
    every: (_ms, fn) => {
      tick = fn;
      return () => undefined;
    },
  });
  ledgerStore = new LedgerStore(path.join(data, 'ledger'));
  ledger = new LedgerService({
    store: ledgerStore,
    claude: new ClaudeTranscriptReader(path.join(root, 'claude')),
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
        repos,
        [project],
        undefined,
        [],
        '',
        botRunsFor(store, data),
      ),
    isBillable: () => true,
    developer: () => null,
    version: '9.9.0',
    toUsage: note,
    changed: () => undefined,
    telemetry: note,
  });
});
afterEach(async () => {
  await app.quit();
  unreport();
  vi.restoreAllMocks();
  cleanupTempRepos();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

const said = (text: string): string[] => [
  ...new Set((text.match(SAID) ?? []).map((w) => w.toLowerCase())),
];
/** Where under `dir` the word stands, in a file's name or its text: `<file>: <word>`. */
const inFiles = (dir: string): string[] =>
  (fs.readdirSync(dir, { recursive: true }) as string[]).flatMap((f) => {
    const file = path.join(dir, f);
    const text = fs.statSync(file).isFile()
      ? fs.readFileSync(file, 'utf8')
      : '';
    return said(`${f}\n${text}`).map((w) => `${f.replaceAll('\\', '/')}: ${w}`);
  });

/** Everywhere the word stands but in the two places it may. `lost`: the calls that failed, whose cost is not the bot's. */
async function leaks(lost = 0): Promise<string[]> {
  await ledger.pass();
  await ledgerStore.flushSent();
  const sent = ledgerStore
    .dirty(Number.MAX_SAFE_INTEGER)
    .map((r) => serverRecord(r));
  // Each call is in the ledger and goes to the cost server but for those, or this says nothing.
  expect(ledgerStore.all()).toHaveLength(calls);
  expect(sent.filter((r) => r !== null)).toHaveLength(calls - lost);
  return [
    ...inFiles(data).filter(
      (at) => !/^bots\/c1\/(audit\.json|logs\/[^/]+): /.test(at),
    ),
    ...inFiles(brain).map((at) => `brain ${at}`),
    // Every version of every page, every message, and what no branch has any more.
    ...said(
      git(brain, 'cat-file', '--batch-all-objects', '--batch', '--unordered'),
    ).map((w) => `brain history: ${w}`),
    ...said(JSON.stringify(sent)).map((w) => `cost server: ${w}`),
    ...said(events.join('\n')).map((w) => `telemetry: ${w}`),
    ...said(logged.join('\n')).map((w) => `log: ${w}`),
  ];
}

/** A person presses "Run now", and it runs to its end. */
async function runNow(...next: Answer[]) {
  answers = next;
  const before = store.runs(P).length;
  expect(await app.auditNow(P)).toEqual({ ok: true });
  await vi.waitFor(() => {
    expect(store.runs(P)).toHaveLength(before + 1);
    expect(app.running()).toBeNull();
    // Longer than its second: the whole suite may run beside it.
  }, 10_000);
  await tick();
  expect(answers).toEqual([]);
  return store.runs(P)[0];
}
const audit = () => app.audits.read(P);

describe('what the Security auditor finds', () => {
  it('stands in its own file and its logs, and nowhere else', async () => {
    expect((await runNow({ report: plan })).outcome).toBe('posted');
    expect(await leaks()).toEqual([]);
    expect(
      (await runNow({ report: look }, { report: stands })).audit,
    ).toMatchObject({ found: 2 });
    const kept = fs.readFileSync(
      path.join(botsDirOf(data), P, 'audit.json'),
      'utf8',
    );
    expect(said(kept).sort()).toEqual([
      'zebrafish-fix',
      'zebrafish-title',
      'zebrafish-why',
      'zebrafish-wrong',
    ]);
    expect(inFiles(path.join(botsDirOf(data), P, 'logs'))).not.toEqual([]);
    expect(await leaks()).toEqual([]);
  });

  it.each<[string, Answer[]]>([
    [
      'a report that cannot be used',
      [{ report: { findings: 'Zebrafish-bad' } }],
    ],
    ['no second read', [{ report: look }, { report: 'Zebrafish-bad' }]],
    ['an agent that says why it stopped', [{ error: 'Zebrafish-error' }]],
    [
      'an agent that ends badly with a report half made',
      [{ report: look, dies: 'exit 1: Zebrafish-stderr' }],
    ],
    [
      'a second read that ends badly',
      [{ report: look }, { error: 'Zebrafish-error' }],
    ],
  ])('leaves nothing behind after a look that failed: %s', async (_, next) => {
    await runNow({ report: plan });
    expect((await runNow(...next)).outcome).toBe('failed');
    expect((await audit()).findings).toEqual([]);
    const lost = next.filter((a) => a.error ?? a.dies).length;
    expect(await leaks(lost)).toEqual([]);
    // Nor in what the screens are told of the bot.
    expect(said(JSON.stringify([app.status(P), store.runs(P)]))).toEqual([]);
  });

  it('“This is fine” takes to the brain only what was pressed on', async () => {
    const { handlers } = createBotHandlers({
      store,
      settings,
      bots: () => app,
      drafts: createDraftStore(botsDirOf(data)),
      botsDir: botsDirOf(data),
      git: new GitClient(),
      installId: 'i1',
      connection: () => project,
      tracker: () => ({ items: {}, marks: {} }) as never,
      brainOf: () => ({ id: 'b1', name: 'Fenix', dir: brain, shared: true }),
      usage: () => ({ day: '2026-12-28', tokens: 0, eur: 0 }),
      testModel: async () => null,
      afterBrainCommit: () => undefined,
      changed: () => undefined,
      progress: () => undefined,
      now: Date.now,
    });
    await runNow({ report: plan });
    await runNow({ report: look }, { report: stands });
    const [one, two] = (await audit()).findings;
    const head = git(brain, 'rev-parse', 'HEAD');

    await handlers['bot:auditFine'](P, ID, one.id, {
      reason: 'Zebrafish-reason: a demo.',
      inBrain: null,
    });
    expect(git(brain, 'rev-parse', 'HEAD')).toBe(head);
    expect(await leaks()).toEqual([]);

    await handlers['bot:auditFine'](P, ID, two.id, {
      reason: 'Zebrafish-reason: a demo.',
      inBrain: {
        title: 'Zebrafish-heading',
        text: 'Zebrafish-text: it is a demo.',
      },
    });
    const states = (await audit()).findings.map((f) => f.state);
    expect(states).toEqual(['fine', 'fine']);
    const page = (await audit()).findings[1].fine!.decision!;
    expect((await leaks()).sort()).toEqual(
      [
        // Git's list of files: the page is named after its title.
        'brain .git/index: zebrafish-heading',
        `brain ${page}: zebrafish-heading`,
        `brain ${page}: zebrafish-text`,
        'brain history: zebrafish-heading',
        'brain history: zebrafish-text',
      ].sort(),
    );
  });
});
