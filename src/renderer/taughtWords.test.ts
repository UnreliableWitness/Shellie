import { describe, expect, it } from 'vitest';
import type { Taught } from '../shared/taught';
import { taughtLine, taughtLook } from './taughtWords';

const done = (over: Partial<Extract<Taught, { state: 'done' }>> = {}) =>
  ({
    brainId: 'b1',
    state: 'done',
    ways: 0,
    facts: 0,
    asks: 0,
    held: 0,
    waits: 0,
    ...over,
  }) satisfies Taught;
const stopped = (why: Extract<Taught, { state: 'stopped' }>['why']) =>
  ({ brainId: 'b1', state: 'stopped', why, agent: 'claude' }) satisfies Taught;

describe('what a task taught, in words', () => {
  it.each<[Taught, string]>([
    [
      { brainId: 'b1', state: 'looking' },
      'Shellie is looking back at this task.',
    ],
    [
      { brainId: 'b1', state: 'failed' },
      'Shellie could not look back at this task.',
    ],
    [done(), 'Nothing new to keep from this one.'],
    [done({ ways: 2 }), '2 ways of working went in.'],
    [done({ ways: 1 }), '1 way of working went in.'],
    [
      done({ ways: 1, facts: 2 }),
      '1 way of working and 2 things to know went in.',
    ],
    [done({ asks: 1 }), '1 thing waits for your answer.'],
    [
      done({ held: 1 }),
      '1 way of working goes in once this work is accepted with no change asked.',
    ],
    [
      done({ waits: 1 }),
      '1 way of working goes in once a second task shows it too, or this work is accepted with no change asked.',
    ],
    [
      done({ waits: 2 }),
      '2 ways of working go in once a second task shows them too, or this work is accepted with no change asked.',
    ],
    [
      done({ ways: 1, asks: 2, held: 2 }),
      '1 way of working went in. 2 things wait for your answer. 2 ways of working go in once this work is accepted with no change asked.',
    ],
    [
      stopped('not-signed-in'),
      'The last look back stopped. Claude Code is not signed in on this computer. Shellie tries again the next time it starts.',
    ],
    [
      stopped('limit'),
      'Not looked back yet. The daily limit is reached, so it goes on tomorrow.',
    ],
    [stopped('budget'), 'Not looked back yet. The monthly budget is used up.'],
    [
      stopped('today'),
      "Not looked back yet. Today's share of the monthly budget is used, so it goes on tomorrow.",
    ],
    [
      stopped('plan'),
      'Not looked back yet. The plan of Claude Code is at its limit.',
    ],
    [stopped('held'), 'Not looked back yet. The brain needs something first.'],
    [
      stopped(null),
      'Not looked back yet. Shellie tries again the next time it starts.',
    ],
  ])('%j', (t, line) => {
    expect(taughtLine(t)).toBe(line);
  });

  it('looks where the answer is given, else where it went', () => {
    const at = (t: Taught) => taughtLook(t);
    expect(at(done({ asks: 1, ways: 1 }))).toBe('dreams');
    expect(at(done({ ways: 1, facts: 1 }))).toBe('ways');
    expect(at(done({ facts: 1 }))).toBe('wiki');
    expect(at(done({ held: 1 }))).toBeNull();
    expect(at(done({ waits: 1 }))).toBe('dreams');
    expect(at(stopped('held'))).toBe('home');
    expect(at(done())).toBeNull();
    expect(at(stopped('limit'))).toBeNull();
  });
});
