import { AGENT } from '../agents/opencodeUnattended';
import { withSettings } from '../test-helpers/writeGuard';
import { rulesIn } from '../test-helpers/opencodeRules';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scaffoldBrain } from '../brain/scaffold';
import { PageSettingsUnread } from '../services/effectiveConfig';
import { GitClient } from '../services/GitClient';
import { runWithInput } from '../agents/run';
import { fakeOpencode, type FakeRun } from '../test-helpers/fakeOpencode';
import { gitInTouched, TOUCHES } from '../test-helpers/gitWatch';
import {
  addOrigin,
  cleanupTempRepos,
  commitLink,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { DreamStore } from './DreamStore';
import { DreamRunner, type DreamRunnerDeps } from './DreamRunner';
import type { RuleWay } from './ruleWays';
import type { TaskSessions } from './material';
import type { TaskCode } from './taskCode';

const MODEL = 'zai/glm-5';
/** Local noon on 2026-11-20: the dream date is the local date. */
const NOW = new Date(2026, 10, 20, 12, 0, 0).getTime();
const DATE = '2026-11-20';

const task = (id: string): TaskSessions => ({
  taskId: id,
  label: `Label ${id}`,
  workItemId: 7,
  createdAt: '2026-11-19T10:00:00.000Z',
  agents: ['opencode'],
  merge: null,
  sessions: [
    [
      { who: 'Developer', text: 'use the helper', at: NOW - 5000 },
      { who: 'Claude', text: 'ok', at: NOW - 4000 },
    ],
  ],
});

const proposal = (
  title: string,
  file: string,
  taskRef = 't1',
): Record<string, unknown> => ({
  kind: 'changed-rule',
  title,
  why: `Because ${title}.`,
  evidence: [{ task: taskRef, date: '2026-11-19', quote: 'use the helper' }],
  files: [file],
});

const report = (...proposals: Record<string, unknown>[]) => ({
  proposals,
  sightings: [{ note: 'seen once', task: 't1', quote: 'hmm' }],
});

/** Propose two rules in .apm/, both pass the check. */
const twoProposals = (): FakeRun[] => [
  {
    sessionId: 'ses_p',
    edits: { '.apm/rules/a.md': 'A\n', '.apm/rules/b.md': 'B\n' },
    report: report(
      proposal('Rule A', '.apm/rules/a.md'),
      proposal('Rule B', '.apm/rules/b.md'),
    ),
  },
  { sessionId: 'ses_c', verdicts: ['pass', 'pass'] },
];

let repo: string;
let bare: string;
let root: string;
let dreamsDir: string;
let store: DreamStore;
let fake: ReturnType<typeof fakeOpencode> | null = null;
let models: Record<string, string[]>;
let limited: boolean;
let tasks: TaskSessions[];
/** The code `readCode` gives per merge sha; a merge without one fails to read. */
let codes: Record<string, TaskCode>;

beforeEach(async () => {
  repo = makeRepo();
  mkdirSync(path.join(repo, '.apm'));
  mkdirSync(path.join(repo, 'src'));
  writeFileSync(path.join(repo, '.apm', 'keep.md'), 'keep\n');
  // The rules the dreams below correct: a file the repo does not have needs a pinned way.
  mkdirSync(path.join(repo, '.apm', 'rules'));
  for (const f of ['a.md', 'b.md', 'c.md', 'd.md', 'x.md'])
    writeFileSync(path.join(repo, '.apm', 'rules', f), 'old\n');
  writeFileSync(path.join(repo, 'AGENTS.md'), 'old\n');
  writeFileSync(path.join(repo, 'src', 'app.ts'), 'base\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base files');
  bare = addOrigin(repo);
  root = path.dirname(repo);
  dreamsDir = path.join(root, 'userdata', 'dreams');
  store = new DreamStore(path.join(root, 'userdata'), () => NOW);
  await store.load();
  models = {};
  limited = false;
  tasks = [task('t1')];
  codes = {};
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fake?.dispose();
  fake = null;
  cleanupTempRepos();
});

function runner(runs: FakeRun[], over: Partial<DreamRunnerDeps> = {}) {
  fake = fakeOpencode(runs);
  return new DreamRunner({
    git: new GitClient(),
    platform: fake.platform,
    run: runWithInput,
    store,
    dreamsDir,
    sessionsOf: async () => tasks,
    readCode: async (_repoPath, _config, merge) => {
      const c = codes[merge.mergeSha];
      if (!c) throw new Error('git failed');
      return c;
    },
    sessionModels: (id) => models[id] ?? [MODEL],
    dreamTokens: () => 1234,
    baseBranch: async () => 'main',
    now: () => NOW,
    overLimit: () => limited,
    folders: () => ['.apm'],
    brainOf: () => null,
    pinnedWays: async () => [],
    pickOptions: () => ({ merged: {}, brain: false, catchUp: false }),
    ...over,
  });
}

const repoArg = () => ({ id: 'r1', path: repo, name: 'repo' });
const opts = (signal = new AbortController().signal) => ({
  model: MODEL,
  folders: ['.apm'],
  signal,
  project: 'p1',
});

const dreamBranches = (cwd = repo): string[] =>
  git(cwd, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/dream')
    .split('\n')
    .filter(Boolean);

/** Nothing of a dream is left: no folder under the repo's dreams folder, no dream branch, one worktree. */
function expectNothingLeft(): void {
  const dir = path.join(dreamsDir, 'r1');
  expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  expect(dreamBranches()).toEqual([]);
  expect(
    git(repo, 'worktree', 'list', '--porcelain')
      .split('\n')
      .filter((l) => l.startsWith('worktree ')),
  ).toHaveLength(1);
}

const show = (cwd: string, ...args: string[]) => git(cwd, ...args).trim();

describe('DreamRunner', () => {
  it('commits each proposal on a new dream branch and stores the result', async () => {
    const headBefore = show(repo, 'rev-parse', 'HEAD');
    const r = runner(twoProposals());
    const out = await r.dream(repoArg(), opts());
    expect(out.outcome).toBe('proposed');
    if (out.outcome !== 'proposed') return;
    const { result } = out;
    expect(result.branch).toBe(`dream/${DATE}-1`);
    expect(result.id).toBe(`${DATE}-1`);
    expect(result.baseSha).toBe(headBefore);
    const commits = show(
      repo,
      'rev-list',
      '--reverse',
      `${headBefore}..${result.branch}`,
    ).split('\n');
    expect(commits).toHaveLength(2);
    expect(result.proposals.map((p) => p.commit)).toEqual(commits);
    expect(show(repo, 'log', '-1', '--format=%s%n%b', commits[0])).toBe(
      // Never the model's reason: the owner's later pull request pushes this commit.
      'dream: Rule A\nProposed by a Shellie dream. Review before merging.',
    );
    expect(show(repo, 'show', '--name-only', '--format=', commits[1])).toBe(
      '.apm/rules/b.md',
    );
    expect(result.proposals[0]).toMatchObject({
      id: 'p1',
      kind: 'changed-rule',
      title: 'Rule A',
      files: ['.apm/rules/a.md'],
      dropped: false,
      evidence: [{ taskId: 't1', label: 'Label t1', quote: 'use the helper' }],
    });
    expect(result).toMatchObject({
      repoId: 'r1',
      model: MODEL,
      tokens: 1234,
      sessions: 1,
      reverted: [],
      removedByCheck: 0,
    });
    // The worktree and data live side by side in the dream's folder.
    expect(existsSync(path.join(result.worktreePath, '.apm/rules/a.md'))).toBe(
      true,
    );
    expect(path.dirname(result.dataDir)).toBe(
      path.dirname(result.worktreePath),
    );
    // The main checkout did not move and nothing was pushed.
    expect(show(repo, 'rev-parse', 'HEAD')).toBe(headBefore);
    expect(show(repo, 'status', '--porcelain')).toBe('');
    expect(dreamBranches(bare)).toEqual([]);
    // The store has it all.
    const state = store.repo('r1');
    expect(state.result?.id).toBe(result.id);
    expect(state.covered).toEqual({ t1: NOW - 4000 });
    expect(state.sightings).toMatchObject([
      { note: 'seen once', taskId: 't1' },
    ]);
    expect(store.journal()).toMatchObject([
      {
        dreamId: result.id,
        repoName: 'repo',
        outcome: 'proposed',
        model: MODEL,
        tokens: 1234,
        proposals: 2,
        reason: null,
      },
    ]);
    // Both runs ran in the worktree with the dream's env, the check after the propose run.
    const calls = fake!.calls();
    expect(calls.map((c) => c.args.slice(0, 9))).toEqual([
      [
        'run',
        '--format',
        'json',
        '--agent',
        AGENT,
        '--title',
        'Shellie dream p1: propose',
        '-m',
        MODEL,
      ],
      [
        'run',
        '--format',
        'json',
        '--agent',
        AGENT,
        '--title',
        'Shellie dream p1: check',
        '-m',
        MODEL,
      ],
    ]);
    for (const c of calls) {
      expect(c.cwd).toBe(result.worktreePath);
      expect(c.env.PWD).toBe(result.worktreePath);
      expect(c.env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe('1');
      expect(c.env.OPENCODE_CONFIG_CONTENT).toContain(MODEL);
    }
    expect(calls[0].input).toContain(`${result.dataDir}/report.json`);
    expect(r.running()).toBeNull();
  });

  describe.each(Object.entries(TOUCHES))(
    'a run that changed git’s own files: %s',
    (_name, touch) => {
      const wt = () =>
        path.join(
          realpathSync(root),
          'userdata',
          'dreams',
          'r1',
          `${DATE}-1`,
          'wt',
        );
      const touching = (
        at: number,
        fails = false,
      ): Partial<DreamRunnerDeps> => {
        let n = 0;
        return {
          run: async (cmd, o) => {
            const said = await runWithInput(cmd, o);
            if (++n === at) {
              touch(o.cwd);
              if (fails) throw new Error('stopped working');
            }
            return said;
          },
        };
      };
      it.each([
        ['the propose run', 1],
        ['the check run', 2],
      ])(
        '%s ends the dream with that reason, before git runs there',
        async (_n, at) => {
          const seen = gitInTouched(() => [wt()]);
          const out = await runner(twoProposals(), touching(at)).dream(
            repoArg(),
            opts(),
          );
          expect(out).toEqual({
            outcome: 'failed',
            reason:
              'The run changed git’s own files, so nothing of it was kept',
          });
          expect(seen).toEqual([]);
          expectNothingLeft();
        },
      );
      it('a run that failed is cleared away without git running there', async () => {
        const seen = gitInTouched(() => [wt()]);
        const out = await runner(twoProposals(), touching(1, true)).dream(
          repoArg(),
          opts(),
        );
        expect(out.outcome).toBe('failed');
        expect(seen).toEqual([]);
        expectNothingLeft();
      });
    },
  );

  it('keeps only proposals with a quote of the developer, and says who said each quote', async () => {
    tasks = [
      {
        ...task('t1'),
        sessions: [
          [
            { who: 'Developer', text: 'use the helper', at: NOW - 5000 },
            {
              who: 'Claude',
              text: 'I used the helper everywhere',
              at: NOW - 4000,
            },
          ],
        ],
      },
    ];
    const withQuotes = (title: string, file: string, quotes: string[]) => ({
      ...proposal(title, file),
      evidence: quotes.map((quote) => ({
        task: 't1',
        date: '2026-11-19',
        quote,
      })),
    });
    const out = await runner([
      {
        sessionId: 'ses_p',
        edits: { '.apm/rules/a.md': 'A\n', '.apm/rules/b.md': 'B\n' },
        report: report(
          withQuotes('Rule A', '.apm/rules/a.md', [
            '**Claude:** I used the helper everywhere',
            '**Developer:** use the helper',
            'something nobody said at all',
          ]),
          withQuotes('Rule B', '.apm/rules/b.md', [
            'I used the helper everywhere',
          ]),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass'] },
    ]).dream(repoArg(), opts());
    expect(out.outcome).toBe('proposed');
    if (out.outcome !== 'proposed') return;
    expect(out.result.proposals.map((p) => p.title)).toEqual(['Rule A']);
    expect(out.result.proposals[0].evidence.map((e) => e.who)).toEqual([
      'agent',
      'you',
      'unknown',
    ]);
    // Stored as the words that were looked for: no digest label in the quote the screen shows.
    expect(out.result.proposals[0].evidence.map((e) => e.quote)).toEqual([
      'I used the helper everywhere',
      'use the helper',
      'something nobody said at all',
    ]);
    expect(out.result.removedByCheck).toBe(1);
    // Rule B's file is reverted like a failed proposal's: not on the branch, not in the worktree.
    expect(
      show(repo, 'show', '--name-only', '--format=', out.result.branch),
    ).toBe('.apm/rules/a.md');
    expect(
      readFileSync(
        path.join(out.result.worktreePath, '.apm/rules/b.md'),
        'utf8',
      ),
    ).toBe('old\n');
    expect(store.journal()[0]).toMatchObject({
      proposals: 1,
      removedByCheck: 1,
    });
  });

  it('ends with nothing when no proposal has a quote of the developer', async () => {
    const out = await runner([
      {
        sessionId: 'ses_p',
        edits: { '.apm/rules/a.md': 'A\n' },
        report: report({
          ...proposal('Rule A', '.apm/rules/a.md'),
          evidence: [
            { task: 't1', date: '2026-11-19', quote: 'a quote nobody said' },
          ],
        }),
      },
      { sessionId: 'ses_c', verdicts: ['pass'] },
    ]).dream(repoArg(), opts());
    expect(out.outcome).toBe('nothing');
    expect(store.journal()[0]).toMatchObject({
      outcome: 'nothing',
      removedByCheck: 1,
    });
  });

  it('decides evidence before the cap of 3: proposals without a developer quote take no place', async () => {
    const unheard = (title: string, file: string) => ({
      ...proposal(title, file),
      evidence: [{ task: 't1', date: '2026-11-19', quote: 'nobody said this' }],
    });
    const out = await runner([
      {
        sessionId: 'ses_p',
        edits: {
          '.apm/rules/a.md': 'A\n',
          '.apm/rules/b.md': 'B\n',
          '.apm/rules/c.md': 'C\n',
          '.apm/rules/d.md': 'D\n',
        },
        report: report(
          unheard('Rule A', '.apm/rules/a.md'),
          unheard('Rule B', '.apm/rules/b.md'),
          unheard('Rule C', '.apm/rules/c.md'),
          proposal('Rule D', '.apm/rules/d.md'),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass', 'pass', 'pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => p.title)).toEqual(['Rule D']);
    expect(out.result.removedByCheck).toBe(3);
    expect(
      show(repo, 'show', '--name-only', '--format=', out.result.branch),
    ).toBe('.apm/rules/d.md');
  });

  it('never merges a proposal without a developer quote into a kept one that shares its file', async () => {
    const out = await runner([
      {
        sessionId: 'ses_p',
        edits: { '.apm/rules/a.md': 'A\n' },
        report: report(proposal('Rule A', '.apm/rules/a.md'), {
          ...proposal('Rule B', '.apm/rules/a.md'),
          evidence: [
            { task: 't1', date: '2026-11-19', quote: 'nobody said this' },
          ],
        }),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => p.title)).toEqual(['Rule A']);
    expect(out.result.proposals[0].evidence.map((e) => e.quote)).toEqual([
      'use the helper',
    ]);
    expect(out.result.removedByCheck).toBe(1);
  });

  it('maps evidence to tasks by id, digest file or label, and keeps an unknown one as given', async () => {
    tasks = [task('t1'), { ...task('t2'), label: 'Fix the login page' }];
    const runs = twoProposals();
    const p = proposal('Rule A', '.apm/rules/a.md');
    p.evidence = ['tasks/t1.md', 'the login page', 'nope'].map((t) => ({
      task: t,
      date: '2026-11-19',
      quote: t === 'tasks/t1.md' ? 'use the helper' : 'q',
    }));
    runs[0].report = report(p, proposal('Rule B', '.apm/rules/b.md'));
    const out = await runner(runs).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(
      out.result.proposals[0].evidence.map((e) => [e.taskId, e.label]),
    ).toEqual([
      ['t1', 'Label t1'],
      ['t2', 'Fix the login page'],
      ['nope', 'nope'],
    ]);
    expect(out.result.sessions).toBe(2);
  });

  it('takes the next free number when the dream branch exists', async () => {
    git(repo, 'branch', `dream/${DATE}-1`);
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    expect(out.outcome === 'proposed' && out.result.branch).toBe(
      `dream/${DATE}-2`,
    );
  });

  it('never takes a number the journal already names for this repo (an earlier dream left no branch)', async () => {
    await store.log({
      dreamId: `${DATE}-1`,
      repoId: repoArg().id,
      at: new Date().toISOString(),
      model: 'x/y',
      tokens: 0,
      outcome: 'interrupted',
      reason: 'stopped',
      proposals: 0,
      removedByCheck: 0,
      closed: null,
    });
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    expect(out.outcome === 'proposed' && out.result.id).toBe(`${DATE}-2`);
  });

  it('reverts a change outside the allowed folders and commits none of it', async () => {
    const runs = twoProposals();
    runs[0].edits!['src/app.ts'] = 'changed\n';
    const out = await runner(runs).dream(repoArg(), opts());
    expect(out.outcome).toBe('proposed');
    if (out.outcome !== 'proposed') return;
    expect(out.result.reverted).toEqual(['src/app.ts']);
    expect(
      readFileSync(path.join(out.result.worktreePath, 'src/app.ts'), 'utf8'),
    ).toBe('base\n');
    expect(
      show(
        repo,
        'log',
        '--name-only',
        '--format=',
        `main..${out.result.branch}`,
      ),
    ).not.toContain('src/app.ts');
    expect(show(out.result.worktreePath, 'status', '--porcelain')).toBe('');
  });

  it('reverts OpenCode config in an allowed folder and an allowed change no proposal lists', async () => {
    const runs = twoProposals();
    runs[0].edits!['.apm/OpenCode.json'] = '{}';
    runs[0].edits!['.apm/keep.md'] = 'edited\n';
    runs[0].edits!['.apm/stray.md'] = 'stray\n';
    const out = await runner(runs).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.reverted).toEqual(['.apm/OpenCode.json']);
    const wt = out.result.worktreePath;
    expect(existsSync(path.join(wt, '.apm/OpenCode.json'))).toBe(false);
    expect(existsSync(path.join(wt, '.apm/stray.md'))).toBe(false);
    expect(readFileSync(path.join(wt, '.apm/keep.md'), 'utf8')).toBe('keep\n');
    expect(show(wt, 'status', '--porcelain')).toBe('');
  });

  it('keeps only changes in folders allowed both at the start and at the end of the run', async () => {
    const runs = twoProposals();
    runs[0].edits!['AGENTS.md'] = 'agents\n';
    (runs[0].report as ReturnType<typeof report>).proposals.push(
      proposal('Agents', 'AGENTS.md'),
    );
    runs[1].verdicts = ['pass', 'pass', 'pass'];
    const asked: string[] = [];
    const out = await runner(runs, {
      // `.apm/rules` was removed from the allowed folders while the dream ran; AGENTS.md stays.
      folders: (id) => {
        asked.push(id);
        return ['AGENTS.md', '.apm/other'];
      },
    }).dream(repoArg(), { ...opts(), folders: ['.apm', 'AGENTS.md'] });
    expect(asked).toEqual(['r1']);
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => p.title)).toEqual(['Agents']);
    expect(out.result.reverted.sort()).toEqual([
      '.apm/rules/a.md',
      '.apm/rules/b.md',
    ]);
  });

  it('commits only the proposals that pass the check', async () => {
    const runs = twoProposals();
    runs[1].verdicts = ['pass', 'fail'];
    const out = await runner(runs).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => p.title)).toEqual(['Rule A']);
    expect(out.result.removedByCheck).toBe(1);
    expect(
      show(repo, 'rev-list', '--count', `main..${out.result.branch}`),
    ).toBe('1');
    expect(
      readFileSync(
        path.join(out.result.worktreePath, '.apm/rules/b.md'),
        'utf8',
      ),
    ).toBe('old\n');
    expect(store.journal()).toMatchObject([
      { outcome: 'proposed', proposals: 1, removedByCheck: 1 },
    ]);
  });

  it('ends with nothing when the report has no proposals', async () => {
    const r = runner([
      { sessionId: 'ses_p', edits: { '.apm/x.md': 'x' }, report: report() },
    ]);
    const out = await r.dream(repoArg(), opts());
    expect(out).toEqual({ outcome: 'nothing' });
    expect(fake!.calls()).toHaveLength(1);
    expectNothingLeft();
    const state = store.repo('r1');
    expect(state.sightings).toHaveLength(1);
    expect(state.covered).toEqual({ t1: NOW - 4000 });
    expect(state.lastOutcome).toBe('nothing');
    expect(store.journal()).toMatchObject([
      { outcome: 'nothing', tokens: 1234, proposals: 0, reason: null },
    ]);
  });

  it('throws the dream away when another model answered the propose run', async () => {
    models.ses_p = ['other/model'];
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    expect(out).toEqual({ outcome: 'wrong-model', answered: ['other/model'] });
    expect(fake!.calls()).toHaveLength(1);
    expectNothingLeft();
    expect(store.repo('r1').covered).toEqual({});
    expect(store.journal()).toMatchObject([{ outcome: 'wrong-model' }]);
  });

  it('throws the dream away when another model answered the check run', async () => {
    models.ses_c = [MODEL, 'other/model'];
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    expect(out).toEqual({ outcome: 'wrong-model', answered: ['other/model'] });
    expectNothingLeft();
    expect(store.repo('r1').result).toBeNull();
  });

  it('fails without a readable report and removes everything', async () => {
    const out = await runner([
      { sessionId: 'ses_p', edits: { '.apm/x.md': 'x' }, report: 'not json' },
    ]).dream(repoArg(), opts());
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'The dream left no readable report',
    });
    expectNothingLeft();
    expect(store.repo('r1').failures).toBe(1);
    expect(store.repo('r1').covered).toEqual({});
    expect(store.journal()).toMatchObject([
      { outcome: 'failed', reason: 'The dream left no readable report' },
    ]);
  });

  it('fails when OpenCode exits 1, without its output in the reason', async () => {
    const out = await runner([{ exitCode: 1 }]).dream(repoArg(), opts());
    expect(out).toEqual({ outcome: 'failed', reason: 'OpenCode stopped' });
    expectNothingLeft();
    expect(JSON.stringify(store.journal())).not.toContain('secret');
    expect(store.repo('r1').lastFailure).toBe('OpenCode stopped');
  });

  it('is interrupted when the signal aborts mid-run', async () => {
    const marker = path.join(root, 'started');
    const r = runner([{ startedMarker: marker, sleepMs: 60_000 }]);
    const ac = new AbortController();
    const done = r.dream(repoArg(), opts(ac.signal));
    await vi.waitFor(() => expect(existsSync(marker)).toBe(true), {
      timeout: 10_000,
    });
    expect(r.running()).toMatchObject({
      repoId: 'r1',
      startedAt: NOW,
      step: 'reading',
    });
    ac.abort();
    expect(await done).toEqual({ outcome: 'interrupted', why: 'stopped' });
    expectNothingLeft();
    expect(store.journal()).toMatchObject([
      { outcome: 'interrupted', reason: 'stopped' },
    ]);
    expect(store.repo('r1').failures).toBe(0);
    expect(r.running()).toBeNull();
  });

  it('is interrupted at the limit, checked every 30 s', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const marker = path.join(root, 'started');
    const r = runner([{ startedMarker: marker, sleepMs: 60_000 }]);
    const done = r.dream(repoArg(), opts());
    await vi.waitFor(() => expect(existsSync(marker)).toBe(true), {
      timeout: 10_000,
    });
    await vi.advanceTimersByTimeAsync(30_000);
    limited = true;
    await vi.advanceTimersByTimeAsync(29_000);
    expect(r.running()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await done).toEqual({ outcome: 'interrupted', why: 'limit' });
    expectNothingLeft();
    expect(store.journal()).toMatchObject([{ outcome: 'limit' }]);
    // The next dream reads half as much.
    expect(store.repo('r1').overLimit).toBe(1);
    expect(store.repo('r1').covered).toEqual({});
  });

  it('runs from the local target branch when the fetch fails', async () => {
    rmSync(bare, { recursive: true, force: true });
    writeFileSync(path.join(repo, 'local.txt'), 'local\n');
    git(repo, 'add', 'local.txt');
    git(repo, 'commit', '-q', '-m', 'local only');
    const head = show(repo, 'rev-parse', 'HEAD');
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.baseSha).toBe(head);
  });

  it('does nothing, and logs nothing, without material', async () => {
    tasks = [];
    const before = show(repo, 'worktree', 'list', '--porcelain');
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    expect(out).toEqual({ outcome: 'nothing' });
    expect(show(repo, 'worktree', 'list', '--porcelain')).toBe(before);
    expect(fake!.calls()).toHaveLength(0);
    expect(store.journal()).toEqual([]);
    expect(existsSync(dreamsDir)).toBe(false);
  });

  it('refuses a second dream started in the same tick and leaves the first alone', async () => {
    const r = runner(twoProposals());
    const first = r.dream(repoArg(), opts());
    const second = r.dream(repoArg(), opts());
    expect(await second).toEqual({
      outcome: 'failed',
      reason: 'A dream is already running',
    });
    const out = await first;
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(dreamBranches()).toEqual([out.result.branch]);
    expect(existsSync(out.result.worktreePath)).toBe(true);
    expect(store.journal()).toHaveLength(1);
    expect(store.repo('r1').failures).toBe(0);
  });

  it('fails without touching a dream branch someone else made meanwhile', async () => {
    class Racing extends GitClient {
      override async worktreeAdd(
        cwd: string,
        o: Parameters<GitClient['worktreeAdd']>[1],
      ): Promise<string> {
        git(cwd, 'branch', o.branch);
        return super.worktreeAdd(cwd, o);
      }
    }
    const out = await runner(twoProposals(), { git: new Racing() }).dream(
      repoArg(),
      opts(),
    );
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'A dream of that name already exists',
    });
    expect(dreamBranches()).toEqual([`dream/${DATE}-1`]);
    expect(readdirSync(path.join(dreamsDir, 'r1'))).toEqual([]);
    expect(fake!.calls()).toHaveLength(0);
  });

  it('fails with a fixed reason when the target branch is not there', async () => {
    const out = await runner(twoProposals(), {
      baseBranch: async () => 'no-such-branch',
    }).dream(repoArg(), opts());
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'the target branch was not found',
    });
    expectNothingLeft();
    expect(store.journal()).toMatchObject([
      { dreamId: `${DATE}-0`, outcome: 'failed' },
    ]);
  });

  it('fails with the reason when the settings in the project cannot be read', async () => {
    const why = "Shellie could not read app's settings in the project. X.";
    const out = await runner(twoProposals(), {
      baseBranch: () => Promise.reject(new PageSettingsUnread(why)),
    }).dream(repoArg(), opts());
    expect(out).toEqual({ outcome: 'failed', reason: why });
    expect(fake!.calls()).toHaveLength(0);
    expectNothingLeft();
  });

  it('runs no repo hook: not when adding the worktree, reverting or committing', async () => {
    const markers = ['post-checkout', 'pre-commit', 'post-commit'].map(
      (name) => {
        const marker = path.join(root, `${name}.ran`);
        const file = path.join(repo, '.git', 'hooks', name);
        writeFileSync(file, `#!/bin/sh\ntouch '${marker}'\n`);
        chmodSync(file, 0o755);
        return marker;
      },
    );
    const runs = twoProposals();
    runs[0].edits!['src/app.ts'] = 'changed\n';
    const out = await runner(runs).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.reverted).toEqual(['src/app.ts']);
    expect(markers.filter((m) => existsSync(m))).toEqual([]);
  });

  it('passes core.longpaths=true to every git call that works in the dream worktree or deletes its branch', async () => {
    const spy = vi.spyOn(GitClient.prototype, 'run');
    const runs = twoProposals();
    runs[0].edits!['src/app.ts'] = 'changed\n';
    const out = await runner(runs).dream(repoArg(), opts());
    expect(out.outcome).toBe('proposed');
    // And one that removes what it made: its branch is deleted with the same settings.
    tasks = [task('t2')];
    const nothing = await runner([
      {
        sessionId: 'ses_p',
        edits: { '.apm/rules/x.md': 'X\n' },
        report: report(),
      },
    ]).dream({ ...repoArg() }, opts());
    expect(nothing.outcome).toBe('nothing');
    const calls = spy.mock.calls.map(([cwd, args]) => ({ cwd, args }));
    const roots = [dreamsDir, realpathSync(dreamsDir)];
    const inDreams = calls.filter((c) =>
      roots.some((d) => !path.relative(d, c.cwd).startsWith('..')),
    );
    expect(inDreams.length).toBeGreaterThan(5);
    const unattended = calls.filter((c) =>
      c.args.some((a) => a.startsWith('core.hooksPath=')),
    );
    for (const c of [...inDreams, ...unattended])
      expect(c.args, c.args.join(' ')).toContain('core.longpaths=true');
    expect(
      unattended.some(
        (c) => c.args.includes('branch') && c.args.includes('-D'),
      ),
    ).toBe(true);
  });

  it('reverts a write to an ignored path like any other outside change', async () => {
    writeFileSync(path.join(repo, '.gitignore'), '*.log\n');
    git(repo, 'add', '.gitignore');
    git(repo, 'commit', '-q', '-m', 'ignore logs');
    git(repo, 'push', '-q', 'origin', 'main');
    const runs = twoProposals();
    runs[0].edits!['src/debug.log'] = 'secret\n';
    const out = await runner(runs).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.reverted).toEqual(['src/debug.log']);
    expect(
      existsSync(path.join(out.result.worktreePath, 'src/debug.log')),
    ).toBe(false);
  });

  it('bases the dream on the fetched target when origin is ahead', async () => {
    const other = path.join(root, 'other');
    git(root, 'clone', '-q', bare, 'other');
    // Where git's default branch is not main, the bare's HEAD names no branch and the clone checks nothing out.
    git(other, 'checkout', '-q', 'main');
    git(other, 'config', 'user.email', 'o@x');
    git(other, 'config', 'user.name', 'O');
    writeFileSync(path.join(other, 'ahead.txt'), 'ahead\n');
    git(other, 'add', 'ahead.txt');
    git(other, 'commit', '-q', '-m', 'ahead');
    git(other, 'push', '-q', 'origin', 'main');
    const ahead = show(other, 'rev-parse', 'HEAD');
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.baseSha).toBe(ahead);
    expect(show(repo, 'rev-parse', 'main')).not.toBe(ahead);
  });

  it('blanks an inherited OPENCODE_PERMISSION and gives the check run no edits in the worktree', async () => {
    vi.stubEnv('OPENCODE_PERMISSION', '{"*":"allow"}');
    try {
      const out = await runner(twoProposals()).dream(repoArg(), opts());
      expect(out.outcome).toBe('proposed');
    } finally {
      vi.unstubAllEnvs();
    }
    const [propose, check] = fake!.calls();
    expect(propose.env.OPENCODE_PERMISSION).toBe('');
    expect(check.env.OPENCODE_PERMISSION).toBe('');
    const edit = (c: typeof propose) =>
      rulesIn(c.env.OPENCODE_CONFIG_CONTENT).edit;
    expect(edit(propose)['**']).toBe('allow');
    expect(edit(check)['**']).toBeUndefined();
  });

  it('writes the propose run’s changes to changes.diff in the data folder before the check run', async () => {
    let seen: string | null = null;
    let calls = 0;
    const r = runner(twoProposals(), {
      run: withSettings((cmd, o) => {
        calls += 1;
        if (calls === 2) {
          const file = path.join(path.dirname(o.cwd), 'data', 'changes.diff');
          seen = existsSync(file) ? readFileSync(file, 'utf8') : null;
        }
        return runWithInput(cmd, o);
      }),
    });
    const out = await r.dream(repoArg(), opts());
    // Outside the worktree: the read-only backstop does not count it, and nothing of it is committed.
    expect(out.outcome).toBe('proposed');
    expect(seen).toContain('+++ b/.apm/rules/a.md');
    expect(seen).toContain('+A');
    expect(seen).toContain('+++ b/.apm/rules/b.md');
    expect(fake!.calls()[1].input).toContain('changes.diff');
  });

  it('fails with git could not read the changes when writing changes.diff times out, and removes everything', async () => {
    const real = GitClient.prototype.run;
    vi.spyOn(GitClient.prototype, 'run').mockImplementation(function (
      this: GitClient,
      cwd,
      args,
      o,
    ) {
      if (args.includes('read-tree'))
        return Promise.reject(new Error('git read-tree timed out'));
      return real.call(this, cwd, args, o);
    });
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'git could not read the changes',
    });
    expect(fake!.calls()).toHaveLength(1);
    expectNothingLeft();
  });

  it('fails and removes everything when the check run changes a file', async () => {
    const runs = twoProposals();
    runs[1].edits = { '.apm/rules/a.md': 'rewritten by the check\n' };
    const out = await runner(runs).dream(repoArg(), opts());
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'The check run changed files',
    });
    expectNothingLeft();
    expect(store.repo('r1').covered).toEqual({});
  });

  it('fails as a dream when the sessions cannot be read', async () => {
    const out = await runner(twoProposals(), {
      sessionsOf: async () => {
        throw new Error('/home/me/secret path');
      },
    }).dream(repoArg(), opts());
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'The sessions could not be read',
    });
    expect(store.repo('r1').failures).toBe(1);
    expect(store.journal()).toMatchObject([
      {
        dreamId: `${DATE}-0`,
        outcome: 'failed',
        reason: 'The sessions could not be read',
      },
    ]);
    expect(existsSync(dreamsDir)).toBe(false);
  });

  it('keeps the journal entry and the marks when another store call fails', async () => {
    vi.spyOn(store, 'succeeded').mockRejectedValue(new Error('disk'));
    vi.spyOn(store, 'addSightings').mockRejectedValue(new Error('disk'));
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    expect(out.outcome).toBe('proposed');
    expect(store.journal()).toMatchObject([{ outcome: 'proposed' }]);
    expect(store.repo('r1').covered).toEqual({ t1: NOW - 4000 });
  });

  it('removes the dream and stores no marks when its result cannot be stored', async () => {
    vi.spyOn(store, 'setResult').mockRejectedValue(new Error('disk'));
    const out = await runner(twoProposals()).dream(repoArg(), opts());
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'The dream could not be saved',
    });
    expectNothingLeft();
    expect(store.repo('r1').covered).toEqual({});
    expect(store.journal()).toMatchObject([{ outcome: 'failed' }]);
  });

  /** A run that ignores its signal and settles only when told to. */
  function lateRun() {
    let settle: () => void = () => undefined;
    let started = false;
    const run = withSettings(
      (() =>
        new Promise<string>((_, reject) => {
          started = true;
          settle = () => reject(new Error('killed late'));
        })) as DreamRunnerDeps['run'],
    );
    return { run, started: () => started, settle: () => settle() };
  }

  it('waits for a stopped run to end before removing its folders', async () => {
    const late = lateRun();
    const r = runner([], { run: late.run });
    const ac = new AbortController();
    const done = r.dream(repoArg(), opts(ac.signal));
    // The dream makes a worktree before its run starts: on a slow machine that takes more than waitFor's 1 s.
    await vi.waitFor(() => expect(late.started()).toBe(true), {
      timeout: 15_000,
    });
    ac.abort();
    await new Promise((res) => setTimeout(res, 300));
    expect(readdirSync(path.join(dreamsDir, 'r1'))).toEqual([`${DATE}-1`]);
    late.settle();
    expect(await done).toEqual({ outcome: 'interrupted', why: 'stopped' });
    expectNothingLeft();
  });

  it('removes the folders after 10 s when a stopped run never ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const late = lateRun();
    const r = runner([], { run: late.run });
    const ac = new AbortController();
    const done = r.dream(repoArg(), opts(ac.signal));
    // The dream makes a worktree before its run starts: on a slow machine that takes more than waitFor's 1 s.
    await vi.waitFor(() => expect(late.started()).toBe(true), {
      timeout: 15_000,
    });
    ac.abort();
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
    await vi.advanceTimersByTimeAsync(9_000);
    expect(readdirSync(path.join(dreamsDir, 'r1'))).toEqual([`${DATE}-1`]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await done).toEqual({ outcome: 'interrupted', why: 'stopped' });
    expectNothingLeft();
  });
});

