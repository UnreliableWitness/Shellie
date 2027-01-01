import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentProbe } from '../../shared/agents';
import type { AskProgress } from '../../shared/askProgress';
import {
  BRAIN_JOB_KINDS,
  SOURCE_JOB_KINDS,
  type BrainJob,
  type Brain,
  type BrainJobKind,
  type BrainOptions,
} from '../../shared/brain';
import { paidWorkModel } from '../../shared/brainWork';
import { defaultBudgetSettings } from '../../shared/budget';
import { codexHere } from '../bots/codexHere';
import { budgetStopsOf, createBrake } from '../budget/brake';
import { BudgetService } from '../budget/BudgetService';
import { BudgetStore } from '../budget/BudgetStore';
import { CodexSessionReader } from '../budget/codexSessions';
import { agentClock, type AgentRun } from '../time/AgentRuns';
import {
  codexAnswer,
  codexBegin,
  codexPlays,
  codexRequest,
  CODEX_SESSION,
  type CodexRun,
} from '../test-helpers/codex';
import { cleanupTempRepos, git, makeRepo } from '../test-helpers/gitRepo';
import { jobSubject } from './brainCommits';
import { updateConflicts, readConflicts } from './conflicts';
import { BrainJobRunner, type BrainJobDeps, type JobRights } from './jobs';
import { splitDecisionsLine } from './mailDecisions';
import { unsureOf } from './ontology/hooks';
import { answerJson } from './project/relate';
import { createSettleHooks } from './settleHooks';
import { secondOf } from './second';
import { readState, writeState } from './state';
import { JOB_NEVER_WRITES } from './templates';

const MODEL = 'gpt-6.3-astra';
const LUNA = 'gpt-5.6-luna';
/** Kinds without tools, and the one that only reads. */
const BARE: BrainJobKind[] = ['link', 'ways', 'steps'];
const OWN: BrainJobKind[] = [...BARE, 'relate'];
const RIGHTS: JobRights = {
  claudeTools: '',
  claudeFlags: [],
  opencodePermission: {},
};

let root: string;
let home: string;
let dir: string;
let found: AgentProbe;
let runs: CodexRun[];
let commits: [string, BrainJob][];
let act: (r: CodexRun) => Promise<void>;
let used: number;
let made: BrainJobRunner[];
/** What the clock of this computer wrote down. */
let hours: AgentRun[];
let tick: number;

const isClosed = (r: CodexRun) =>
  r.args.includes('--ignore-user-config') &&
  r.args.join(' ').includes('--disable shell_tool');
const good =
  (text = 'Done.', model = MODEL) =>
  async (r: CodexRun) => {
    r.say(codexBegin);
    codexRequest(home, `r${runs.length}`, model);
    r.say(...codexAnswer(text));
  };

function runner(over: Partial<BrainJobDeps> = {}) {
  const codex = codexPlays(async (r) => {
    runs.push(r);
    // Every run here has the same session, and begins it.
    fs.rmSync(path.join(home, 'sessions'), { recursive: true, force: true });
    await act(r);
  });
  const no = () => {
    throw new Error('not this agent');
  };
  const r = new BrainJobRunner({
    platform: {
      claudeCommand: no,
      opencodeCommand: no,
      codexCommand: codex.codexCommand,
    },
    run: agentClock({
      run: codex.run,
      add: (r) => hours.push(r),
      now: () => (tick += 1000),
    }).run,
    codex: { home, find: async () => found },
    env: () => ({}),
    usedToday: () => used,
    cap: () => 100,
    brainDir: () => dir,
    model: () => 'sonnet',
    agent: () => 'codex',
    opencodeModel: () => null,
    codexModel: () => MODEL,
    ready: () => true,
    onChange: () => undefined,
    commit: async (_id, message, job) => {
      commits.push([message, job]);
    },
    beforeJob: async () => undefined,
    rights: (j) => (OWN.includes(j.kind) ? RIGHTS : undefined),
    ...over,
  });
  made.push(r);
  return r;
}
const idle = (r: BrainJobRunner) =>
  vi.waitFor(() => expect(r.running('b1')).toBe(false), { timeout: 10_000 });
