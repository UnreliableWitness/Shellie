import { describe, expect, it } from 'vitest';
import { BRAIN_PAGE_TYPES } from '../../../../shared/brain';
import { KIND_WORDS, LEGEND_KINDS } from './kindWords';

describe('kindWords', () => {
  it('has plain words for every kind of page', () => {
    expect(KIND_WORDS.account.one).toBe('People and companies');
    expect(KIND_WORDS.lesson.one).toBe('Lesson from a task');
    expect(KIND_WORDS.decision.many).toBe('Decisions');
    for (const type of BRAIN_PAGE_TYPES)
      expect(KIND_WORDS[type].one).not.toMatch(
        /scope|component|digest|shellie/i,
      );
  });

  it('the legend names every kind a star can have, each once', () => {
    const stars = BRAIN_PAGE_TYPES.filter(
      (t) => t !== 'shellieProject' && t !== 'shellieRepository',
    );
    expect([...LEGEND_KINDS].sort()).toEqual([...stars].sort());
  });
});
