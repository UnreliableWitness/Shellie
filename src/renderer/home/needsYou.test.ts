import { describe, expect, it } from 'vitest';
import { needsYou, type NeedsInput } from './needsYou';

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
});