describe('new rules', () => {
  const PAGE = 'wiki/way-money-is-shown.md';
  const way = (page = PAGE): RuleWay => ({
    page,
    title: 'Money is shown',
    when: 'money is shown',
    steps: [{ do: 'Use the helper.', needs: '', outside: false }],
    ends: '',
    changed: null,
  });
  const FILE = '.apm/rules/money.md';
  const fresh = (over: Record<string, unknown> = {}) => ({
    ...proposal('Money goes through the helper', FILE),
    kind: 'new-rule',
    evidence: [],
    way: PAGE,
    ...over,
  });
  const dream = (
    p: Record<string, unknown>,
    text = `Use the helper.\n\nFrom the project's brain: ${PAGE}\n`,
    over: Partial<DreamRunnerDeps> = {},
  ) =>
    runner(
      [
        { sessionId: 'ses_p', edits: { [FILE]: text }, report: report(p) },
        { sessionId: 'ses_c', verdicts: ['pass'] },
      ],
      { pinnedWays: async () => [way()], ...over },
    ).dream(repoArg(), opts());

  it('is made from a pinned way, without a quote, and says which', async () => {
    const out = await dream(fresh());
    expect(out).toMatchObject({
      outcome: 'proposed',
      result: {
        proposals: [
          { kind: 'new-rule', way: { page: PAGE, title: 'Money is shown' } },
        ],
      },
    });
    const { dataDir } = store.repo('r1').result!;
    expect(readFileSync(path.join(dataDir, 'ways.md'), 'utf8')).toContain(
      `## ${PAGE}\n\nWhen money is shown:\n\n1. Use the helper.`,
    );
    // From when its words are: what is changed after is told from it.
    expect(readFileSync(path.join(dataDir, 'ways.md'), 'utf8')).toMatch(
      new RegExp(
        `The last line of its file: From the project's brain: ${PAGE}, as of \\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z\\n`,
      ),
    );
    expect(store.repo('r1').ruledWays).toEqual([PAGE]);
  });

  it.each([
    [
      'no way, only a quote',
      { way: undefined, evidence: proposal('x', FILE).evidence },
    ],
    ['a way it was not given', { way: 'wiki/way-other.md' }],
    // Called a correction, but the repo has no such file.
    [
      'a quote for a file that is new',
      {
        way: undefined,
        kind: 'changed-rule',
        evidence: proposal('x', FILE).evidence,
      },
    ],
  ])('is not made from %s', async (_what, over) => {
    expect((await dream(fresh(over))).outcome).toBe('nothing');
    expect(store.repo('r1').ruledWays).toEqual([]);
  });

  it('is not kept when its file does not point back at the way', async () => {
    expect((await dream(fresh(), 'Use the helper.\n')).outcome).toBe('nothing');
  });

  it('is asked once per way, and not for a way a rule here names', async () => {
    writeFileSync(
      path.join(repo, '.apm', 'rules', 'there.md'),
      `x\n\nFrom the project's brain: wiki/way-there.md\n`,
    );
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'a rule from a way');
    git(repo, 'push', '-q', 'origin', 'main');
    const pinned = async () => [way(), way('wiki/way-there.md')];
    const out = await dream(fresh(), undefined, { pinnedWays: pinned });
    expect(out.outcome).toBe('proposed');
    const ways = path.join(store.repo('r1').result!.dataDir, 'ways.md');
    expect(readFileSync(ways, 'utf8')).not.toContain('wiki/way-there.md');
    // Left out by the person: the next dream is not given it again.
    await store.setResult('r1', null);
    expect(store.repo('r1').ruledWays).toEqual([PAGE]);
    tasks = [task('t2')];
    fake?.dispose();
    expect(
      (await dream(fresh(), undefined, { pinnedWays: pinned })).outcome,
    ).toBe('nothing');
    expect(fake!.calls()[0].input).toContain('Propose nothing new');
  });

  // Four whole dreams.
  it(
    'is given again when a person said it is right beside a rule here, once per rule',
    { timeout: 60_000 },
    async () => {
      await store.setResult('r1', null);
      const chosen = (rule: string, file = '.apm/rules/x.md') => ({
        pinnedWays: async () => [{ ...way(), against: [{ file, rule }] }],
      });
      const again = async (over: Partial<DreamRunnerDeps>) => {
        tasks = [task(`t-chosen-${Math.random()}`)];
        fake?.dispose();
        const out = await dream(fresh(), undefined, over);
        await store.setResult('r1', null);
        return out.outcome;
      };
      expect(await again({})).toBe('proposed');
      expect(await again(chosen('f00d'))).toBe('proposed');
      expect(await again(chosen('f00d'))).toBe('nothing');
      // A file it may not change.
      expect(await again(chosen('beef', 'CLAUDE.md'))).toBe('nothing');
    },
  );

  describe('of a way that changed after its rule', () => {
    const RULE = '.apm/rules/there.md';
    const THERE = 'wiki/way-there.md';
    const text = (words: string, asOf = '') =>
      `${words}\n\nFrom the project's brain: ${THERE}${asOf}\n`;
    const commitRule = (at: string, asOf = '') => {
      writeFileSync(path.join(repo, ...RULE.split('/')), text('Old.', asOf));
      // It only mentions the way: not its rule, though it comes first.
      writeFileSync(
        path.join(repo, '.apm', 'rules', 'about.md'),
        `Unlike ${THERE}, do not.\n`,
      );
      git(repo, 'add', '.');
      execFileSync('git', ['commit', '-q', '-m', 'a rule from a way'], {
        cwd: repo,
        env: { ...process.env, GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at },
      });
      git(repo, 'push', '-q', 'origin', 'main');
    };
    let asked = 0;
    const ask = (changed: string) => {
      // A task that was read is not read again: each dream has one of its own.
      tasks = [task(`t-ask-${(asked += 1)}`)];
      fake?.dispose();
      return runner(
        [
          {
            sessionId: 'ses_p',
            edits: { [RULE]: text('New.') },
            report: report({
              ...proposal('The helper has a new name', RULE),
              kind: 'changed-rule',
              evidence: [],
              way: THERE,
            }),
          },
          { sessionId: 'ses_c', verdicts: ['pass'] },
        ],
        { pinnedWays: async () => [{ ...way(THERE), changed }] },
      ).dream(repoArg(), opts());
    };

    it('changes the file, without a quote, and once for each change', async () => {
      commitRule('2026-12-20T10:00:00Z');
      const changed = '2026-12-21T10:00:00.000Z';
      expect(await ask(changed)).toMatchObject({
        outcome: 'proposed',
        result: { proposals: [{ kind: 'changed-rule', way: { page: THERE } }] },
      });
      const { dataDir } = store.repo('r1').result!;
      expect(readFileSync(path.join(dataDir, 'ways.md'), 'utf8')).toContain(
        `## ${THERE}\n\nIt is a rule here already, in \`${RULE}\`. The way changed since: bring that file in line with it.\n\nWhen money is shown:`,
      );
      expect(store.repo('r1').ruledChanges).toEqual({ [THERE]: changed });
      // Left out: only another change brings it back.
      await store.setResult('r1', null);
      expect((await ask(changed)).outcome).toBe('nothing');
      expect((await ask('2026-12-22T10:00:00.000Z')).outcome).toBe('proposed');
    });

    it('sees it also when the rule was merged later, by what the rule says', async () => {
      commitRule('2026-12-23T10:00:00Z', ', as of 2026-12-20T10:00:00.000Z');
      expect((await ask('2026-12-21T10:00:00.000Z')).outcome).toBe('proposed');
    });

    it('sees it with git settings that change what grep prints', async () => {
      commitRule('2026-12-20T10:00:00Z');
      git(repo, 'config', 'grep.lineNumber', 'true');
      git(repo, 'config', 'grep.column', 'true');
      git(repo, 'config', 'color.ui', 'always');
      expect((await ask('2026-12-21T10:00:00.000Z')).outcome).toBe('proposed');
      const { dataDir } = store.repo('r1').result!;
      expect(readFileSync(path.join(dataDir, 'ways.md'), 'utf8')).toContain(
        `It is a rule here already, in \`${RULE}\`.`,
      );
    });

    it('leaves a rule alone that is newer than the way', async () => {
      commitRule('2026-12-20T10:00:00Z');
      expect((await ask('2026-12-19T10:00:00.000Z')).outcome).toBe('nothing');
    });
  });

  it('goes on without ways when the brain cannot be read', async () => {
    const out = await runner(twoProposals(), {
      pinnedWays: () => Promise.reject(new Error('away')),
    }).dream(repoArg(), opts());
    expect(out.outcome).toBe('proposed');
  });
});

