import { describe, expect, it } from 'vitest';
import { judgePushRuns, waitForTestedRun } from './tested-run.mjs';

const run = (o: Partial<Record<string, unknown>>) => ({
  id: 1,
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  ...o,
});

describe('judgePushRuns', () => {
  it('takes a passed push run, also when another one on the commit failed', () => {
    expect(
      judgePushRuns([run({ id: 2, conclusion: 'failure' }), run({ id: 3 })]),
    ).toEqual({ state: 'green', id: 3 });
  });

  it('waits for a push run still going, and ignores other events', () => {
    expect(
      judgePushRuns([
        run({ event: 'schedule' }),
        run({ status: 'in_progress', conclusion: null }),
      ]),
    ).toEqual({ state: 'pending' });
  });

  it('has nothing when no push run passed', () => {
    expect(judgePushRuns([])).toEqual({ state: 'none' });
    expect(judgePushRuns([run({ event: 'workflow_dispatch' })])).toEqual({
      state: 'none',
    });
    expect(
      judgePushRuns([
        run({ conclusion: 'failure' }),
        run({ conclusion: 'cancelled' }),
      ]),
    ).toEqual({ state: 'none' });
  });
});

describe('waitForTestedRun', () => {
  it('asks again until the push run ends', async () => {
    let t = 0;
    const answers = [
      [run({ status: 'queued', conclusion: null })],
      [run({ status: 'in_progress', conclusion: null })],
      [run({ id: 9 })],
    ];
    const v = await waitForTestedRun(() => answers.shift()!, {
      maxWaitMs: 60_000,
      pollMs: 10_000,
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
    });
    expect(v).toEqual({ state: 'green', id: 9 });
    expect(t).toBe(20_000);
  });

  it('gives up when the time is up, so the release run tests itself', async () => {
    let t = 0;
    let asked = 0;
    const v = await waitForTestedRun(
      () => {
        asked++;
        return [run({ status: 'in_progress', conclusion: null })];
      },
      {
        maxWaitMs: 30_000,
        pollMs: 10_000,
        now: () => t,
        sleep: async (ms) => {
          t += ms;
        },
      },
    );
    expect(v).toEqual({ state: 'none' });
    expect(asked).toBe(4);
  });
});
