import { describe, expect, it } from 'vitest';
import { linkAnswer, plainLine } from './linkAnswer';

const API = 'wiki/shellie-repo-api.md';
const batch = {
  pages: new Map([
    ['wiki/a.md', '# A\n\nThe Orders\n  API   takes new orders.\n'],
  ]),
  repositories: new Set([API]),
  removed: {} as Record<string, string[]>,
};
const link = (over: Record<string, unknown> = {}) => ({
  page: 'wiki/a.md',
  repository: API,
  reason: 'It is about the API.',
  quote: 'the orders api takes',
  ...over,
});

describe('the link answer', () => {
  it('finds a quote with whitespace collapsed and case ignored', () => {
    expect(linkAnswer({ links: [link()] }, batch)?.links).toHaveLength(1);
  });

  it('is null when it is not the form’s object', () => {
    expect(linkAnswer(null, batch)).toBeNull();
    expect(linkAnswer([], batch)).toBeNull();
    expect(linkAnswer({ other: 1 }, batch)).toBeNull();
  });

  it('drops each bad entry and keeps the rest', () => {
    const r = linkAnswer(
      {
        links: [
          link(),
          link(), // twice
          link({ page: 'wiki/b.md' }),
          link({ repository: 'wiki/shellie-project.md' }),
          link({ quote: 'not on this page at all' }),
          link({ quote: 'orders' }),
          link({ reason: '' }),
          'a string',
        ],
        unsure: [
          { page: 'wiki/a.md', repository: API, reason: 'Linked already.' },
          { page: 'wiki/a.md', repository: 'wiki/x.md', reason: 'x' },
        ],
      },
      batch,
    );
    expect(r?.links).toHaveLength(1);
    expect(r?.unsure).toEqual([]);
    expect(r?.dropped).toBe(9);
  });

  it('never links or asks again about a pair a person removed', () => {
    const r = linkAnswer(
      {
        links: [link()],
        unsure: [{ page: 'wiki/a.md', repository: API, reason: 'Maybe.' }],
      },
      { ...batch, removed: { 'wiki/a.md': [API] } },
    );
    expect(r).toEqual({ links: [], unsure: [], dropped: 2 });
  });

  it('makes reasons and quotes one plain line of at most 200 characters', () => {
    expect(plainLine('a\u200Bb\n\n  c')).toBe('a b c');
    expect(plainLine('x'.repeat(500))).toHaveLength(200);
    expect(plainLine(7)).toBe('');
  });
});