/** The job after it ended, without the lint that follows a capture. */
async function ended(
  r: BrainJobRunner,
  kind: BrainJobKind,
  o?: Parameters<BrainJobRunner['enqueue']>[3],
) {
  const { id } = r.enqueue(
    'b1',
    kind,
    SOURCE_JOB_KINDS.has(kind) ? 'sources/a.md' : null,
    o,
  );
  await vi.waitFor(
    () =>
      expect(['done', 'failed', 'stopped']).toContain(
        r.jobs('b1').find((j) => j.id === id)!.status,
      ),
    { timeout: 10_000 },
  );
  await idle(r);
  return r.jobs('b1').find((j) => j.id === id)!;
}

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-codexjobs-é ')),
  );
  home = path.join(root, 'home');
  fs.mkdirSync(home);
  dir = makeRepo('brain');
  for (const d of ['brain', 'wiki', 'sources']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'brain/state.json'), '{"schemaVersion":1}');
  fs.writeFileSync(path.join(dir, 'wiki/a.md'), 'PAGE\n');
  fs.writeFileSync(path.join(dir, 'sources/a.md'), 'SOURCE\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'brain');
  found = { found: true, version: '0.180.0', path: '/bin/codex' };
  runs = [];
  commits = [];
  act = good();
  used = 0;
  made = [];
  hours = [];
  tick = 0;
});
afterEach(() => {
  for (const r of made) r.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  cleanupTempRepos();
});

/** One stretch of work in the session of the run; no person waited for it. */
const WORKED = {
  id: expect.any(String),
  tool: 'codex',
  session: CODEX_SESSION,
  at: [[expect.any(Number), expect.any(Number)]],
};

