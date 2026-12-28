import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.mjs';
import { renderStatus } from './state.mjs';
import { planActions } from './triage-io.mjs';
import { countRetried, rootOf, runIssuePass, runSafety } from './weekly.mjs';
import { PERFORMANCE_QUERIES, PRODUCT_QUERIES } from './weekly-telemetry.mjs';

const now = new Date('2026-12-27T00:17:00Z');
const config = parseConfig('');
const fakeGh = () => {
  const created: any[] = [];
  return {
    created,
    listLabels: async () => [],
    createLabel: async () => {},
    listIssuesByLabel: async () => [],
    findIssueByLabel: async () => ({ number: 1, body: '' }),
    listComments: async () => [],
    comment: async () => ({ id: 2 }),
    editComment: async () => {},
    createIssue: async (title: string, body: string, labels: string[]) => {
      created.push({ title, body, labels });
      return { number: 99 };
    },
  };
};
const issue = {
  signature: 'perf:git:diff',
  title: 'T',
  problem: 'p',
  evidence: 'e',
  cause: 'c',
  suggestion: 's',
};

describe('runIssuePass', () => {
  const go = async (mode: string, input: any = { queries: [] }) => {
    const gh = fakeGh();
    let ran = 0;
    await runIssuePass({
      source: 'performance',
      gh,
      runAgent: async () => {
        ran++;
        return {
          ok: true,
          tokens: 1,
          output: {
            summary: 's',
            issues: [
              issue,
              { ...issue, signature: 'perf:b' },
              { ...issue, signature: 'perf:c' },
            ],
          },
        };
      },
      input,
      config,
      mode,
      now,
      summary: () => {},
    });
    return { gh, ran };
  };
  it('live files at most the week’s number with its own label', async () => {
    const { gh } = await go('live');
    expect(gh.created.map((i) => i.labels)).toEqual([
      ['source:performance'],
      ['source:performance'],
    ]);
  });
  it('shadow files nothing, off and no input do not even run', async () => {
    expect((await go('shadow')).gh.created).toEqual([]);
    expect((await go('off')).ran).toBe(0);
    expect((await go('live', null)).ran).toBe(0);
  });
});

it("keeps titles written from telemetry out of the gardener's prompt", async () => {
  const known = (source: string, n: number) => ({
    number: n,
    state: 'open',
    title: `${source} title`,
    body: renderStatus({ v: 1, source, signature: `${source}:x` }, 'x'),
  });
  const gh = {
    ...fakeGh(),
    listIssuesByLabel: async (label: string) => [
      known(label.slice(7), label.length),
    ],
  };
  const promptOf = async (source: string, input: any) => {
    let prompt = '';
    await runIssuePass({
      source,
      gh,
      runAgent: async (p: string) => {
        prompt = p;
        return { ok: true, tokens: 1, output: { summary: 's', issues: [] } };
      },
      input,
      config,
      mode: 'live',
      now,
      summary: () => {},
    });
    return prompt;
  };
  const garden = await promptOf('gardener', { retried: [], runs: 1 });
  expect(garden).toContain('simplify title');
  expect(garden).not.toMatch(/(health|performance|product) title/);
  expect(await promptOf('performance', { queries: [] })).toContain(
    'health title',
  );
});

describe('runSafety', () => {
  const secret = 'A page name leaves the folder';
  const go = async (mode: string, r: any) => {
    const lines: string[] = [];
    const sarif = await runSafety({
      gh: fakeGh(),
      runAgent: async () => r,
      git: {
        head: async () => 'h',
        hasCommit: async () => true,
        commitBefore: async () => 'b',
        changedFiles: async () => [],
      },
      alerts: [],
      exists: () => true,
      config,
      mode,
      now,
      summary: (l: string) => lines.push(l),
    });
    return { sarif, log: lines.join('\n') };
  };
  const good = {
    ok: true,
    output: {
      looked: secret,
      known: [],
      findings: [
        {
          rule: 'path-traversal',
          file: 'src/a.ts',
          line: 1,
          severity: 'high',
          title: secret,
          problem: secret,
          scenario: secret,
          suggestion: secret,
        },
      ],
    },
  };
  it('says only how many it found: the log is public', async () => {
    const { sarif, log } = await go('live', good);
    expect(JSON.stringify(sarif)).toContain(secret);
    expect(log).toContain('1 new');
    expect(log).not.toContain(secret);
    expect(log).not.toContain('src/a.ts');
  });
  it('a failed run uploads nothing, so no alert is closed, and its error stays out of the log', async () => {
    const { sarif, log } = await go('live', { ok: false, error: secret });
    expect(sarif).toBeNull();
    expect(log).not.toContain(secret);
  });
  it('shadow uploads nothing', async () => {
    expect((await go('shadow', good)).sarif).toBeNull();
  });
});

it('counts a flaky test over runs, on both systems', () => {
  const report = (root: string, sep: string) => ({
    testResults: [
      {
        name: [root, 'src', 'main', 'a.test.ts'].join(sep),
        assertionResults: [
          {
            fullName: 'flaky',
            status: 'passed',
            failureMessages: ['Error: x'],
          },
          { fullName: 'fine', status: 'passed', failureMessages: [] },
        ],
      },
    ],
  });
  const reports = [
    report('/Users/runner/work/Shellie/Shellie', '/'),
    report('D:\\a\\Shellie\\Shellie', '\\'),
  ].map((r) => ({ root: rootOf(r), report: r }));
  expect(countRetried(reports)).toEqual([
    { file: 'src/main/a.test.ts', name: 'flaky', error: 'Error: x', times: 2 },
  ]);
});

it('a product idea is specified, and built only when the owner says go', () => {
  const spec = {
    problem: 'p',
    cause: 'c',
    change: 'Show it on Home',
    test: 't',
  };
  const actions = planActions(
    { decision: 'ready', kind: 'feature', risk: 'low', spec, summary: 's' },
    {
      issue: { number: 5, labels: [{ name: 'source:product' }], user: null },
      previous: null,
      lastCommentId: 0,
      tokens: 1,
      now,
      owner: 'owner',
    } as any,
  );
  const labels = actions.flatMap((a: any) =>
    a.type === 'addLabels' ? a.labels : [],
  );
  expect(labels).toEqual(['agent:needs-owner']);
  const status = actions.find((a: any) => a.type === 'status') as any;
  // agent:go takes the spec from here
  expect(status.body).toContain('"spec":');
  expect(status.body).toContain('"kind":"feature"');
});

it('every weekly query has its own name and says what it measures', () => {
  const all = [...PERFORMANCE_QUERIES, ...PRODUCT_QUERIES];
  expect(new Set(all.map((q) => q.name)).size).toBe(all.length);
  expect(all.every((q) => q.about.length > 20)).toBe(true);
});
