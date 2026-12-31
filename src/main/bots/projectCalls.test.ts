import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultBots, type BotPage, type BotsAll } from '../../shared/bots';
import { codexAnswer, codexBegin, codexRequest } from '../test-helpers/codex';
import { fakeOpencode } from '../test-helpers/fakeOpencode';
import { testPlatform } from '../test-helpers/shell';
import { runWithInput } from '../agents/run';
import { BotStore, type BotRun } from './BotStore';
import { BOT_USED_UP } from './ceiling';
import { botLimit } from './limit';
import {
  auditTitlePrefix,
  BotCallFailed,
  BotLimitReached,
} from './opencodeBot';
import { projectCalls } from './projectCalls';
import { tryBot, type Folder, type Made } from './run/driver';
import { createRunLogs } from './runLog';

const CLAUDE = 'claude-code:haiku';
const OPENCODE = 'opencode/glm-5.3';
const CODEX = 'codex:gpt-6.3-astra';
const TOKEN = `ghp_${'a1B2'.repeat(9)}`;

let root: string;
let codexCalls = 0;
let store: BotStore;
let bots: BotsAll;
let fake: ReturnType<typeof fakeOpencode> | null;
/** What the stand-in Claude Code says of each call, the first one first. */
let answers: {
  tokens: number;
  model?: string;
  says?: string;
  /** Written to the out folder during the call. */
  report?: unknown;
  fails?: Error;
  /** Claude Code ends with this as its error. */
  stops?: string;
  /** It works until it is told to stop. */
  goesOn?: true;
}[];
/** What the screens were given. */
let shown: string[];
/** What OpenCode's database has, by the start of the sessions' titles. */
let inOpencode: Record<string, number>;

const work = () => path.join(root, 'work');
const out = () => path.join(root, 'out');