describe('a brain job on Codex', () => {
  it.each(BRAIN_JOB_KINDS)(
    '%s is one closed run with the rules of its kind, and is kept',
    async (kind) => {
      let read = '';
      let wrote = '';
      let shut = '';
      act = async (r) => {
        if (runs.length === 1 && !BARE.includes(kind)) {
          read = await r.call('read_file', { path: 'wiki/a.md' });
          wrote = await r.call('write_file', {
            path: 'wiki/b.md',
            content: 'NEW',
          });
          shut = await r.call('write_file', {
            path: 'sources/b.md',
            content: 'x',
          });
        }
        await good()(r);
      };
      const r = runner();
      const job = await ended(r, kind, { input: '{}' });
      expect(job).toMatchObject({
        status: 'done',
        agent: 'codex',
        ranOn: MODEL,
        result: 'Done.',
        sessionId: CODEX_SESSION,
        error: null,
      });
      expect(runs).toHaveLength(kind === 'capture' ? 2 : 1);
      expect(hours).toEqual(runs.map(() => WORKED));
      const [run] = runs as [CodexRun];
      expect(isClosed(run)).toBe(true);
      expect(run.o.cwd).toBe(dir);
      expect(run.args[run.args.indexOf('-m') + 1]).toBe(MODEL);
      expect(run.args.join(' ').includes('mcp_servers')).toBe(
        !BARE.includes(kind),
      );
      if (!BARE.includes(kind)) expect(read).toContain('PAGE');
      const writes = !OWN.includes(kind);
      expect(fs.existsSync(path.join(dir, 'wiki/b.md'))).toBe(writes);
      if (writes) expect(wrote).not.toContain('"isError":true');
      if (writes) expect(shut).toContain('"isError":true');
      expect(fs.existsSync(path.join(dir, 'sources/b.md'))).toBe(false);
      expect(commits[0]![0]).toBe(jobSubject(job));
    },
  );

  it('relate reads the repositories of its job too', async () => {
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), 'REPO');
    let said = '';
    act = async (r) => {
      said = await r.call('read_file', { path: path.join(repo, 'README.md') });
      await good()(r);
    };
    const repositories = [{ repository: 'r', folder: repo, role: null }];
    await ended(
      runner({ rights: () => ({ ...RIGHTS, repositories }) }),
      'relate',
    );
    expect(said).toContain('REPO');
    await ended(runner(), 'relate');
    expect(said).toContain('"isError":true');
  });

  it('relate reads no file that may hold a secret, in the brain or in a repository', async () => {
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    const files = [repo, dir].flatMap((d) =>
      ['.env', 'server.pem'].map((name) => path.join(d, name)),
    );
    for (const f of files) fs.writeFileSync(f, 'HIDDEN');
    const said: string[] = [];
    act = async (r) => {
      for (const file of files)
        said.push(await r.call('read_file', { path: file }));
      await good()(r);
    };
    const repositories = [{ repository: 'r', folder: repo, role: null }];
    await ended(
      runner({ rights: () => ({ ...RIGHTS, repositories }) }),
      'relate',
    );
    expect(said).toHaveLength(4);
    for (const s of said) {
      expect(s).toContain('"isError":true');
      expect(s).not.toContain('HIDDEN');
    }
  });

  it('writes and removes no settings of an agent, and nothing of git', async () => {
    const files = [
      ...JOB_NEVER_WRITES.map((p) => (path.extname(p) ? p : `${p}/x.md`)),
      '.git/hooks/pre-commit',
    ];
    const there = files.filter((f) => !f.startsWith('.git/'));
    for (const f of there) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      if (!fs.existsSync(path.join(dir, f)))
        fs.writeFileSync(path.join(dir, f), 'OLD');
    }
    const kept = there.map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
    const said: string[] = [];
    act = async (r) => {
      for (const file of files) {
        said.push(await r.call('write_file', { path: file, content: 'NEW' }));
        said.push(await r.call('remove_file', { path: file }));
      }
      await good()(r);
    };
    await ended(runner(), 'lint');
    expect(said).toHaveLength(files.length * 2);
    for (const s of said) expect(s).toContain('"isError":true');
    expect(
      there.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')),
    ).toEqual(kept);
    expect(fs.existsSync(path.join(dir, '.git/hooks/pre-commit'))).toBe(false);
  });

  it('notes a captured source with the session', async () => {
    await ended(runner(), 'capture');
    expect((await readState(dir)).state?.captured['sources/a.md']).toEqual(
      expect.objectContaining({ sessionId: CODEX_SESSION }),
    );
  });

  it('shows its steps', async () => {
    const said: AskProgress[] = [];
    act = async (r) => {
      r.say(codexBegin, {
        type: 'item.completed',
        item: {
          type: 'mcp_tool_call',
          status: 'completed',
          server: 'shellie',
          tool: 'read_file',
          arguments: { path: 'wiki/a.md' },
        },
      });
      codexRequest(home, 'r1', MODEL);
      r.say(...codexAnswer('Done.'));
    };
    await ended(runner({ progress: (_b, _j, p) => void said.push(p) }), 'lint');
    expect(said.at(-1)?.steps).toEqual([
      { kind: 'read', label: 'Read wiki/a.md' },
    ]);
  });

  it('runs on the model of this one job, and names what answered', async () => {
    const r = runner();
    act = good('Done.', LUNA);
    expect(await ended(r, 'lint', { model: LUNA })).toMatchObject({
      ranOn: LUNA,
    });
    expect(runs[0]!.args).toContain(LUNA);
    // One of another agent, from before the brain went to Codex, is not Codex's.
    for (const model of ['haiku', 'zai/glm-5']) {
      act = good();
      await ended(r, 'lint', { model });
      expect(runs.at(-1)!.args).toContain(MODEL);
    }
    act = good('Done.', 'gpt-5.4');
    expect((await ended(r, 'lint')).ranOn).toBe('gpt-5.4');
  });

  it('takes the first model Codex lists when none is chosen, and says so when it lists none', async () => {
    const r = runner({ codexModel: () => null });
    expect(await ended(r, 'lint')).toMatchObject({
      status: 'failed',
      error:
        'Codex lists no models yet on this computer. Start Codex once, or choose a model for this brain.',
    });
    expect(runs).toHaveLength(0);
    fs.writeFileSync(
      path.join(home, 'models_cache.json'),
      JSON.stringify({
        models: [{ slug: 'x', visibility: 'hide' }, { slug: LUNA }],
      }),
    );
    act = good('Done.', LUNA);
    expect(await ended(r, 'lint')).toMatchObject({
      status: 'done',
      ranOn: LUNA,
    });
    expect(runs[0]!.args).toContain(LUNA);
  });

  it('a run that fails keeps its session, its model and why', async () => {
    act = async (r) => {
      r.say(codexBegin);
      codexRequest(home, 'r1', MODEL);
      r.say({
        type: 'turn.failed',
        error: { message: "You've hit your usage limit." },
      });
      throw new Error('exit 1');
    };
    expect(await ended(runner(), 'lint')).toMatchObject({
      status: 'failed',
      reason: 'out-of-usage',
      failedIn: 'agent',
      ranOn: MODEL,
      sessionId: CODEX_SESSION,
    });
    expect(hours).toEqual([WORKED]);
    expect(commits).toEqual([]);
  });

  it('says that Codex is not here or too old, and starts nothing', async () => {
    found = { found: false, version: null, path: null };
    const r = runner();
    expect(await ended(r, 'lint')).toMatchObject({ reason: 'not-installed' });
    found = { found: true, version: '0.170.0', path: '/bin/codex' };
    expect((await ended(r, 'lint')).error).toBe(
      'This needs Codex 0.180.0 or later, and this computer has 0.170.0.',
    );
    expect(runs).toHaveLength(0);
  });

  it('says so for a job that was waiting when Codex went away', async () => {
    const r = runner();
    act = async (x) => {
      await good()(x);
      found = { found: false, version: null, path: null };
    };
    r.enqueue('b1', 'lint');
    r.enqueue('b1', 'tidy');
    await vi.waitFor(() =>
      expect(r.jobs('b1').map((j) => j.status)).toEqual(
        expect.arrayContaining(['done', 'failed']),
      ),
    );
    await idle(r);
    const of = (kind: BrainJobKind) =>
      r.jobs('b1').find((j) => j.kind === kind);
    expect(of('lint')).toMatchObject({ status: 'done' });
    expect(of('tidy')).toMatchObject({
      status: 'failed',
      reason: 'not-installed',
      failedIn: 'agent',
    });
    expect(runs).toHaveLength(1);
  });

  it('Stop ends the run, and nothing it wrote is kept', async () => {
    const discard = vi.fn(async () => undefined);
    const r = runner({ discard });
    act = (x) =>
      new Promise((_, reject) => {
        x.say(codexBegin);
        x.o.signal!.addEventListener('abort', () =>
          reject(new Error('killed')),
        );
      });
    const { id } = r.enqueue('b1', 'lint');
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    expect(r.stopJob('b1', id)).toBe(true);
    await idle(r);
    expect(r.jobs('b1')[0]).toMatchObject({ status: 'stopped', error: null });
    expect(discard).toHaveBeenCalledOnce();
    expect(hours).toEqual([WORKED]);
    expect(commits).toEqual([]);
  });

  it('waits over the limit of the day', async () => {
    used = 100;
    const r = runner();
    r.enqueue('b1', 'lint');
    await idle(r);
    expect(r.jobs('b1')[0]!.status).toBe('paused');
    expect(runs).toHaveLength(0);
    used = 0;
    r.resume('b1');
    await vi.waitFor(() => expect(r.jobs('b1')[0]!.status).toBe('done'));
  });

  it('takes over from another agent that a budget holds', async () => {
    const other = runner({
      agent: () => 'claude',
      budgetStops: () => 'plan',
      second: () => ({ of: 'claude-code:sonnet', by: `codex:${LUNA}` }),
    });
    act = good('Done.', LUNA);
    expect(await ended(other, 'tidy', { background: true })).toMatchObject({
      status: 'done',
      agent: 'codex',
      ranOn: LUNA,
    });
  });

  describe('once Codex is used up', () => {
    const SECOND = 'claude-code:haiku';
    const b = {
      templatesVersion: 999,
      options: {
        agent: 'codex',
        model: 'sonnet',
        codexModel: MODEL,
        secondModel: SECOND,
        dailyTokenCap: 1000,
      } as BrainOptions,
    } as Brain;
    let now: number;
    let onClaude: number;

    /** The queue of a brain with a second model, held by what this computer knows of the plans. */
    async function held() {
      const store = new BudgetStore(path.join(root, 'budget.json'), () => []);
      await store.load();
      const none = { records: [], found: false };
      const budget = new BudgetService({
        store,
        claude: { read: async (cursors) => ({ ...none, cursors }) },
        openCode: { read: (cursor) => ({ ...none, cursor }) },
        codex: new CodexSessionReader(home),
        settings: defaultBudgetSettings,
        extra: () => [],
        inShellie: () => () => false,
        now: () => new Date(now),
        changed: () => undefined,
        notify: () => undefined,
      });
      const stops = budgetStopsOf({
        brake: createBrake({
          view: (v) => budget.view(v, 0),
          company: () => false,
          settings: { get: () => ({}), save: async () => undefined },
        }),
        limits: () => budget.limits(),
      });
      const play = codexPlays(async (x) => {
        runs.push(x);
        await act(x);
      });
      const r = runner({
        platform: {
          claudeCommand: () => ({ command: 'claude', args: [] }),
          opencodeCommand: () => ({ command: '', args: [] }),
          codexCommand: play.codexCommand,
        },
        run: async (cmd, o) => {
          if (cmd.command !== 'claude') return play.run(cmd, o);
          onClaude += 1;
          return JSON.stringify({
            type: 'result',
            result: 'Done.',
            session_id: 's',
          });
        },
        codex: codexHere({
          home,
          probe: async () => found,
          now: () => now,
          usedUp: () => budget.codexUsedUp(),
        }),
        outOfUsage: () => budget.passNow(),
        budgetStops: (_id, work) => stops(paidWorkModel(b.options, work)),
        second: (_id, work) => secondOf(b, work, stops),
      });
      return { r, budget, stops };
    }
    /** Codex refuses, and its session says of the plan what it is given. */
    const refuses =
      (message: string, limits: object | null) => async (x: CodexRun) => {
        x.say(codexBegin);
        codexRequest(home, `r${runs.length}`, MODEL);
        if (limits)
          fs.appendFileSync(
            path.join(home, 'sessions', `rollout-1-${CODEX_SESSION}.jsonl`),
            `${JSON.stringify({
              timestamp: new Date(now).toISOString(),
              type: 'event_msg',
              payload: { type: 'token_count', info: null, rate_limits: limits },
            })}\n`,
          );
        x.say({ type: 'turn.failed', error: { message } });
        throw new Error('exit 1');
      };

    beforeEach(() => {
      now = Date.parse('2026-12-31T08:00:00.000Z');
      onClaude = 0;
    });

    it.each([
      ['Your workspace is out of credits.', null],
      ['You hit your spend cap set by the owner of your workspace.', null],
      ['Quota exceeded. Check your plan and billing details.', null],
      [
        'Your workspace is out of credits.',
        { rate_limit_reached_type: 'workspace_owner_credits_depleted' },
      ],
      // The windows of the plan have room: it is something else that is used up.
      [
        'Your workspace is out of credits.',
        { primary: { used_percent: 20, resets_at: 1_798_800_000 } },
      ],
    ])(
      'the next jobs go to the second model for a while: %s %j',
      async (message, limits) => {
        const { r, stops } = await held();
        act = refuses(message, limits);
        expect((await ended(r, 'tidy', { background: true })).reason).toBe(
          'out-of-usage',
        );
        for (const minutes of [0, 29]) {
          now = Date.parse('2026-12-31T08:00:00.000Z') + minutes * 60_000;
          expect(await ended(r, 'tidy', { background: true })).toMatchObject({
            status: 'done',
            agent: 'claude',
            instead: { of: `codex:${MODEL}`, by: SECOND, why: 'plan' },
          });
        }
        expect([runs.length, onClaude]).toEqual([1, 2]);
        // Nobody said until when, so it is tried again.
        now += 2 * 60_000;
        expect(stops(`codex:${MODEL}`)).toBeNull();
        act = good();
        expect(await ended(r, 'tidy', { background: true })).toMatchObject({
          status: 'done',
          agent: 'codex',
        });
      },
    );

    it('until the plan resets when Codex says when', async () => {
      const { r, budget } = await held();
      const resets = now / 1000 + 3 * 3600;
      act = refuses("You've hit your usage limit.", {
        rate_limit_reached_type: 'rate_limit_reached',
        primary: { used_percent: 100, resets_at: resets },
      });
      await ended(r, 'tidy', { background: true });
      expect(budget.limits().map((l) => l.until)).toEqual([
        new Date(resets * 1000).toISOString(),
      ]);
    });
  });
});

