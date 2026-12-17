import { describe, expect, it } from 'vitest';
import { measuredTime } from './time';

describe('measuredTime', () => {
  it('counts the agents working alone on top of you', () => {
    expect(
      measuredTime({ activeSeconds: 12600, realisticSeconds: 14400 }),
    ).toEqual({ you: 12600, both: 14400, alone: 1800 });
  });

  it('never goes below your own time', () => {
    expect(measuredTime({ activeSeconds: 600, realisticSeconds: 0 })).toEqual({
      you: 600,
      both: 600,
      alone: 0,
    });
  });
});
