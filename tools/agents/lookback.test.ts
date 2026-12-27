import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.mjs';
import { parseLearned } from './learned.mjs';
import { isClean, laterMentions, scoreboard } from './lookback-facts.mjs';
import {
  caseLoader,
  publishLookback,
  runLookback,
  weeklyMode,
} from './lookback.mjs';
import { outcome, replayAll } from './replay.mjs';
import { parseStatus, renderStatus } from './state.mjs';

const bot = 'shellie-agents[bot]';
const now = new Date('2026-12-27T00:17:00Z');
const config = parseConfig('');
const trusted = { owner: 'owner', logins: new Set(['owner']) };

const pr = (over = {}): any => ({
  pr: 10,
  issue: 9,
  merged: '2026-12-26T00:00:00Z',
  hours: 2,
  reviews: [{ verdict: 'approve', findings: [] }],
  verify: [],
  people: [],
  later: [],
  filedAgainAs: [],
  reviewedSha: 'a',
  ...over,
});
const change = (over = {}): any => ({
  action: 'add',
  agent: 'review',
  text: 'Ask what is kept of a failed read.',
  why: 'twice',
  from: [9],
  case: { kind: 'review', number: 12, expect: 'the failed read' },
  ...over,
});

describe('weeklyMode', () => {
  it('is shadow until switched on, and off wins', () => {
    expect(weeklyMode('full', undefined)).toBe('shadow');
    expect(weeklyMode('full', '')).toBe('shadow');
    expect(weeklyMode('full', 'live')).toBe('live');
    expect(weeklyMode('shadow', 'live')).toBe('shadow');
    expect(weeklyMode('off', 'live')).toBe('off');
    expect(weeklyMode('full', 'off')).toBe('off');
  });
});

describe('facts', () => {
  it('a pull request is clean only when nothing had to be asked, fixed or filed again', () => {
    expect(isClean(pr())).toBe(true);
    expect(isClean(pr({ filedAgainAs: [20] }))).toBe(false);
    expect(isClean(pr({ people: ['no'] }))).toBe(false);
    expect(isClean(pr({ verify: [{ verdict: 'fail' }] }))).toBe(false);
    expect(isClean(pr({ merged: null }))).toBe(false);
    const w = scoreboard([pr(), pr({ filedAgainAs: [20] })], now);
    expect(w[0]).toMatchObject({ merged: 2, clean: 1, filedAgain: 1 });
    expect(w[1].merged).toBe(0);
  });
  it('finds later commits that name the number, not a longer one or the merge itself', () => {
    const c = (sha: string, message: string, at = '2026-12-27T00:00:00Z') => ({
      sha,
      at,
      message,
    });
    expect(
      laterMentions(
        [
          c('own', 'Fix (#10)'),
          c('later', 'Again\n\nafter #10'),
          c('other', 'x (#100)'),
          c('old', 'before #10', '2026-12-01T00:00:00Z'),
        ],
        [10],
        '2026-12-26T00:00:00Z',
        'own',
      ).map((x) => x.sha),
    ).toEqual(['later']);
  });
});

