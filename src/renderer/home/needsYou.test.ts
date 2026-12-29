import type { UsedUpBudget } from '../../shared/unattended';
import { describe, expect, it } from 'vitest';
import { foldNeeds, navNeeds, needsYou, type NeedsInput } from './needsYou';

const none: NeedsInput = {
  refused: [],
  captureOff: null,
  tasks: [],
  reviews: [],
  dreams: null,
  reading: [],
  news: null,
};

describe('needsYou', () => {
  it('is nothing when nothing waits', () => {
    expect(needsYou(none)).toEqual([]);
  });

  it('says each kind of thing in words, with one way to deal with it', () => {
    const rows = needsYou({
      refused: [
        { id: 'c1', name: 'acme', project: 'Shop' },
        { id: 'g1', name: 'globex', project: 'Roadmap', github: true },
      ],
      captureOff:
        'AI usage capture is off: port 4319 is taken by another program.',
      tasks: [
        {
          id: 't1',
          label: '412 Token refresh on 401',
          story: 'The agent waits for you',
          since: null,
        },
      ],
      reviews: [
        {
          key: 'c1:214',
          title: 'Sprint cost chip',
          id: 214,
          url: 'https://dev.azure.com/x/_git/r/pullrequest/214',
          createdAt: '2026-11-26T10:00:00Z',
        },
      ],
      dreams: { proposals: 3, project: 'c1' },
      reading: [{ brainId: 'b1', name: 'Shellie', count: 2 }],
      news: { version: '1.140.0' },
    });
    expect(rows.map((r) => [r.kind, r.text, r.action, r.to])).toEqual([
      [
        'shellie',
        'Azure DevOps refused the token for acme/Shop',
        'Update the token',
        { kind: 'settings', connectionId: 'c1' },
      ],
      [
        'shellie',
        'GitHub refused the token for globex/Roadmap',
        'Update the token',
        { kind: 'settings', connectionId: 'g1' },
      ],
      [
        'shellie',
        'AI usage capture is off: port 4319 is taken by another program.',
        'Open settings',
        { kind: 'settings' },
      ],
      [
        'task',
        '412 Token refresh on 401: The agent waits for you',
        'Open',
        { kind: 'task', taskId: 't1' },
      ],
      [
        'review',
        '!214 Sprint cost chip waits for your review',
        'Open',
        { kind: 'url', url: 'https://dev.azure.com/x/_git/r/pullrequest/214' },
      ],
      [
        'dream',
        '3 things from dreaming to look at',
        'Look',
        { kind: 'dreams' },
      ],
      [
        'brain',
        '2 long reads to read in Shellie',
        'Read',
        { kind: 'brain', brainId: 'b1' },
      ],
      [
        'news',
        'Shellie 1.140.0 is installed: what is new',
        'Show',
        { kind: 'news', version: '1.140.0' },
      ],
    ]);
    expect(rows.find((r) => r.kind === 'review')?.since).toBe(
      '2026-11-26T10:00:00Z',
    );
    expect(rows.filter((r) => r.dismissable).map((r) => r.kind)).toEqual([
      'news',
    ]);
  });

  it('puts the oldest first within a kind, and those without a time after them', () => {
    const review = (id: number, createdAt: string) => ({
      key: `c1:${id}`,
      title: `PR ${id}`,
      id,
      url: `u${id}`,
      createdAt,
    });
    const rows = needsYou({
      ...none,
      reviews: [
        review(2, '2026-11-27T10:00:00Z'),
        review(1, '2026-11-20T10:00:00Z'),
      ],
      tasks: [
        { id: 'a', label: 'A', story: 'waits', since: null },
        { id: 'b', label: 'B', story: 'waits', since: '2026-11-28T08:00:00Z' },
      ],
    });
    expect(rows.map((r) => r.key)).toEqual([
      'task:b',
      'task:a',
      'review:c1:1',
      'review:c1:2',
    ]);
  });

  it('says one thing for a single proposal and a single read', () => {
    const rows = needsYou({
      ...none,
      dreams: { proposals: 1, project: 'c1' },
      reading: [{ brainId: 'b1', name: 'Shop', count: 1 }],
    });
    expect(rows.map((r) => r.text)).toEqual([
      '1 thing from dreaming to look at',
      'A long read to read in Shop',
    ]);
  });

  it('puts what holds work up first, and says what stands still', () => {
    const rows = needsYou({
      ...none,
      captureOff: 'AI usage capture is off.',
      refused: [{ id: 'c1', name: 'acme', project: 'Shop' }],
      tasks: [{ id: 't1', label: 'A', story: 'waits', since: null }],
    });
    expect(rows.map((r) => [r.key, r.holds])).toEqual([
      ['refused:c1', 'Nothing of acme/Shop can be read or written'],
      ['capture-off', null],
      ['task:t1', null],
    ]);
  });

  it('gives a brain one row per kind of question, each leading to where it is answered', () => {
    const rows = needsYou({
      ...none,
      tasks: [{ id: 't1', label: 'A', story: 'waits', since: null }],
      dreams: { proposals: 1, project: 'c1' },
      brains: [
        {
          brainId: 'b1',
          name: 'Shop',
          project: 'c1',
          conflicts: 3,
          dreams: 4,
          questions: 1,
          structure: true,
          links: 1,
        },
        {
          brainId: 'b2',
          name: 'Quiet',
          project: 'c1',
          conflicts: 0,
          dreams: 0,
          questions: 0,
          structure: false,
          links: 0,
        },
      ],
    });
    expect(rows.map((r) => [r.key, r.text, r.action, r.to])).toEqual([
      ['task:t1', 'A: waits', 'Open', { kind: 'task', taskId: 't1' }],
      [
        'conflict:b1',
        '3 places where documents disagree in Shop',
        'Settle',
        { kind: 'brain', brainId: 'b1', focus: 'home' },
      ],
      [
        'proposal:b1',
        '1 question about finished work for Shop',
        'Answer',
        { kind: 'bots' },
      ],
      [
        'structure:b1',
        'Shellie suggests what Shop should keep track of',
        'Look',
        { kind: 'brain', brainId: 'b1', focus: 'ontology' },
      ],
      [
        'links:b1',
        '1 question about which part a page of Shop belongs with',
        'Answer',
        { kind: 'brain', brainId: 'b1', focus: 'home' },
      ],
      [
        'dream:b1',
        '4 things from dreaming to look at in Shop',
        'Look',
        { kind: 'brain', brainId: 'b1', focus: 'dreams' },
      ],
      [
        'dream:no-brain',
        '1 thing from dreaming to look at',
        'Look',
        { kind: 'dreams' },
      ],
    ]);
    expect(rows.some((r) => r.key.endsWith(':b2'))).toBe(false);
  });

  it('folds nothing below nine rows; from nine on only the project in front, no project and what holds work up stay open', () => {
    const task = (n: number, project: string | null) => ({
      id: `t${n}`,
      label: `T${n}`,
      story: 'waits',
      since: null,
      project,
    });
    const eight = needsYou({
      ...none,
      tasks: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => task(n, n < 5 ? 'p1' : 'p2')),
    });
    expect(foldNeeds(eight, 'p1')).toEqual({ open: eight, folded: [] });
    const many = needsYou({
      ...none,
      refused: [{ id: 'p3', name: 'x', project: 'Y' }],
      tasks: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => task(n, n < 5 ? 'p1' : 'p2')),
      news: { version: '1.0.0' },
    });
    const fold = foldNeeds(many, 'p1');
    expect(fold.open.map((r) => r.key)).toEqual([
      'refused:p3',
      'task:t1',
      'task:t2',
      'task:t3',
      'task:t4',
      'news',
    ]);
    expect(
      fold.folded.map((f) => [f.project, f.rows.map((r) => r.key)]),
    ).toEqual([['p2', ['task:t5', 'task:t6', 'task:t7', 'task:t8']]]);
  });

  it('says what holds unattended work up, those first, and a limit last of them', () => {
    const rows = needsYou({
      ...none,
      tasks: [{ id: 't1', label: 'A', story: 'waits', since: null }],
      limits: [
        { of: 'brain', brainId: 'b1', name: 'Shop', project: 'c1' },
        { of: 'bots', text: 'The bots reached their limit', project: 'c1' },
      ],
      approvals: [
        {
          id: 'r1',
          taskId: 't2',
          label: '7 Export',
          command: 'test',
          environment: 'Production',
          project: 'c1',
        },
      ],
      commands: [
        {
          repoId: 'api',
          brainId: 'b1',
          project: 'c1',
          text: "api's commands changed.",
        },
      ],
      bots: [
        {
          key: 'build:1',
          text: 'Implementer · could not set up a task for #4',
          holds: 'Nothing is built in api',
          project: 'c1',
          runId: 'run1',
        },
        {
          key: 'build:3',
          text: 'You still have #5',
          holds: 'Nothing else is built',
          project: 'c1',
          runId: 'run3',
          taskId: 't3',
        },
        {
          key: 'fix:2',
          text: 'CI fixer · a fix is ready',
          holds: null,
          project: 'c1',
          runId: null,
        },
        {
          key: 'audit',
          text: 'Security auditor · 3 findings to decide on',
          holds: null,
          project: 'c1',
          runId: null,
          botId: 'security-auditor',
        },
      ],
      computer: { text: 'Git is missing', ids: 'git' },
      branches: [
        {
          repoId: 'api',
          repoName: 'api',
          kept: 2,
          at: '2026-12-01T10:00:00Z',
          project: 'c1',
        },
      ],
      answers: [{ key: 't1', label: 'Shop answered' }],
    });
    expect(rows.map((r) => [r.key, r.holds !== null, r.to])).toEqual([
      ['approval:r1', true, { kind: 'task', taskId: 't2' }],
      [
        'command:api',
        true,
        { kind: 'brain', brainId: 'b1', focus: 'project', repoId: 'api' },
      ],
      ['bot:build:1', true, { kind: 'bot-run', runId: 'run1' }],
      ['bot:build:3', true, { kind: 'task', taskId: 't3' }],
      ['limit:b1', true, { kind: 'brain', brainId: 'b1', focus: 'drop' }],
      ['limit:bots', true, { kind: 'cost', tab: 'limits' }],
      ['computer', false, { kind: 'computer', ids: 'git' }],
      ['task:t1', false, { kind: 'task', taskId: 't1' }],
      ['bot:fix:2', false, { kind: 'bots' }],
      ['bot:audit', false, { kind: 'bot', botId: 'security-auditor' }],
      ['branch:api', false, { kind: 'dreams' }],
      ['answer:t1', false, { kind: 'answer', key: 't1' }],
    ]);
    expect(rows[0].text).toBe(
      '7 Export: an agent asks to run test with Production secrets',
    );
    expect(rows[10].text).toBe(
      '2 kept proposals for api on a branch without a task',
    );
  });

  it('gives the nav three rows and how many more, without what the nav says elsewhere', () => {
    const rows = needsYou({
      ...none,
      tasks: [{ id: 't1', label: 'A', story: 'waits', since: null }],
      reading: [{ brainId: 'b1', name: 'Shop', count: 1 }],
      news: { version: '1.0.0' },
      answers: [1, 2, 3, 4, 5].map((n) => ({ key: `k${n}`, label: `A${n}` })),
    });
    const { shown, more } = navNeeds(rows);
    expect(shown.map((r) => r.key)).toEqual([
      'answer:k1',
      'answer:k2',
      'answer:k3',
    ]);
    expect(more).toBe(2);
    expect(navNeeds(rows.filter((r) => r.kind !== 'answer'))).toEqual({
      shown: [],
      more: 0,
    });
  });
});