beforeEach(async () => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-calls-')),
  );
  fs.mkdirSync(work());
  fs.mkdirSync(out());
  store = new BotStore(root);
  await store.load();
  await store.start('c1', {
    id: 'r1',
    botId: 'auditor',
    kind: 'auditor',
    itemId: -1,
    itemTitle: 'Sign-in',
    startedAt: new Date().toISOString(),
    endedAt: null,
    outcome: 'running',
    reason: null,
    sessionId: null,
    model: CLAUDE,
    tokens: null,
    eur: null,
    report: null,
    comment: null,
    notes: [],
    read: [],
    posted: false,
    feedback: null,
  } satisfies BotRun);
  bots = {
    projects: {
      c1: { ...defaultBots(), limit: { kind: 'tokens', perDay: 500_000 } },
    },
  };
  fake = null;
  answers = [];
  shown = [];
  inOpencode = {};
});
afterEach(() => {
  fake?.dispose();
  fs.rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

const make = (apart: boolean) => {
  const reader = {
    dreamTokens: (_since: number, _until: number, prefix = '') => ({
      tokens: inOpencode[prefix] ?? 0,
      requests: [],
    }),
    sessionModels: () => [OPENCODE],
  };
  const limit = botLimit({
    reader,
    limit: () => ({ kind: 'tokens', perDay: 500_000 }),
    reported: (project, day) => store.reportedOn(project, day),
    computer: {
      projects: () => ['c1'],
      limit: () => ({ kind: 'tokens', perDay: 1_000_000 }),
    },
    now: Date.now,
  });
  const logs = createRunLogs(root);
  const calls = projectCalls(
    {
      store,
      settings: () => bots,
      limit,
      logs,
      onLine: (_project, _runId, line) => shown.push(line),
      platform: { ...testPlatform(), ...fake?.platform },
      codex: {
        home: root,
        find: async () => ({ found: true, version: '0.180.0', path: '/codex' }),
      },
      reader,
      run: fake
        ? runWithInput
        : async (_cmd, o) => {
            if (o.agent?.tool === 'codex') {
              codexRequest(root, `r${(codexCalls += 1)}`, 'gpt-6.3-astra');
              const lines = [codexBegin, ...codexAnswer('done')].map((l) =>
                JSON.stringify(l),
              );
              for (const l of lines) o.onLine?.(l);
              return lines.join('\n');
            }
            const a = answers.shift()!;
            if (a.goesOn)
              return new Promise((_, reject) =>
                o.signal!.addEventListener('abort', () =>
                  reject(new Error('killed')),
                ),
              );
            if (a.report !== undefined)
              fs.writeFileSync(
                path.join(out(), 'report.json'),
                JSON.stringify(a.report),
              );
            const lines = [
              { type: 'system', subtype: 'init', session_id: 's-1' },
              ...(a.says
                ? [
                    {
                      type: 'assistant',
                      message: { content: [{ type: 'text', text: a.says }] },
                    },
                  ]
                : []),
              // As Claude Code writes a refusal itself, before the result repeats it.
              ...(a.stops
                ? [
                    {
                      type: 'assistant',
                      message: {
                        model: '<synthetic>',
                        content: [{ type: 'text', text: a.stops }],
                      },
                    },
                  ]
                : []),
              {
                type: 'result',
                subtype: 'success',
                is_error: a.stops !== undefined,
                session_id: 's-1',
                result: a.stops ?? 'done',
                modelUsage: {
                  [a.model ?? 'claude-haiku-5-5']: {
                    inputTokens: a.tokens,
                    outputTokens: 0,
                  },
                },
              },
            ].map((l) => JSON.stringify(l));
            for (const l of lines) o.onLine?.(l);
            if (a.fails) throw a.fails;
            return lines.join('\n');
          },
    },
    'c1',
    apart ? { apart: true } : {},
  );
  const call = (over: Partial<Parameters<typeof calls.call>[0]> = {}) =>
    calls.call({
      runId: 'r1',
      model: CLAUDE,
      work: work(),
      out: out(),
      prompt: 'Look.',
      timeoutMs: 20_000,
      signal: new AbortController().signal,
      ...over,
    });
  return {
    limit,
    logs,
    call,
    usage: () => calls.usage(0, Date.now()),
    calls,
  };
};

describe('the session of a run that goes', () => {
  const named = async () => {
    answers = [{ tokens: 1000, fails: new Error('killed') }];
    const ids: string[] = [];
    await expect(
      make(false).call({ onSession: (id) => ids.push(id) }),
    ).rejects.toThrow();
    return ids;
  };
  it.each(['try', 'draft', 'shadow'] as const)(
    'is told once of a try (%s), also when it fails',
    async (by) => {
      await store.finish('c1', 'r1', { [by]: true });
      expect(await named()).toEqual(['s-1']);
    },
  );
  it('is not told of a real run: what a failed one costs a customer stays as it was', async () => {
    expect(await named()).toEqual([]);
  });
});

describe('what the calls of one run used', () => {
  it('is the sum of them, and counts for the project’s day', async () => {
    answers = [{ tokens: 1000 }, { tokens: 200 }];
    const c = make(false);
    await c.call();
    const first = await c.usage();
    expect(first.tokens).toBe(1000);
    await c.call({ goesOn: true });
    expect((await c.usage()).tokens).toBe(1200);
    expect((await c.usage()).eur).toBeCloseTo(first.eur! * 1.2);
    expect((await c.limit.usage('c1')).tokens).toBe(1200);
  });

  it.each([0, 1])(
    'has no euros when call %i has no price',
    async (unpriced) => {
      answers = [{ tokens: 1000 }, { tokens: 200 }];
      answers[unpriced].model = 'claude-haiku-nobody-priced';
      const c = make(false);
      await c.call();
      await c.call({ goesOn: true });
      expect(await c.usage()).toEqual({ tokens: 1200, eur: null });
    },
  );
});

describe('an audit, counted apart', () => {
  it('leaves the project’s and the computer’s limit as they were, and is not held to them', async () => {
    answers = [{ tokens: 2_000_000 }, { tokens: 1 }];
    inOpencode = { 'Shellie bot c1:': 499_999 };
    const c = make(true);
    await c.call();
    expect((await c.usage()).tokens).toBe(2_000_000);
    expect(await c.limit.hasRoom('c1')).toBe(true);
    expect(await c.limit.computerHasRoom()).toBe(true);
    // Both are used up now, by the other bots.
    inOpencode = { 'Shellie bot c1:': 1_000_000 };
    expect(await c.limit.computerHasRoom()).toBe(false);
    await c.call({ goesOn: true });
    expect((await c.usage()).tokens).toBe(2_000_001);
  });

  it('on Codex too: its own use counts for it alone', async () => {
    await store.start('c1', {
      ...store.run('c1', 'r1')!,
      id: 'r2',
      botId: 'triage',
      kind: 'triage',
    });
    const audit = make(true);
    await audit.call({ model: CODEX });
    const used = await audit.usage();
    expect(used.tokens).toBe(110);
    expect(used.eur).toBeGreaterThan(0);
    expect(await audit.limit.usage('c1')).toMatchObject({ tokens: 0 });
    fs.rmSync(path.join(root, 'sessions'), { recursive: true });
    const triage = make(false);
    await triage.call({ runId: 'r2', model: CODEX });
    expect(await triage.usage()).toEqual(used);
    // Once, and not again from the files Codex writes. The count is written after the call ends.
    await vi.waitFor(async () =>
      expect(await triage.limit.usage('c1')).toMatchObject({ tokens: 110 }),
    );
  });

  it('is held to its own limit, less what this run used before', async () => {
    bots.projects.c1.limits = { auditor: 1000 };
    answers = [{ tokens: 1000 }, { tokens: 1 }];
    const c = make(true);
    await c.call();
    const second = c.call({ goesOn: true });
    await expect(second).rejects.toThrow(BOT_USED_UP);
    await expect(second).rejects.toBeInstanceOf(BotLimitReached);
    expect(answers).toHaveLength(1);
  });

  it('and its second call is stopped once it used what the first one left', async () => {
    bots.projects.c1.limits = { auditor: 1000 };
    answers = [{ tokens: 600 }, { tokens: 0, goesOn: true }];
    const c = make(true);
    await c.call();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let ended = false;
      const second = c.call({ goesOn: true }).catch((e: unknown) => e);
      void second.then(() => (ended = true));
      await vi.waitFor(() => expect(answers).toEqual([]));
      const uses = async (tokens: number) => {
        inOpencode = { [auditTitlePrefix('c1')]: tokens };
        vi.advanceTimersByTime(10_000);
        await new Promise((done) => setTimeout(done, 20));
      };
      await uses(399);
      expect(ended).toBe(false);
      await uses(400);
      const e = await second;
      expect(e).toBeInstanceOf(BotLimitReached);
      expect((e as BotLimitReached).reason).toMatch(
        /^Stopped at this bot’s daily limit: 400 tokens/,
      );
      expect((e as BotLimitReached).had).toBe('rest');
    } finally {
      vi.useRealTimers();
    }
  });

  it('and to what its runs of today used', async () => {
    bots.projects.c1.limits = { auditor: 1000 };
    await store.start('c1', { ...store.run('c1', 'r1')!, id: 'r0' });
    await store.finish('c1', 'r0', {
      endedAt: new Date().toISOString(),
      outcome: 'posted',
      tokens: 1000,
    });
    answers = [{ tokens: 1 }];
    await expect(make(true).call()).rejects.toThrow(BOT_USED_UP);
  });

  it('on OpenCode its session has a title of its own, by which its use is read', async () => {
    fake = fakeOpencode([{ sessionId: 'ses_1', report: {} }]);
    inOpencode = { [auditTitlePrefix('c1')]: 2_000_000 };
    const c = make(true);
    await c.call({ model: OPENCODE });
    expect(fake.calls()[0].args).toContain('Shellie bot audit c1: audit');
    expect((await c.usage()).tokens).toBe(2_000_000);
    expect(await c.limit.hasRoom('c1')).toBe(true);
    expect(await c.limit.computerHasRoom()).toBe(true);
  });

  it('keeps no secret: not of the prompt, a line or the report', async () => {
    answers = [
      { tokens: 1, says: `It holds password: "Abc12345!" and ${TOKEN}` },
    ];
    fs.writeFileSync(
      path.join(out(), 'report.json'),
      JSON.stringify({ wrong: `password = "Xyz98765!" beside ${TOKEN}` }),
    );
    const c = make(true);
    await c.call({ prompt: `Look at ${TOKEN}.` });
    const { log, output } = await c.logs.read('c1', 'r1');
    expect(log).toContain('Look at [secret taken out].');
    expect(log).toContain('It holds password');
    expect(output).toContain('[secret taken out]');
    for (const secret of [TOKEN, 'Abc12345!', 'Xyz98765!'])
      expect(`${log}${output}`).not.toContain(secret);
  });

  it('a secret shown in one text of the report is masked in the others', async () => {
    const report = {
      wrong: 'config.ts has password = "Xyz98765!" in it',
      fix: 'Rotate Xyz98765! and move it to a vault',
    };
    answers = [{ tokens: 1, report }];
    const c = make(true);
    await c.call();
    const { output } = await c.logs.read('c1', 'r1');
    expect(JSON.parse(output!)).toEqual({
      wrong: 'config.ts has password = "[secret taken out]" in it',
      fix: 'Rotate [secret taken out] and move it to a vault',
    });
  });

  it('a secret is known for the rest of the run: in lines, the error and both reports', async () => {
    answers = [
      {
        tokens: 1,
        report: { a: 'password = "Xyz98765!"', b: 'It is Later4321! there' },
      },
      {
        tokens: 1,
        // A report said as JSON: its quotes are escaped once more in the line.
        says: `Xyz98765! again: ${JSON.stringify({ x: 'pwd: "Later4321!"' })}`,
        report: { c: 'Xyz98765! and Later4321!' },
        fails: new Error('gave up on Xyz98765!'),
      },
    ];
    const c = make(true);
    await c.call();
    await expect(c.call({ goesOn: true })).rejects.toThrow();
    const { log, output } = await c.logs.read('c1', 'r1');
    expect(log).toContain('gave up on [secret taken out]');
    expect(output).toContain('It is [secret taken out] there');
    expect(output).toContain('[secret taken out] and [secret taken out]');
    expect(`${log}${output}`).not.toMatch(/Xyz98765|Later4321/);
  });

  it('an error keeps its class and loses its secrets', async () => {
    const run = (fails: Error) => {
      answers = [{ tokens: 1, fails }];
      return make(true)
        .call()
        .then(
          () => null,
          (e: unknown) => e,
        );
    };
    const failed = await run(new Error(`exit 1: password = "Xyz98765!"`));
    expect(failed).toBeInstanceOf(BotCallFailed);
    const { reason, detail, message } = failed as BotCallFailed;
    expect(detail).toContain('[secret taken out]');
    expect(`${reason}${detail}${message}`).not.toContain('Xyz98765');

    answers = [{ tokens: 1, stops: `refused ${TOKEN}` }];
    await expect(make(true).call()).rejects.toMatchObject({
      constructor: BotCallFailed,
      reason: 'Claude Code stopped: refused [secret taken out]',
      message: 'Claude Code stopped: refused [secret taken out]',
    });

    const c = make(true);
    answers = [];
    bots.projects.c1.limits = { auditor: 1 };
    await store.start('c1', { ...store.run('c1', 'r1')!, id: 'r0' });
    await store.finish('c1', 'r0', {
      endedAt: new Date().toISOString(),
      tokens: 1,
    });
    await expect(c.call()).rejects.toMatchObject({
      constructor: BotLimitReached,
      had: 'nothing',
      reason: BOT_USED_UP,
    });
  });

  /** A real try over these calls; gives what reached `decide`. */
  const tried = async () => {
    const c = make(true);
    let decided: unknown;
    const r = await tryBot<object, Folder, Made>(
      {
        ...c.calls,
        store,
        wait: async () => undefined,
        random: () => 0,
        now: Date.now,
        newId: () => 'r2',
      },
      {
        find: async () => ({}),
        gone: 'gone',
        lock: { jitterMs: 0, claim: async () => null },
        about: () => ({ title: 'Sign-in' }),
        prepare: async () => ({ folder: { work: work(), out: out() } }),
        prompt: () => 'Look.',
        decide: async (report) => {
          decided = report;
          return { notes: [] };
        },
        record: () => ({}),
      },
      {
        project: 'c1',
        place: 'Shop',
        bot: { id: 'auditor', name: 'Auditor', kind: 'auditor' } as BotPage,
        itemId: -1,
        repo: null,
        model: CLAUDE,
        signal: new AbortController().signal,
      },
    );
    return { r, decided };
  };

  it('a report only said reaches the run whole, the screens without its secrets', async () => {
    const said = { size: 's', risk: 'low', why: `It holds ${TOKEN}` };
    answers = [{ tokens: 1, says: JSON.stringify(said) }];
    const { r, decided } = await tried();
    expect(r.outcome).toBe('tried');
    expect(decided).toEqual(said);
    expect(shown.join('\n')).toContain('It holds [secret taken out]');
    expect(shown.join('\n')).not.toContain(TOKEN);
    // Still lines the screens can read.
    expect(shown.every((l) => JSON.parse(l))).toBe(true);
  });

  it('the reason a run is kept with holds no secret', async () => {
    answers = [{ tokens: 1, stops: `refused ${TOKEN}` }];
    await tried();
    expect(store.run('c1', 'r2')).toMatchObject({
      outcome: 'failed',
      reason: 'Claude Code stopped: refused [secret taken out]',
    });
  });

  it('another bot’s lines, report and error are kept as they were', async () => {
    const report = { a: TOKEN };
    answers = [
      { tokens: 1, says: TOKEN, report, fails: new Error(`no ${TOKEN}`) },
    ];
    const c = make(false);
    await expect(
      c.call({ onLine: (line) => c.calls.onLine?.('r1', line) }),
    ).rejects.toMatchObject({ detail: `no ${TOKEN}` });
    const { log, output } = await c.logs.read('c1', 'r1');
    expect(log).toContain(`"text":"${TOKEN}"`);
    expect(log).toContain(`no ${TOKEN}`);
    expect(output).toBe(JSON.stringify(report));
    expect(shown.join('\n')).toContain(TOKEN);
  });

  it('a second read goes on in the log, and both reports are kept', async () => {
    answers = [{ tokens: 1 }, { tokens: 1 }];
    const c = make(true);
    fs.writeFileSync(path.join(out(), 'report.json'), '{"first":1}');
    await c.call({ prompt: 'Look.' });
    fs.writeFileSync(path.join(out(), 'report.json'), '{"second":2}');
    await c.call({ prompt: 'Look again.', goesOn: true });
    const { log, output } = await c.logs.read('c1', 'r1');
    expect(log).toContain('Look.');
    expect(log).toContain('Look again.');
    expect(output).toBe('{"first":1}\n--- the second read\n{"second":2}');
  });
});