describe('a job on Codex about what changed', () => {
  const head = () => git(dir, 'rev-parse', 'HEAD').trim();
  const synced = () =>
    writeState(dir, (s) => ({ ...s, lastSyncCommit: head() }));

  it('is kept when it looked at what changed', async () => {
    act = async (r) => {
      expect(
        await r.call('git_read', { args: ['show', '--stat', 'HEAD'] }),
      ).toContain('wiki/a.md');
      await synced();
      await good()(r);
    };
    expect(await ended(runner(), 'sync')).toMatchObject({ status: 'done' });
  });

  it('is not kept when it did not', async () => {
    const discard = vi.fn(async () => undefined);
    act = async (r) => {
      await synced();
      await good()(r);
    };
    expect(await ended(runner({ discard }), 'sync')).toMatchObject({
      status: 'failed',
      error: 'The agent did not look at what changed, so nothing was kept.',
    });
    expect(discard).toHaveBeenCalledOnce();
  });

  it('fails with the reason when the history cannot be read', async () => {
    let said = '';
    act = async (r) => {
      // Gone while the job runs.
      fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'broken');
      said = await r.call('git_read', { args: ['diff', 'HEAD~1', 'HEAD'] });
      await good()(r);
    };
    const job = await ended(runner(), 'sync');
    expect(said).toContain('"isError":true');
    expect(job.status).toBe('failed');
    expect(JSON.stringify(job.error).slice(1, -1)).not.toBe('');
    expect(said).toContain(JSON.stringify(job.error).slice(1, -1));
    expect(commits).toEqual([]);
  });
});