describe('a used-up monthly budget', () => {
  const b: UsedUpBudget = {
    vendor: 'claude',
    budgetEur: 100,
    spentEur: 101,
    unattendedEur: 20,
    nextDay: '2027-01-01',
    company: false,
    goesOn: false,
  };
  const row = (budgets: UsedUpBudget[]) =>
    needsYou({
      refused: [],
      captureOff: null,
      tasks: [],
      reviews: [],
      dreams: null,
      reading: [],
      news: null,
      budgets,
    })[0];
  it('holds up unattended work and can be passed from its row', () => {
    expect(row([b])).toMatchObject({
      text: 'The monthly Claude budget is used up',
      holds: 'Bots, dreams and the brain’s own jobs on it wait until 1 Jan',
      action: 'Go on this month',
      to: { kind: 'budget-go-on', vendor: 'claude' },
    });
  });
  it('of the company only leads to the Cost page', () => {
    expect(row([{ ...b, company: true }])).toMatchObject({
      action: 'Look',
      to: { kind: 'cost' },
    });
  });

  it('has one row for the services nobody said the repository of', () => {
    const rows = needsYou({
      ...none,
      services: { brainId: 'b1', project: 'c1', count: 3 },
    });
    expect(rows).toMatchObject([
      {
        kind: 'service',
        text: '3 services run, and the brain does not know which repositories they come from.',
        to: { kind: 'brain', brainId: 'b1', focus: 'sources', source: 'azure' },
      },
    ]);
    expect(needsYou({ ...none, services: null })).toEqual([]);
  });
});
