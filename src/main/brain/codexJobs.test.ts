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
  type BrainJobKind,
} from '../../shared/brain';
import type { BudgetStop } from '../../shared/unattended';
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
import { readState, writeState } from './state';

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
    run: codex.run,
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
});
afterEach(() => {
  for (const r of made) r.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  cleanupTempRepos();
});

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

  it('goes to the second model once the plan is used up, and from another agent to Codex', async () => {
    let stop: BudgetStop | null = null;
    const r = runner({
      outOfUsage: async () => {
        stop = 'plan';
      },
      budgetStops: () => stop,
      second: () => ({ of: `codex:${MODEL}`, by: `codex:${LUNA}` }),
    });
    act = async (x) => {
      x.say(codexBegin);
      codexRequest(home, 'r0', MODEL);
      x.say({
        type: 'turn.failed',
        error: { message: 'Your workspace is out of credits.' },
      });
      throw new Error('exit 1');
    };
    expect((await ended(r, 'lint')).reason).toBe('out-of-usage');
    act = good('Done.', LUNA);
    expect(await ended(r, 'tidy', { background: true })).toMatchObject({
      status: 'done',
      ranOn: LUNA,
      instead: { by: `codex:${LUNA}`, why: 'plan' },
    });
    const other = runner({
      agent: () => 'claude',
      budgetStops: () => 'plan',
      second: () => ({ of: 'claude-code:sonnet', by: `codex:${LUNA}` }),
    });
    expect(await ended(other, 'tidy', { background: true })).toMatchObject({
      status: 'done',
      agent: 'codex',
      ranOn: LUNA,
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
