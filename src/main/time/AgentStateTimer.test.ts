import { describe, expect, it } from 'vitest';
import type { Interval } from '../../shared/time';
import { AgentStateTimer } from './AgentStateTimer';

const MIN = 60_000;

function setup() {
  let now = 0;
  let tab: string | null = 'cx';
  const out: [string, Interval][] = [];
  const timer = new AgentStateTimer({
    now: () => now,
    watch: (id) => (id === tab ? { taskId: 't1' } : null),
    onInterval: (taskId, iv) => out.push([taskId, iv]),
  });
  /** Time goes by with the app awake: it ticks every half minute. */
  const pass = (ms: number) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + 30_000);
      timer.tick();
    }
  };
  return {
    timer,
    out,
    pass,
    sleep: (ms: number) => (now += ms),
    shut: () => (tab = null),
  };
}

describe('AgentStateTimer', () => {
  it('counts from working to done, also when it says working again', () => {
    const { timer, out, pass } = setup();
    timer.status('cx', 'working');
    pass(2 * MIN);
    timer.status('cx', 'working');
    pass(MIN);
    timer.status('cx', 'done');
    pass(MIN);
    timer.status('cx', 'idle');
    expect(out).toEqual([['t1', [0, 3 * MIN]]]);
  });

  it('does not count the wait for a person', () => {
    const { timer, out, pass } = setup();
    timer.status('cx', 'working');
    pass(MIN);
    timer.status('cx', 'blocked');
    pass(10 * MIN);
    timer.status('cx', 'working');
    pass(MIN);
    timer.status('cx', 'done');
    expect(out.map(([, iv]) => iv)).toEqual([
      [0, MIN],
      [11 * MIN, 12 * MIN],
    ]);
  });

  it('does not count the night a computer slept through', () => {
    const { timer, out, pass, sleep } = setup();
    timer.status('cx', 'working');
    pass(MIN);
    sleep(480 * MIN);
    timer.tick();
    pass(MIN);
    timer.status('cx', 'done');
    expect(out.map(([, iv]) => iv)).toEqual([
      [0, MIN],
      [481 * MIN, 482 * MIN],
    ]);
  });

  it('nor when the first thing after the sleep is that it is done', () => {
    const { timer, out, pass, sleep } = setup();
    timer.status('cx', 'working');
    pass(MIN);
    sleep(480 * MIN);
    timer.status('cx', 'done');
    expect(out).toEqual([['t1', [0, MIN]]]);
  });

  it('ends with its tab, and leaves other tabs alone', () => {
    const { timer, out, pass } = setup();
    timer.status('cx', 'working');
    timer.status('claude', 'working');
    pass(MIN);
    timer.close('cx');
    timer.close('claude');
    timer.close('cx');
    expect(out).toEqual([['t1', [0, MIN]]]);
  });

  it('ends when its tab was closed or its task finished, which says nothing', () => {
    const { timer, out, pass, shut } = setup();
    timer.status('cx', 'working');
    pass(MIN);
    shut();
    pass(20 * MIN);
    expect(out).toEqual([['t1', [0, MIN + 30_000]]]);
  });

  it('writes a long stretch down while it goes on, so a crash loses little', () => {
    const { timer, out, pass } = setup();
    timer.status('cx', 'working');
    pass(12 * MIN);
    expect(out).toEqual([
      ['t1', [0, 5 * MIN]],
      ['t1', [5 * MIN, 10 * MIN]],
    ]);
  });
});
