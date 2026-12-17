import { describe, expect, it } from 'vitest';
import { checkCustomReport, isCustomReport } from './report';

const world = (writes: ('comment' | 'tags')[] = ['comment', 'tags']) => ({
  itemId: 5,
  hasPage: (p: string) => p === 'wiki/scope.md',
  fileLines: (repo: string, file: string) =>
    repo === 'app' && file === 'src/a.ts' ? 10 : null,
  hasItem: (id: number) => id === 7 || id === 5,
  blocks: { writes, tags: ['scope-in', 'scope-out', 'scope-unclear'] },
});

describe('what a custom bot hands back', () => {
  it('keeps what it could read and the tags that are its own', () => {
    expect(
      checkCustomReport(
        {
          comment: ' Out of scope. ',
          points: [
            { page: 'wiki/scope.md', says: 'Not ours.' },
            { page: 'wiki/nope.md', says: 'Made up.' },
            { repo: 'app', file: 'src/a.ts', says: 'There.' },
            { repo: 'app', file: '../secret', says: 'No.' },
            { item: 7, says: 'Close.' },
            { item: 5, says: 'Itself.' },
            { item: 99, says: 'Not in the list.' },
            { page: 'wiki/scope.md', says: 'Twice.' },
            { says: 'Points at nothing.' },
            'not a point',
          ],
          tags: ['Scope-Out', 'triaged', 'scope-out', 7],
        },
        world(),
      ),
    ).toEqual({
      nothing: false,
      comment: 'Out of scope.',
      points: [
        { page: 'wiki/scope.md', says: 'Not ours.' },
        { repo: 'app', file: 'src/a.ts', says: 'There.' },
        { item: 7, says: 'Close.' },
      ],
      tags: ['scope-out'],
      dropped: 10,
    });
  });

  it('takes "nothing to say" as it is', () => {
    expect(checkCustomReport({ nothing: true, comment: 'x' }, world())).toEqual(
      { nothing: true },
    );
  });

  it('fails without a report, or without the comment the bot is there to write', () => {
    expect(checkCustomReport(null, world())).toEqual({ failed: 'no report' });
    expect(checkCustomReport({ tags: ['scope-in'] }, world())).toEqual({
      failed: 'no comment',
    });
  });

  it('leaves out the part a bot may not write', () => {
    expect(
      checkCustomReport(
        {
          comment: 'Words.',
          points: [{ page: 'wiki/scope.md', says: 'x' }],
          tags: ['scope-in'],
        },
        world(['tags']),
      ),
    ).toEqual({
      nothing: false,
      comment: null,
      points: [],
      tags: ['scope-in'],
      dropped: 0,
    });
    expect(
      checkCustomReport(
        { comment: 'Words.', tags: ['scope-in'] },
        world(['comment']),
      ),
    ).toMatchObject({ comment: 'Words.', tags: [] });
  });

  it('takes at most five points and three tags', () => {
    const r = checkCustomReport(
      {
        comment: 'x',
        points: Array.from({ length: 7 }, () => ({ item: 7, says: 'y' })),
        tags: ['scope-in', 'scope-out', 'scope-unclear'],
      },
      world(),
    );
    expect(r).toMatchObject({ points: [{ item: 7 }], dropped: 6 });
    expect(
      checkCustomReport(
        { tags: ['a', 'b', 'c', 'd'] },
        {
          ...world(['tags']),
          blocks: { writes: ['tags'], tags: ['a', 'b', 'c', 'd'] },
        },
      ),
    ).toMatchObject({ tags: ['a', 'b', 'c'], dropped: 1 });
  });

  it('knows a report from other JSON a model prints', () => {
    expect(isCustomReport({ nothing: true })).toBe(true);
    expect(isCustomReport({ comment: 'x' })).toBe(true);
    expect(isCustomReport({ tags: [] })).toBe(true);
    expect(isCustomReport({ size: 's', risk: 'low' })).toBe(false);
  });
});