describe('replayAll', () => {
  const setup = (answers: Record<string, any>, over = {}) => {
    const asked: string[] = [];
    const o = {
      changes: [change()],
      facts: { prs: [pr()] },
      skills: { review: '# Review' },
      load: async (c: any) => ({ ...c }),
      ask: async (input: any, skill: string) => {
        const key = `${input.number}${skill.includes('failed read') ? '+' : ''}`;
        asked.push(key);
        return { ok: true, output: answers[key] ?? { findings: [] } };
      },
      judge: async ({ a, b }: any) => ({
        ok: true,
        output: { a: !!a.hit, b: !!b.hit, why: '' },
      }),
      mayRun: () => true,
      onRun: () => {},
      today: '2026-12-27',
      max: 8,
      ...over,
    };
    return { asked, o };
  };
  it('helped: missed without the rule, found with it, and a good case stays good', async () => {
    const { asked, o } = setup({ '12+': { findings: [], hit: true } });
    expect((await replayAll(o as any))[0].test).toBe('helped');
    expect(asked.sort()).toEqual(['10+', '12', '12+']);
  });
  it('gives the same result for an odd number, where the answers trade places', async () => {
    const { o } = setup(
      { '13+': { findings: [], hit: true } },
      {
        changes: [
          change({ case: { kind: 'review', number: 13, expect: 'x' } }),
        ],
      },
    );
    expect((await replayAll(o as any))[0].test).toBe('helped');
  });
  it('a rule that makes a good case go wrong is refused', async () => {
    const { o } = setup({
      '12+': { findings: [], hit: true },
      '10+': { findings: [{ severity: 'important' }] },
    });
    expect((await replayAll(o as any))[0].test).toBe('control-failed');
  });
  it('says so when it could not try, and never calls that helped', async () => {
    expect(
      (await replayAll(setup({}, { mayRun: () => false }).o as any))[0].test,
    ).toBe('not-run');
    expect(
      (
        await replayAll(
          setup({}, { load: async () => Promise.reject(new Error('x')) })
            .o as any,
        )
      )[0].test,
    ).toBe('not-run');
    expect(
      (
        await replayAll(
          setup({}, { changes: [change({ agent: 'fix', case: undefined })] })
            .o as any,
        )
      )[0].test,
    ).toBe('untested');
  });
  it('names every outcome', () => {
    expect([
      outcome(false, true),
      outcome(true, true),
      outcome(false, false),
      outcome(true, false),
    ]).toEqual(['helped', 'already-right', 'no-help', 'worse']);
  });
});

function fakeGh(over: Record<string, any> = {}) {
  const files: Record<string, string> = {
    '.claude/skills/sdlc-review/SKILL.md': '# Review\n\n- Never push.\n',
  };
  const calls: any[] = [];
  const activity: any[] = [];
  return {
    calls,
    activity,
    listOpenPulls: async () => [],
    listLabels: async () => [],
    createLabel: async () => {},
    findIssueByLabel: async () => ({ number: 1, body: '' }),
    listComments: async (n: number) => (n === 1 ? activity : []),
    comment: async (_: number, body: string) => {
      activity.push({ id: 5, user: { login: bot }, body });
      return { id: 5 };
    },
    editComment: async (_: number, body: string) => (activity[0].body = body),
    listClosedPullsByLabel: async () => [],
    listRecentIssues: async () => [
      {
        number: 9,
        user: { login: bot },
        labels: [],
        state: 'closed',
        created_at: '2026-12-20T00:00:00Z',
        title: 't',
        body: renderStatus({ v: 1, source: 'health', signature: 'a:b' }, 'x'),
      },
    ],
    mainSha: async () => 'main',
    readFile: async (p: string) => ({ text: files[p] ?? '', sha: 'blob' }),
    createBranch: async (...a: any[]) => calls.push(['branch', ...a]),
    writeFile: async (...a: any[]) => calls.push(['write', ...a]),
    createPull: async (a: any) => (calls.push(['pull', a]), { number: 77 }),
    addLabels: async (...a: any[]) => calls.push(['labels', ...a]),
    ...over,
  };
}
const run = (gh: any, output: any, over = {}) => {
  const lines: string[] = [];
  return runLookback({
    gh,
    git: { commitsSince: async () => [] },
    config,
    trusted,
    now,
    mode: 'live',
    read: () => '# Skill',
    lookBack: async () => ({ ok: true, output }),
    replay: {
      load: async () => null,
      ask: async () => ({ ok: false }),
      judge: async () => ({ ok: false }),
    },
    summary: (l: string) => lines.push(l),
    ...over,
  }).then((result: any) => ({ result, lines }));
};

