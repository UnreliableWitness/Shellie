import { describe, expect, it } from 'vitest';
import { heaviestStack } from './stallStack';
import type { CpuProfile } from './stallWatchdog';

const at = (
  functionName: string,
  url = '',
  lineNumber = -1,
  columnNumber = -1,
) => ({
  functionName,
  url,
  lineNumber,
  columnNumber,
});

const profile = (samples: number[], timeDeltas: number[]): CpuProfile => ({
  nodes: [
    { id: 1, callFrame: at('(root)'), children: [2, 4] },
    {
      id: 2,
      callFrame: at('launch', 'file:///C:/Users/jo/app/main.cjs', 9, 4),
      children: [3],
    },
    { id: 3, callFrame: at('spawn') },
    { id: 4, callFrame: at('(program)') },
  ],
  startTime: 0,
  endTime: 0,
  samples,
  timeDeltas,
});

describe('heaviestStack', () => {
  it('names the stack that held the thread longest, innermost first, without folders', () => {
    // Fewer samples, more time: a blocked thread can be sampled only once.
    expect(
      heaviestStack(profile([4, 4, 4, 3], [20_000, 20_000, 20_000, 5_000_000])),
    ).toEqual({ stack: 'spawn < launch (main.cjs:10:5)', ms: 5000 });
  });

  it('says when it was native code no script called', () => {
    expect(heaviestStack(profile([4], [1_000_000])).stack).toBe('(program)');
  });

  it('is empty for a profile without samples', () => {
    expect(heaviestStack(profile([], []))).toEqual({ stack: '', ms: 0 });
  });
});
