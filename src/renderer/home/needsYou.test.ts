import { describe, expect, it } from 'vitest';
import {
  foldNeeds,
  needsFrom,
  needsOfBrain,
  needsOfProject,
  needsYou,
  type NeedsInput,
} from './needsYou';

const none: NeedsInput = {
  refused: [],
  captureOff: null,
  tasks: [],
  reviews: [],
  dreams: [],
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
      dreams: [
        {
          repoId: 'r1',
          repoName: 'shellie',
          proposals: 3,
          at: '2026-11-28T03:00:00Z',
          hideKey: 'd1@x',
        },
      ],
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
        'shellie’s sessions taught 3 things',
        'Review',
        { kind: 'dream', repoId: 'r1', hideKey: 'd1@x' },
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
      'dream',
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
      dreams: [
        { repoId: 'r1', repoName: 'shop', proposals: 1, at: 'x', hideKey: 'k' },
      ],
      reading: [{ brainId: 'b1', name: 'Shop', count: 1 }],
    });
    expect(rows.map((r) => r.text)).toEqual([
      'shop’s sessions taught 1 thing',
      'A long read to read in Shop',
    ]);
  });

  it('says whose work a row is about, its project and its brain, so a place can show its part of the one list', () => {
    const rows = needsYou({
      ...none,
      refused: [{ id: 'c1', name: 'acme', project: 'Shop' }],
      tasks: [
        { id: 't1', label: 'A', story: 'waits', since: null, project: 'c1' },
        {
          id: 't2',
          label: 'B',
          story: 'The bot asks',
          since: null,
          project: 'c2',
          bot: true,
        },
      ],
      dreams: [
        {
          repoId: 'r1',
          repoName: 'shop',
          proposals: 1,
          at: '2026-11-28T03:00:00Z',
          hideKey: 'k',
          project: 'c1',
        },
      ],
      reading: [{ brainId: 'b1', name: 'Shop', count: 1, project: 'c1' }],
      news: { version: '1.0.0' },
    });
    expect(rows.map((r) => [r.key, r.from, r.project, r.brainId])).toEqual([
      ['refused:c1', 'shellie', 'c1', null],
      ['task:t1', 'person', 'c1', null],
      ['task:t2', 'bot', 'c2', null],
      ['dream:r1', 'dream', 'c1', null],
      ['read:b1', 'brain', 'c1', 'b1'],
      ['news', 'shellie', null, null],
    ]);
    expect(needsOfProject(rows, 'c2').map((r) => r.key)).toEqual([
      'task:t2',
      'news',
    ]);
    expect(needsOfBrain(rows, 'b1').map((r) => r.key)).toEqual(['read:b1']);
    expect(needsFrom(rows, 'bot').map((r) => r.key)).toEqual(['task:t2']);
    expect(needsFrom(rows, 'dream').map((r) => r.key)).toEqual(['dream:r1']);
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
      dreams: [
        {
          repoId: 'r1',
          repoName: 'shop',
          proposals: 1,
          at: '2026-11-28T03:00:00Z',
          hideKey: 'k',
        },
      ],
      brains: [
        {
          brainId: 'b1',
          name: 'Shop',
          project: 'c1',
          conflicts: 3,
          proposals: 2,
          questions: 1,
          structure: true,
          links: 1,
          ways: 2,
        },
        {
          brainId: 'b2',
          name: 'Quiet',
          project: 'c1',
          conflicts: 0,
          proposals: 0,
          questions: 0,
          structure: false,
          links: 0,
          ways: 0,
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
        '2 changes suggested and 1 question asked for Shop after finished work',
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
        'ways:b1',
        '2 ways of working to look at in Shop',
        'Look',
        { kind: 'brain', brainId: 'b1', focus: 'ways' },
      ],
      [
        'dream:r1',
        'shop’s sessions taught 1 thing',
        'Review',
        { kind: 'dream', repoId: 'r1', hideKey: 'k' },
      ],
    ]);
    expect(needsOfBrain(rows, 'b1')).toHaveLength(5);
    expect(rows.every((r) => r.brainId !== 'b2')).toBe(true);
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
});