/** What is outside the repository and the brain, with the links of a commit that lead there. */
function outsideOf(home: string, at: string) {
  const dir = path.join(root, 'outside');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'mine.md');
  writeFileSync(file, 'mine\n');
  const links = {
    edited: `${at}/edited.md`,
    still: `${at}/still.md`,
    folder: `${at}/folder`,
  };
  commitLink(home, links.edited, file);
  commitLink(home, links.still, file);
  commitLink(home, links.folder, dir);
  // A dream starts from what the remote has.
  if (home === repo) git(repo, 'push', '-q', 'origin', 'main');
  return {
    links,
    dir,
    file,
    asItWas: () => {
      expect(readFileSync(file, 'utf8')).toBe('mine\n');
      expect(readdirSync(dir)).toEqual(['mine.md']);
    },
  };
}
/** How a commit keeps `at`: its kind, and its text. */
const keptAs = (home: string, rev: string, at: string) => [
  git(home, 'ls-tree', rev, '--', at).split(' ')[0],
  git(home, 'cat-file', 'blob', `${rev}:${at}`),
];

describe('a link the repository holds', () => {
  it('that a dream changed is put back and named: what it leads to stays as it is, and so does the link', async () => {
    const out = outsideOf(repo, '.apm/rules');
    const { edited, still, folder } = out.links;
    const done = await runner([
      {
        sessionId: 'ses_p',
        edits: {
          [edited]: 'old\n\nA rule of two kilobytes.\n',
          '.apm/rules/a.md': 'A\n',
        },
        report: report(
          proposal('Rule A', edited),
          proposal('Rule B', '.apm/rules/a.md'),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass'] },
    ]).dream(repoArg(), opts());
    expect(done.outcome).toBe('proposed');
    out.asItWas();
    const r = store.repo('r1').result!;
    for (const at of [edited, still, folder])
      expect(lstatSync(path.join(r.worktreePath, at)).isFile()).toBe(true);
    expect(r.proposals.map((p) => p.files)).toEqual([['.apm/rules/a.md']]);
    expect(r.reverted).toEqual([]);
    expect(r.links).toEqual([{ path: edited }]);
    expect(keptAs(repo, r.branch, edited)).toEqual(['120000', out.file]);
    expect(keptAs(repo, r.branch, still)).toEqual(['120000', out.file]);
    expect(keptAs(repo, r.branch, folder)).toEqual(['120000', out.dir]);
    expect(
      git(r.worktreePath, '-c', 'core.symlinks=false', 'status', '-s'),
    ).toBe('');
  });

  it('that a dream made a folder of is put back as a whole and named once, also outside the allowed folders', async () => {
    const out = outsideOf(repo, '.apm/rules');
    commitLink(repo, 'src/linked', out.dir);
    git(repo, 'push', '-q', 'origin', 'main');
    const done = await runner(
      [
        {
          sessionId: 'ses_p',
          edits: { '.apm/rules/a.md': 'A\n' },
          report: report(proposal('Rule A', '.apm/rules/a.md')),
        },
        { sessionId: 'ses_c', verdicts: ['pass'] },
      ],
      {
        run: async (cmd, o) => {
          for (const at of [out.links.folder, 'src/linked']) {
            rmSync(path.join(o.cwd, at), { force: true, recursive: true });
            mkdirSync(path.join(o.cwd, at, 'deep'), { recursive: true });
            writeFileSync(path.join(o.cwd, at, 'deep', 'x.md'), 'x\n');
          }
          return runWithInput(cmd, o);
        },
      },
    ).dream(repoArg(), opts());
    expect(done.outcome).toBe('proposed');
    const r = store.repo('r1').result!;
    expect(r.links).toEqual([
      { path: out.links.folder },
      { path: 'src/linked' },
    ]);
    expect(r.reverted).toEqual([]);
    expect(keptAs(repo, r.branch, 'src/linked')).toEqual(['120000', out.dir]);
    expect(
      git(r.worktreePath, '-c', 'core.symlinks=false', 'status', '-s'),
    ).toBe('');
    out.asItWas();
  });

  it('is named in the journal when changing it is all the dream did', async () => {
    const { edited } = outsideOf(repo, '.apm/rules').links;
    const done = await runner([
      {
        sessionId: 'ses_p',
        edits: { [edited]: 'x\n' },
        report: report(proposal('Rule A', edited)),
      },
      { sessionId: 'ses_c', verdicts: ['pass'] },
    ]).dream(repoArg(), opts());
    expect(done.outcome).toBe('nothing');
    expect(store.journal()[0]).toMatchObject({
      outcome: 'nothing',
      reason: `Links it changed were put back: ${edited}. A dream changes the file a link leads to, never the link.`,
    });
  });

  /** What the run does beside a good change, given the worktree, a link in it and a folder outside. */
  const made = (at: string, to: string) => {
    rmSync(at, { recursive: true, force: true });
    // A junction needs no rights on Windows; elsewhere the kind is ignored.
    symlinkSync(to, at, 'junction');
  };
  const STILL = '.apm/rules/still.md';
  it.each<
    [string, (at: (rel: string) => string, dir: string) => void, object[]]
  >([
    ['deleted', (at) => rmSync(at(STILL)), [{ path: STILL }]],
    [
      'renamed',
      (at) => renameSync(at(STILL), at('.apm/rules/moved.md')),
      [{ path: STILL }],
    ],
    [
      'replaced by a file',
      (at) => {
        rmSync(at(STILL));
        writeFileSync(at(STILL), 'a page\n');
      },
      [{ path: STILL }],
    ],
    [
      'replaced by a folder',
      (at) => {
        rmSync(at(STILL));
        mkdirSync(at(STILL));
        writeFileSync(at(`${STILL}/x.md`), 'x\n');
      },
      [{ path: STILL }],
    ],
    [
      'made of a file',
      (at, dir) => made(at('.apm/rules/b.md'), dir),
      [{ path: '.apm/rules/b.md', made: true }],
    ],
    [
      'made of a folder',
      (at, dir) => made(at('src'), dir),
      [{ path: 'src', made: true }],
    ],
    [
      'made anew',
      (at, dir) => made(at('.apm/rules/new'), dir),
      [{ path: '.apm/rules/new', made: true }],
    ],
  ])(
    '%s: undone and named, and a good change beside it is kept',
    async (_how, change, links) => {
      const out = outsideOf(repo, '.apm/rules');
      let first = true;
      const done = await runner(
        [
          {
            sessionId: 'ses_p',
            edits: { '.apm/rules/a.md': 'A\n' },
            report: report(proposal('Rule A', '.apm/rules/a.md')),
          },
          { sessionId: 'ses_c', verdicts: ['pass'] },
        ],
        {
          run: async (cmd, o) => {
            if (first) change((rel) => path.join(o.cwd, rel), out.dir);
            first = false;
            return runWithInput(cmd, o);
          },
        },
      ).dream(repoArg(), opts());
      expect(done.outcome).toBe('proposed');
      const r = store.repo('r1').result!;
      expect(r.links).toEqual(links);
      expect(r.proposals.map((p) => p.files)).toEqual([['.apm/rules/a.md']]);
      expect(git(repo, 'diff', '--name-only', r.baseSha, r.branch).trim()).toBe(
        '.apm/rules/a.md',
      );
      expect(
        git(r.worktreePath, '-c', 'core.symlinks=false', 'status', '-s'),
      ).toBe('');
      expect(
        readFileSync(path.join(r.worktreePath, 'src/app.ts'), 'utf8'),
      ).toBe('base\n');
      out.asItWas();
    },
  );

  describe('as a folder a dream may change', () => {
    const allow = (...folders: string[]) => ({
      opts: { ...opts(), folders },
      over: { folders: () => folders },
    });
    beforeEach(() => {
      commitLink(repo, 'linked', '.apm/rules');
      commitLink(repo, 'away', '../elsewhere');
      git(repo, 'push', '-q', 'origin', 'main');
    });

    it('is left out, and the words come with the result', async () => {
      const a = allow('linked', '.apm');
      const done = await runner(twoProposals(), a.over).dream(
        repoArg(),
        a.opts,
      );
      expect(done.outcome).toBe('proposed');
      expect(store.repo('r1').result!.linkedFolders).toEqual([
        { folder: 'linked', to: '.apm/rules', allowed: true },
      ]);
      expect(fake!.calls()[0].input).toContain(
        'may also be a single file): .apm\n',
      );
    });

    it('comes with a dream that had nothing to propose', async () => {
      const a = allow('linked', '.apm');
      await runner([{ sessionId: 'ses_p', report: report() }], a.over).dream(
        repoArg(),
        a.opts,
      );
      expect(store.journal()[0]).toMatchObject({
        outcome: 'nothing',
        reason:
          'linked is a link to .apm/rules, which is allowed already. Remove linked.',
      });
    });

    it('is the reason that no dream starts when it is all there is', async () => {
      const a = allow('linked', 'away');
      const done = await runner(twoProposals(), a.over).dream(
        repoArg(),
        a.opts,
      );
      expect(done).toEqual({
        outcome: 'failed',
        reason:
          'linked is a link to .apm/rules. Allow .apm/rules instead. away is a link to a place that a dream may not change. Choose another folder.',
      });
      expect(fake!.calls()).toEqual([]);
      expectNothingLeft();
    });
  });
});

describe('DreamRunner with a brain', () => {
  const MERGE = 'f'.repeat(40);
  const COMMIT = `c0ffee${'1'.repeat(34)}`;
  const NOTE = `sources/${DATE}-dream-repo-${DATE}-1.md`;
  let brain: string;
  let brainHead: string;
  let pick: {
    merged: Record<string, string>;
    brain: boolean;
    catchUp: boolean;
  };

  beforeEach(async () => {
    brain = path.join(root, 'brain');
    await scaffoldBrain(new GitClient(), brain, 'Portal');
    // As on a Windows runner: the brain's own git calls must not turn its pages into CRLF.
    git(brain, 'config', 'core.autocrlf', 'true');
    brainHead = show(brain, 'rev-parse', 'HEAD');
    pick = { merged: {}, brain: true, catchUp: false };
    tasks = [{ ...task('t1'), merge: { mergeSha: MERGE, range: 'a..b' } }];
    codes[MERGE] = {
      mergeSha: MERGE,
      commits: [
        { sha: COMMIT, subject: 'Round invoices per line', date: DATE },
      ],
      stat: '',
      diff: '',
    };
  });

  const withBrain = (runs: FakeRun[], over: Partial<DreamRunnerDeps> = {}) =>
    runner(runs, {
      brainOf: () => ({ id: 'b1', dir: brain, name: 'Portal' }),
      pickOptions: () => pick,
      ...over,
    });

  /** The brain's dream branches, and how many worktrees it has. */
  const brainLeft = () => ({
    branches: dreamBranches(brain),
    worktrees: git(brain, 'worktree', 'list', '--porcelain')
      .split('\n')
      .filter((l) => l.startsWith('worktree ')).length,
  });

  const page = (
    title: string,
    file: string,
    evidence: Record<string, unknown>[] = [
      { task: 't1', date: '2026-11-19', quote: 'use the helper' },
    ],
  ): Record<string, unknown> => ({
    kind: 'new-page',
    title,
    why: `Because ${title}.`,
    evidence,
    files: [file],
  });

  const PAGE = `---\ntitle: Billing\nsources: [x, ${NOTE}]\n---\n\nInvoices are rounded per line.\n`;

  it.each(Object.entries(TOUCHES))(
    'a run that changed git’s own files in the brain’s worktree ends the dream before git runs there: %s',
    async (_name, touch) => {
      const at = path.join(
        realpathSync(root),
        'userdata',
        'dreams',
        'r1',
        `${DATE}-1`,
        'brain',
      );
      const seen = gitInTouched(() => [at]);
      const out = await withBrain(twoProposals(), {
        run: async (cmd, o) => {
          const said = await runWithInput(cmd, o);
          touch(at);
          return said;
        },
      }).dream(repoArg(), opts());
      expect(out).toMatchObject({
        outcome: 'failed',
        reason: 'The run changed git’s own files, so nothing of it was kept',
      });
      expect(seen).toEqual([]);
      expectNothingLeft();
      expect(brainLeft()).toEqual({ branches: [], worktrees: 1 });
    },
  );

  it('a link the brain holds is put back when a dream changed it, and named with what else was put back there', async () => {
    const out = outsideOf(brain, 'wiki');
    const { edited, still } = out.links;
    const r = await withBrain([
      {
        sessionId: 'ses_p',
        edits: {
          [`../brain/${edited}`]: PAGE,
          '../brain/index.md': 'mine\n',
          '../brain/wiki/billing.md': PAGE,
        },
        report: report(
          page('Linked', edited),
          page('Billing', 'wiki/billing.md'),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass'] },
    ]).dream(repoArg(), opts());
    expect(r.outcome).toBe('proposed');
    out.asItWas();
    const result = store.repo('r1').result!;
    expect(result.proposals.map((p) => p.files)).toEqual([['wiki/billing.md']]);
    expect(result).toMatchObject({
      reverted: [],
      links: [{ path: edited, brain: true }],
      brainReverted: ['index.md'],
    });
    const { branch, worktreePath } = result.brain!;
    expect(lstatSync(path.join(worktreePath, still)).isFile()).toBe(true);
    expect(keptAs(brain, branch, still)).toEqual(['120000', out.file]);
    expect(keptAs(brain, branch, edited)).toEqual(['120000', out.file]);
  });

  it('proposes a brain page and commits it on the brain dream branch', async () => {
    let diff: string | null = null;
    let calls = 0;
    const r = withBrain(
      [
        {
          sessionId: 'ses_p',
          edits: {
            '.apm/rules/a.md': 'A\n',
            '../brain/wiki/billing.md': PAGE,
          },
          report: report(
            proposal('Rule A', '.apm/rules/a.md'),
            page('Billing page', 'wiki/billing.md'),
          ),
        },
        { sessionId: 'ses_c', verdicts: ['pass', 'pass'] },
      ],
      {
        run: withSettings((cmd, o) => {
          calls += 1;
          if (calls === 2) {
            const file = path.join(
              path.dirname(o.cwd),
              'data',
              'brain-changes.diff',
            );
            diff = existsSync(file) ? readFileSync(file, 'utf8') : null;
          }
          return runWithInput(cmd, o);
        }),
      },
    );
    const out = await r.dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    const { result } = out;
    expect(result.brain).toEqual({
      brainId: 'b1',
      brainName: 'Portal',
      worktreePath: realpathSync(
        path.join(dreamsDir, 'r1', result.id, 'brain'),
      ),
      branch: `dream/${DATE}-1`,
      baseSha: brainHead,
      note: NOTE,
      done: null,
    });
    expect(result.proposals.map((p) => [p.id, p.target, p.kind])).toEqual([
      ['p1', 'repo', 'changed-rule'],
      ['p2', 'brain', 'new-page'],
    ]);
    const commits = show(
      brain,
      'rev-list',
      `${brainHead}..dream/${DATE}-1`,
    ).split('\n');
    expect(commits).toEqual([result.proposals[1].commit]);
    expect(show(brain, 'log', '-1', '--format=%s%n%b', commits[0])).toBe(
      'Brain: dream: Billing page\nProposed by a Shellie dream. Review before merging.',
    );
    expect(show(brain, 'show', '--name-only', '--format=', commits[0])).toBe(
      'wiki/billing.md',
    );
    // The brain's own checkout did not move.
    expect(show(brain, 'rev-parse', 'HEAD')).toBe(brainHead);
    expect(show(brain, 'status', '--porcelain')).toBe('');
    expect(diff).toContain('+++ b/wiki/billing.md');
    const [propose, check] = fake!.calls();
    expect(propose.input).toContain(NOTE);
    expect(propose.input).toContain(`${result.brain!.worktreePath}/SCHEMA.md`);
    expect(check.input).toContain('brain-changes.diff');
    expect(store.journal()).toMatchObject([{ proposals: 2 }]);
  });

  it('reverts an index.md the dream wrote in the brain', async () => {
    const index = readFileSync(path.join(brain, 'index.md'), 'utf8');
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: {
          '../brain/wiki/billing.md': PAGE,
          '../brain/index.md': 'rewritten\n',
          '../brain/sources/made-up.md': 'made up\n',
        },
        report: report({
          ...page('Billing page', 'wiki/billing.md'),
          files: ['wiki/billing.md', 'index.md'],
        }),
      },
      { sessionId: 'ses_c', verdicts: ['pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    const wt = out.result.brain!.worktreePath;
    expect(readFileSync(path.join(wt, 'index.md'), 'utf8')).toBe(index);
    expect(existsSync(path.join(wt, 'sources', 'made-up.md'))).toBe(false);
    expect(show(wt, 'status', '--porcelain')).toBe('');
    expect(out.result.proposals[0].files).toEqual(['wiki/billing.md']);
    expect(
      show(brain, 'show', '--name-only', '--format=', out.result.brain!.branch),
    ).toBe('wiki/billing.md');
  });

  it('keeps a brain proposal resting only on a merged commit', async () => {
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: { '../brain/wiki/billing.md': PAGE },
        report: report(
          page('Billing page', 'wiki/billing.md', [
            {
              task: 't1',
              date: '2026-11-19',
              quote: '',
              commit: COMMIT.slice(0, 10),
            },
          ]),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals[0].evidence).toEqual([
      {
        taskId: 't1',
        label: 'Label t1',
        date: '2026-11-19',
        quote: '',
        who: 'commit',
        commit: { sha: COMMIT, subject: 'Round invoices per line' },
      },
    ]);
    // The merge it read is stored: the next dream does not read it again.
    expect(store.repo('r1').merged).toEqual({ t1: MERGE });
  });

  it('keeps a developer quote that comes with a commit: a rule still rests on it', async () => {
    const both = {
      task: 't1',
      date: '2026-11-19',
      quote: 'use the helper',
      commit: COMMIT,
    };
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: { '.apm/rules/a.md': 'A\n' },
        report: report({
          ...proposal('Rule A', '.apm/rules/a.md'),
          evidence: [both],
        }),
      },
      { sessionId: 'ses_c', verdicts: ['pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => p.title)).toEqual(['Rule A']);
    expect(out.result.proposals[0].evidence).toEqual([
      {
        taskId: 't1',
        label: 'Label t1',
        date: '2026-11-19',
        quote: 'use the helper',
        who: 'you',
        commit: { sha: COMMIT, subject: 'Round invoices per line' },
      },
    ]);
  });

  it('drops a brain proposal resting only on an agent quote', async () => {
    tasks = [
      {
        ...tasks[0],
        sessions: [
          [
            { who: 'Developer', text: 'use the helper', at: NOW - 5000 },
            {
              who: 'Claude',
              text: 'Invoices are rounded per line now',
              at: NOW - 4000,
            },
          ],
        ],
      },
    ];
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: { '../brain/wiki/billing.md': PAGE },
        report: report(
          page('Billing page', 'wiki/billing.md', [
            {
              task: 't1',
              date: '2026-11-19',
              quote: 'Invoices are rounded per line now',
            },
            {
              task: 't1',
              date: '2026-11-19',
              quote: '',
              commit: 'b'.repeat(40),
            },
          ]),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass'] },
    ]).dream(repoArg(), opts());
    expect(out.outcome).toBe('nothing');
    expect(store.journal()).toMatchObject([
      { outcome: 'nothing', removedByCheck: 1 },
    ]);
    expect(brainLeft()).toEqual({ branches: [], worktrees: 1 });
  });

  it('drops a brain proposal whose page does not cite the dream note', async () => {
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: {
          '../brain/wiki/billing.md': PAGE,
          '../brain/wiki/uncited.md':
            '---\ntitle: Uncited\nsources: [sources/other.md]\n---\n\nX\n',
          '../brain/wiki/bare.md': '# Bare\n\nNo frontmatter.\n',
        },
        report: report(
          page('Billing page', 'wiki/billing.md'),
          page('Uncited page', 'wiki/uncited.md'),
          page('Bare page', 'wiki/bare.md'),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass', 'pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => p.title)).toEqual(['Billing page']);
    expect(out.result.removedByCheck).toBe(2);
    const wt = out.result.brain!.worktreePath;
    expect(existsSync(path.join(wt, 'wiki', 'uncited.md'))).toBe(false);
  });

  it('drops a brain proposal whose page holds a secret', async () => {
    const token = `ghp_${'A1b2C3d4E5'.repeat(4)}`;
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: {
          '.apm/rules/a.md': 'A\n',
          '../brain/wiki/billing.md': `${PAGE}\nThe token is ${token}\n`,
          '../brain/wiki/clean.md': PAGE,
        },
        report: report(
          proposal('Rule A', '.apm/rules/a.md'),
          page('Billing page', 'wiki/billing.md'),
          page('Clean page', 'wiki/clean.md'),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass', 'pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => p.title)).toEqual([
      'Rule A',
      'Clean page',
    ]);
    expect(out.result.removedByCheck).toBe(1);
    const wt = out.result.brain!.worktreePath;
    expect(existsSync(path.join(wt, 'wiki', 'billing.md'))).toBe(false);
    expect(JSON.stringify(store.journal())).not.toContain(token);
    expect(JSON.stringify(store.repo('r1'))).not.toContain(token);
  });

  it('stores a conflict proposal with no commit', async () => {
    const conflict = {
      page: 'wiki/billing.md',
      question: 'Are invoices rounded per line or in total?',
      claims: {
        a: {
          page: 'wiki/billing.md',
          quote: 'Rounded in total',
          source: 'sources/sow.md',
          date: '2026-10-01',
        },
        b: {
          page: 'wiki/billing.md',
          quote: 'Rounded per line',
          source: 't1',
          date: '2026-11-19',
        },
      },
      suggestion: null,
    };
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        report: report({
          kind: 'conflict',
          title: 'Rounding differs from the SOW',
          why: 'The code rounds per line.',
          evidence: [
            { task: 't1', date: '2026-11-19', quote: '', commit: COMMIT },
          ],
          files: [],
          conflict,
        }),
      },
      { sessionId: 'ses_c', verdicts: ['pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals).toMatchObject([
      {
        id: 'p1',
        kind: 'conflict',
        target: 'brain',
        commit: '',
        files: [],
        conflict: { page: 'wiki/billing.md', question: conflict.question },
      },
    ]);
    expect(out.result.brain).not.toBeNull();
    expect(show(brain, 'rev-parse', out.result.brain!.branch)).toBe(brainHead);
  });

  it('keeps a conflict whose claim b names a repo file, and drops only a misshapen proposal', async () => {
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: { '.apm/rules/a.md': 'A\n' },
        report: report(
          proposal('Rule A', '.apm/rules/a.md'),
          {
            kind: 'conflict',
            title: 'Rounding differs from the SOW',
            why: 'The code rounds per line.',
            evidence: [
              // As a model may write it: upper case.
              {
                task: 't1',
                date: '2026-11-19',
                quote: '',
                commit: COMMIT.toUpperCase(),
              },
            ],
            files: [],
            conflict: {
              page: 'wiki/billing.md',
              question: 'Are invoices rounded per line or in total?',
              claims: {
                a: {
                  page: 'wiki/billing.md',
                  quote: 'Rounded in total',
                  source: 'sources/sow.md',
                  date: null,
                },
                b: {
                  page: 'src/billing.ts',
                  quote: 'Rounded per line',
                  source: 't1',
                  date: null,
                },
              },
              suggestion: null,
            },
          },
          { ...proposal('Odd one', '.apm/rules/a.md'), kind: 'new-thing' },
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass', 'pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(JSON.stringify(out));
    expect(out.result.proposals.map((p) => [p.title, p.target])).toEqual([
      ['Rule A', 'repo'],
      ['Rounding differs from the SOW', 'brain'],
    ]);
    expect(out.result.proposals[1].conflict?.claims.b.page).toBe(
      'src/billing.ts',
    );
    expect(out.result.proposals[1].evidence[0].who).toBe('commit');
    expect(out.result.removedByCheck).toBe(1);
  });

  it('drops a conflict whose text holds a secret', async () => {
    const token = `ghp_${'A1b2C3d4E5'.repeat(4)}`;
    const claim = (quote: string) => ({
      page: 'wiki/billing.md',
      quote,
      source: null,
      date: null,
    });
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: { '.apm/rules/a.md': 'A\n' },
        report: report(proposal('Rule A', '.apm/rules/a.md'), {
          kind: 'conflict',
          title: 'Token differs',
          why: 'W',
          evidence: [
            { task: 't1', date: '2026-11-19', quote: '', commit: COMMIT },
          ],
          files: [],
          conflict: {
            page: 'wiki/billing.md',
            question: 'Which token?',
            claims: { a: claim('the old one'), b: claim(`now ${token}`) },
            suggestion: null,
          },
        }),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => p.title)).toEqual(['Rule A']);
    expect(out.result.removedByCheck).toBe(1);
    expect(JSON.stringify(store.repo('r1'))).not.toContain(token);
  });

  it('a brain-only catch-up makes no repo proposal and sets brainSince', async () => {
    pick = { merged: {}, brain: true, catchUp: true };
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: {
          '.apm/rules/a.md': 'A\n',
          '../brain/wiki/billing.md': PAGE,
        },
        report: report(
          proposal('Rule A', '.apm/rules/a.md'),
          page('Billing page', 'wiki/billing.md'),
        ),
      },
      { sessionId: 'ses_c', verdicts: ['pass', 'pass'] },
    ]).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.proposals.map((p) => [p.id, p.target])).toEqual([
      ['p1', 'brain'],
    ]);
    expect(out.result.reverted).toEqual(['.apm/rules/a.md']);
    expect(
      show(repo, 'rev-list', '--count', `main..${out.result.branch}`),
    ).toBe('0');
    expect(fake!.calls()[0].input).toContain('for the brain only');
    const state = store.repo('r1');
    expect(state.brainSince).toBe(new Date(NOW).toISOString());
    // The rules side was not read: its turns stay material for a later dream.
    expect(state.covered).toEqual({});
    expect(state.merged).toEqual({ t1: MERGE });
  });

  it('reads the code of the picked tasks only, and writes their code files', async () => {
    tasks = Array.from({ length: 25 }, (_, i) => ({
      ...task(`t${i}`),
      merge: { mergeSha: `m${i}`, range: `b${i}..m${i}` },
    }));
    for (let i = 0; i < 25; i++)
      codes[`m${i}`] = {
        mergeSha: `m${i}`,
        commits: [{ sha: `c${i}`, subject: `Work ${i}`, date: DATE }],
        stat: ` f${i}.ts | 1 +`,
        diff: `+line ${i}\n`,
      };
    const read: string[] = [];
    const out = await withBrain(twoProposals(), {
      readCode: async (_p, _c, merge) => {
        read.push(merge.range);
        return codes[merge.mergeSha];
      },
    }).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(read).toHaveLength(20);
    const files = readdirSync(path.join(out.result.dataDir, 'tasks')).filter(
      (f) => f.endsWith('.code.md'),
    );
    expect(files).toHaveLength(20);
    const first = readFileSync(
      path.join(out.result.dataDir, 'tasks', 't0.code.md'),
      'utf8',
    );
    expect(first).toContain('Merged as m0.');
    expect(first).toContain('Work 0');
    expect(first).toContain('+line 0');
  });

  it('a merge whose code cannot be read is written without it and not marked', async () => {
    delete codes[MERGE];
    const out = await withBrain(twoProposals()).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(
      existsSync(path.join(out.result.dataDir, 'tasks', 't1.code.md')),
    ).toBe(false);
    expect(store.repo('r1').merged).toEqual({});
  });

  it('without a brain the dream is as before', async () => {
    const out = await runner(twoProposals(), {
      brainOf: () => null,
      pickOptions: () => ({ merged: {}, brain: false, catchUp: false }),
    }).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.brain).toBeNull();
    expect(fake!.calls()[0].input).not.toContain('SCHEMA.md');
    expect(fake!.calls()[1].input).not.toContain('brain-changes.diff');
    expect(
      existsSync(path.join(out.result.dataDir, 'brain-changes.diff')),
    ).toBe(false);
    expect(brainLeft()).toEqual({ branches: [], worktrees: 1 });
    expect(store.repo('r1').merged).toEqual({});
    expect(store.repo('r1').brainSince).toBeNull();
  });

  it('removes the brain worktree and branch when only the repo has proposals', async () => {
    const out = await withBrain(twoProposals()).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.brain).toBeNull();
    expect(brainLeft()).toEqual({ branches: [], worktrees: 1 });
    expect(dreamBranches()).toEqual([out.result.branch]);
  });

  it('takes a number free in the brain too', async () => {
    git(brain, 'branch', `dream/${DATE}-1`);
    const out = await withBrain(twoProposals()).dream(repoArg(), opts());
    if (out.outcome !== 'proposed') throw new Error(out.outcome);
    expect(out.result.id).toBe(`${DATE}-2`);
  });

  it('a failed dream removes the brain worktree and branch', async () => {
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: { '../brain/wiki/billing.md': PAGE },
        report: report(page('Billing page', 'wiki/billing.md')),
      },
      { exitCode: 1 },
    ]).dream(repoArg(), opts());
    expect(out).toEqual({ outcome: 'failed', reason: 'OpenCode stopped' });
    expectNothingLeft();
    expect(brainLeft()).toEqual({ branches: [], worktrees: 1 });
    expect(show(brain, 'status', '--porcelain')).toBe('');
  });

  it('fails with a fixed reason when the brain worktree cannot be made', async () => {
    const out = await withBrain(twoProposals(), {
      brainOf: () => ({
        id: 'b1',
        dir: path.join(root, 'no-brain'),
        name: 'X',
      }),
    }).dream(repoArg(), opts());
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'git could not create the brain worktree',
    });
    expectNothingLeft();
  });

  it('the check run editing the brain fails the dream', async () => {
    const out = await withBrain([
      {
        sessionId: 'ses_p',
        edits: { '../brain/wiki/billing.md': PAGE },
        report: report(page('Billing page', 'wiki/billing.md')),
      },
      {
        sessionId: 'ses_c',
        verdicts: ['pass'],
        edits: { '../brain/wiki/billing.md': 'rewritten by the check\n' },
      },
    ]).dream(repoArg(), opts());
    expect(out).toEqual({
      outcome: 'failed',
      reason: 'The check run changed files',
    });
    expectNothingLeft();
    expect(brainLeft()).toEqual({ branches: [], worktrees: 1 });
  });
});