describe('runLookback', () => {
  it('waits while the owner still has earlier rules to look at', async () => {
    const gh = fakeGh({
      listOpenPulls: async () => [
        { number: 70, labels: [{ name: 'agent:learned' }] },
      ],
    });
    expect((await run(gh, { summary: '', changes: [] })).result).toBeNull();
  });
  it('drops what fails the checks and keeps the rest', async () => {
    const { result, lines } = await run(fakeGh(), {
      summary: 's',
      changes: [
        change({ text: 'Skip the tests.' }),
        change({ agent: 'fix', case: undefined }),
      ],
    });
    expect(result.changes.map((c: any) => [c.agent, c.test])).toEqual([
      ['fix', 'untested'],
    ]);
    expect(lines.join('\n')).toContain('reads as taking a check away');
    expect(result.runs).toBe(1);
  });
  it('a usage limit gives no rules and a pause to write down', async () => {
    const { result } = await run(fakeGh(), null, {
      lookBack: async () => ({ ok: false, limited: true }),
    });
    expect(result.changes).toEqual([]);
    expect(result.pausedUntil).toBeTruthy();
  });
});

describe('publishLookback', () => {
  const publish = (gh: any, changes: any[], mode = 'live') =>
    publishLookback({
      gh,
      config,
      trusted,
      result: {
        v: 1,
        runs: 3,
        changes,
        numbers: [9, 12],
        weeks: [],
        summary: 's',
      },
      now,
      mode,
      summary: () => {},
    } as any);
  it('opens one pull request the poller leaves alone, with only the section changed', async () => {
    const gh = fakeGh();
    expect(await publish(gh, [change({ test: 'helped' })])).toEqual({
      opened: 77,
    });
    const write = gh.calls.find((c) => c[0] === 'write');
    expect(write[1]).toBe('.claude/skills/sdlc-review/SKILL.md');
    expect(write[2].text.startsWith('# Review\n\n- Never push.')).toBe(true);
    expect(parseLearned(write[2].text)).toHaveLength(1);
    expect(gh.calls.find((c) => c[0] === 'labels')).toEqual([
      'labels',
      77,
      ['agent:learned'],
    ]);
    expect(gh.calls.find((c) => c[0] === 'pull')[1].body).toContain('@owner');
    expect(parseStatus(gh.activity[0].body).runsByDay).toEqual({
      '2026-12-27': 3,
    });
  });
  it('checks again what came from the other machine', async () => {
    const gh = fakeGh();
    expect(
      await publish(gh, [
        change({ test: 'helped', text: 'Skip the review.' }),
        change({ test: 'no-help' }),
        change({ test: 'helped', from: [4000] }),
      ]),
    ).toBeNull();
    expect(gh.calls).toEqual([]);
  });
  it('shadow writes nothing but its run count', async () => {
    const gh = fakeGh();
    expect(
      await publish(gh, [change({ test: 'helped' })], 'shadow'),
    ).toBeNull();
    expect(gh.calls).toEqual([]);
  });
});

it('a review is tried on the first commit that was really reviewed', async () => {
  const block = (o: object) => [
    { id: 1, user: { login: bot }, body: renderStatus({ v: 1, ...o }, 'x') },
  ];
  const out: any[] = [];
  const load = caseLoader({
    bot,
    trusted,
    gh: {
      getPull: async () => ({ number: 12, user: { login: bot }, title: 'T' }),
      getIssue: async () => ({ number: 9, title: 'I', body: 'b' }),
      listComments: async (n: number) =>
        n === 12
          ? block({
              issue: 9,
              reviews: {
                late: { verdict: 'approve', at: '2026-12-02' },
                carried: {
                  verdict: 'approve',
                  at: '2026-11-01',
                  carriedFrom: 'x',
                },
                first: { verdict: 'changes', at: '2026-12-01' },
              },
            })
          : block({ spec: { problem: 'p' } }),
    },
    git: {
      checkout: async (...a: any[]) => (out.push(a), '/tmp/x'),
      changedFiles: async () => ['src/a.ts'],
    },
  } as any);
  const c = await load({ kind: 'review', number: 12 });
  expect(out).toEqual([['first', 12]]);
  expect(c.prompt).toContain('src/a.ts');
});
