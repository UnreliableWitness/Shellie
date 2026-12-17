import { describe, expect, it } from 'vitest';
import { renderComment } from '../../../shared/botComment';
import type { ItemPullRequest } from '../../../shared/botTracker';
import { discussionOf, qualifies } from './qualify';

const pr = (id: number, merged = true): ItemPullRequest => ({
  id,
  repo: 'api',
  repoId: 'r',
  title: `PR ${id}`,
  description: '',
  merged,
  closedDate: merged ? '2026-12-06T07:00:00Z' : null,
  base: 'a'.repeat(40),
  head: merged ? 'b'.repeat(40) : null,
});
const quiet = { comments: 1, people: 1 };

describe('which closed items the keeper looks into', () => {
  it('on GitHub a pull request is its number in its repository', () => {
    const web8 = { ...pr(8), repo: 'web' };
    expect(qualifies([web8, pr(8)], quiet, new Set(['web#8']), true)).toEqual({
      prs: [pr(8)],
      discussion: false,
    });
    // A record kept by number alone says nothing about a GitHub pull request.
    expect(qualifies([web8], quiet, new Set(['8']), true)?.prs).toEqual([web8]);
  });

  it('a merged pull request no run has read', () => {
    expect(qualifies([pr(8), pr(9, false)], quiet, new Set())).toEqual({
      prs: [pr(8)],
      discussion: false,
    });
  });
  it('not one that is open or abandoned, nor one already read', () => {
    expect(qualifies([pr(9, false)], quiet, new Set())).toBeNull();
    expect(qualifies([pr(8)], quiet, new Set(['8']))).toBeNull();
    expect(qualifies([], quiet, new Set())).toBeNull();
  });
  it('a real discussion: four comments from two people', () => {
    expect(qualifies([], { comments: 4, people: 2 }, new Set())).toEqual({
      prs: [],
      discussion: true,
    });
    expect(qualifies([], { comments: 9, people: 1 }, new Set())).toBeNull();
    expect(qualifies([], { comments: 3, people: 3 }, new Set())).toBeNull();
    // A read pull request does not hold back an item people talked about; it is just not read again.
    expect(
      qualifies([pr(8)], { comments: 4, people: 2 }, new Set(['8'])),
    ).toEqual({ prs: [], discussion: true });
  });
});

describe('how much of a discussion the comments are', () => {
  it('counts people once, whatever the case of their name', () => {
    expect(
      discussionOf([
        { author: 'Anna', text: 'Why?' },
        { author: 'anna ', text: 'Never mind.' },
        { author: 'Bram', text: 'Because.' },
      ]),
    ).toEqual({ comments: 3, people: 2 });
  });
  it('a comment a bot wrote in someone’s name is nobody’s word', () => {
    const bot = renderComment(
      {
        size: 's',
        risk: 'low',
        summary: 'Small.',
        brain: [],
        code: [],
        closeTo: [],
        missing: [],
      },
      { workItemUrl: (id) => `https://x/${id}`, pageTitle: (page) => page },
    );
    expect(
      discussionOf([
        { author: 'Dries', text: bot },
        { author: 'Anna', text: 'Thanks.' },
      ]),
    ).toEqual({ comments: 1, people: 1 });
  });
});