describe('what Shellie reads from an answer of Codex', () => {
  const result = async (kind: BrainJobKind, text: string) => {
    act = good(text);
    return (await ended(runner(), kind)).result;
  };
  it('the decisions of a mail', async () => {
    const said = await result(
      'capture',
      '- one\n\n{"decisions": [{"page": "wiki/decision-a.md", "by": "a@example.com"}]}',
    );
    expect(splitDecisionsLine(said)).toEqual({
      decisions: [{ page: 'wiki/decision-a.md', by: 'a@example.com' }],
      rest: '- one',
    });
  });
  it('the pages it was unsure about', async () => {
    const said = await result(
      'ontology',
      'Tagged.\nUNSURE: [{"page":"wiki/a.md","reason":"two kinds fit"}]',
    );
    expect(unsureOf(said, new Set(['wiki/a.md']))).toEqual([
      { page: 'wiki/a.md', reason: 'two kinds fit' },
    ]);
  });
  it('how repositories relate', async () => {
    expect(
      answerJson(await result('relate', '```json\n{"repositories":[]}\n```')),
    ).toEqual({ repositories: [] });
  });
  it('the decision that settles a conflict', async () => {
    await updateConflicts(dir, (f) => ({
      ...f,
      conflicts: {
        c1: {
          settled: {
            at: '2026-12-31T09:00:00.000Z',
            status: 'pending',
            decision: {
              id: 'c1',
              kind: 'contradiction',
              page: 'wiki/a.md',
              question: 'When?',
              detail: 'd',
              claims: null,
              choice: 'b',
              text: null,
              why: 'w',
              answer: null,
            },
            page: null,
            error: null,
          },
        },
      },
    }));
    const hooks = createSettleHooks({
      brainDir: () => dir,
      brains: () => [],
      runner: () => r,
      changed: () => undefined,
    });
    const r: BrainJobRunner = runner({ promptFor: hooks.promptFor });
    const settled = async () =>
      (await readConflicts(dir)).conflicts.c1?.settled;
    act = async () => {
      throw new Error('boom');
    };
    await hooks.afterJob(await ended(r, 'settle', { conflict: 'c1' }));
    // A failed one is kept with its agent.
    expect((await settled())?.failure).toMatchObject({ agent: 'codex' });
    act = good('Settled.\ndecision: wiki/decision-a.md');
    await hooks.afterJob(await ended(r, 'settle', { conflict: 'c1' }));
    expect(runs.at(-1)!.o.input).toContain('"question":"When?"');
    expect(await settled()).toMatchObject({
      status: 'done',
      page: 'wiki/decision-a.md',
    });
  });
});
