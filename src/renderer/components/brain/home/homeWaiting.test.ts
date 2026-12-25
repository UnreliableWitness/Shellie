import { describe, expect, it } from 'vitest';
import type { BrainConflictRow } from '../../../../shared/brain';
import { homeQuestions, homeWaiting, questionCount } from './homeWaiting';

const conflict = (id: string, question?: string): BrainConflictRow => ({
  id,
  kind: 'contradiction',
  page: 'wiki/returns.md',
  detail: 'disagrees with wiki/terms.md',
  at: '2026-12-01T10:00:00.000Z',
  conflict: question
    ? {
        id,
        question,
        claims: {
          a: { page: 'wiki/a.md', quote: '', source: null, date: null },
          b: { page: 'wiki/b.md', quote: '', source: null, date: null },
        },
        suggestion: null,
        reopens: null,
      }
    : null,
});
const NOTHING = {
  conflicts: [],
  dreams: 0,
  ontology: false,
  files: 0,
  limit: false,
};

describe('homeWaiting', () => {
  it('is empty when nothing waits', () => {
    expect(homeWaiting(NOTHING)).toEqual([]);
  });

  it('lists what waits in one order, each with where it is answered', () => {
    const rows = homeWaiting({
      conflicts: [conflict('1'), conflict('2'), conflict('3')],
      dreams: 2,
      ontology: true,
      files: 4,
      limit: true,
    });
    expect(rows.map((r) => [r.id, r.text, r.action])).toEqual([
      ['conflicts', '3 places where your documents disagree', 'settle'],
      ['dreams', '2 things from dreaming to look at', 'dreams'],
      ['ontology', 'Shellie suggests what to keep track of', 'ontology'],
      ['files', '4 files are not read yet', 'add'],
      ['limit', "Today's limit is reached. Shellie goes on tomorrow.", 'add'],
    ]);
    // Three conflicts, two changes and a suggestion are for the person to answer; the rest is news.
    expect(questionCount(rows)).toBe(6);
  });

  it('says one of each in the singular, and the question of the one conflict', () => {
    const rows = homeWaiting({
      ...NOTHING,
      conflicts: [conflict('1', 'How long can a customer return an order?')],
      dreams: 1,
      files: 1,
    });
    expect(rows.map((r) => r.text)).toEqual([
      'Two of your documents disagree',
      '1 thing from dreaming to look at',
      '1 file is not read yet',
    ]);
    expect(rows[0].detail).toBe('How long can a customer return an order?');
  });

  it('a conflict from before questions were written still says what to do', () => {
    const [row] = homeWaiting({ ...NOTHING, conflicts: [conflict('1')] });
    expect(row.detail).toBe('Say which one is right');
  });
});

describe('homeWaiting, the pages Shellie was unsure about', () => {
  it('is a row of questions, after the ontology and before the files', () => {
    const rows = homeWaiting({
      ...NOTHING,
      ontology: true,
      links: 3,
      files: 1,
    });
    expect(rows.map((r) => r.id)).toEqual(['ontology', 'links', 'files']);
    expect(rows[1]).toMatchObject({
      text: '3 questions about which part a page belongs with',
      detail: 'Shellie was not sure',
      action: 'links',
      questions: 3,
    });
    expect(homeWaiting({ ...NOTHING, links: 1 })[0].text).toBe(
      '1 question about which part a page belongs with',
    );
  });
});

describe('homeWaiting, what the Brain keeper asks', () => {
  it('is a row of its own beside what dreaming proposes, each counted', () => {
    const rows = homeWaiting({ ...NOTHING, dreams: 2, asked: 1 });
    expect(rows.map((r) => [r.id, r.text, r.action, r.questions])).toEqual([
      ['dreams', '2 things from dreaming to look at', 'dreams', 2],
      ['keeper', '1 question about finished work', 'bots', 1],
    ]);
  });
});

describe('homeQuestions', () => {
  it('counts what asks the person something, not what is only told', () => {
    expect(
      homeQuestions({
        conflicts: [conflict('a'), conflict('b')],
        dreams: 3,
        asked: 2,
        ontology: true,
      }),
    ).toBe(8);
    expect(homeQuestions({ conflicts: [], dreams: 0, ontology: false })).toBe(
      0,
    );
  });
});
