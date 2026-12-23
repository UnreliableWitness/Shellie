import { describe, expect, it, vi } from 'vitest';
import type { SetupStepDef } from '../../../shared/types';
import type { SetupOutcome, SetupWatch } from '../../tasks/taskSetup';
import { aBuild } from '../../test-helpers/build';
import { testTask } from '../../test-helpers/task';
import type { BuildTeller, MaskPart } from './buildLive';
import { followSetup, setupOverdue } from './setupWatch';
import { createSteps, type StepsDeps } from './steps';

const mask: MaskPart = (data, _carry, _final) => ({
  text: data.replaceAll('hunter22', '[KEY]'),
  carry: '',
});
const b = aBuild({ step: 'task', setUp: false });

/** Writes down what is told. */
const teller = () => {
  const told: string[] = [];
  const say =
    (what: string) =>
    (_b: unknown, x?: unknown): void => {
      told.push(`${what} ${typeof x === 'string' ? x : JSON.stringify(x)}`);
    };
  return {
    told,
    live: {
      phase: (_b, p) => told.push(`phase ${p.what}`),
      came: say('came'),
      part: say('part'),
      partCame: say('partCame'),
      command: (_b, c) => told.push(`command ${c.terminalId ?? '-'}`),
      print: () => undefined,
      printed: () => 'waiting for the lock',
      agent: () => undefined,
      saved: () => undefined,
      flush: async () => undefined,
    } as BuildTeller,
  };
};

describe('what the setup of a task does', () => {
  const follow = () => {
    const { told, live } = teller();
    let w: SetupWatch | null = null;
    followSetup(live, b, {
      watch: (x) => {
        w = x;
        return () => undefined;
      },
      mask,
      leftMs: () => 1000,
    });
    return { told, w: w as unknown as SetupWatch };
  };

  it('is the worktree, then each step, then each command of the tab', () => {
    const { told, w } = follow();
    const step = (kind: SetupStepDef['kind'], label: string) => {
      const def = { kind, label, detail: '' };
      w.step({ def, status: 'running' });
      w.step({ def, status: 'done', ms: 5 });
    };
    step('fetch', 'Fetch base');
    step('copy', 'Copy files');
    w.tab('tab1', ['npm ci --key hunter22', 'npm run build', 'npm run lint']);
    w.print('$ npm ci --key hun');
    w.print('ter22\r\n$ tsc -p .\r\nadded 3\r\n');
    // What a tool prints like a command is none.
    w.print('$ npm run lint\r\n\x1b[1m$ npm run build\x1b[0m\r\n');
    expect(told).toEqual([
      'phase worktree',
      'part Fetch base',
      'partCame {}',
      'phase setup',
      'part Copy files',
      'partCame {}',
      'phase setup',
      'command tab1',
      'part npm ci --key [KEY] (1 of 3)',
      'part npm run build (2 of 3)',
    ]);
  });

  it('knows a tab that is started again', () => {
    const { told, w } = follow();
    w.tab('tab1', ['npm ci', 'npm test']);
    w.print('$ npm ci\n$ npm test\n$ npm ci\n');
    expect(told.filter((t) => t.startsWith('part'))).toEqual([
      'part npm ci (1 of 2)',
      'part npm test (2 of 2)',
      'part npm ci (1 of 2)',
    ]);
  });
});

describe('the time a setup has', () => {
  const steps = (
    outcomes: ((signal: AbortSignal) => Promise<SetupOutcome>)[],
    setupMaxMs = 40,
  ) => {
    const stopSetup = vi.fn(async () => undefined);
    const setupAgain = vi.fn(async () => undefined);
    const { live, told } = teller();
    const s = createSteps({
      services: {
        setup: {
          setupDone: (_id: string, signal: AbortSignal) =>
            outcomes.shift()!(signal),
          watchSetup: () => () => undefined,
          stopSetup,
        },
        leaks: { prepare: async () => undefined, mask },
      },
      tasks: () => [testTask({ id: 't1' })],
      setupAgain,
      live,
      setupMaxMs,
      now: Date.now,
    } as unknown as StepsDeps);
    return { s, stopSetup, setupAgain, told };
  };
  const never = (signal: AbortSignal) =>
    new Promise<SetupOutcome>((resolve) =>
      signal.addEventListener('abort', () =>
        resolve({ ok: false, reason: 'Waiting for the setup was stopped.' }),
      ),
    );
  const on = () => new AbortController().signal;

  it('ends it with what it printed last, when it is over', async () => {
    const { s, stopSetup } = steps([never]);
    const done = await s.setupDone(b, on());
    expect(done).toEqual({
      ok: false,
      reason: setupOverdue(40, 'waiting for the lock'),
      tookMs: 40,
    });
    expect(stopSetup).toHaveBeenCalledWith('t1');
    expect(setupOverdue(3_600_000, 'waiting for the lock')).toBe(
      'The setup was not done after 60 minutes. The last it printed: waiting for the lock',
    );
    expect(setupOverdue(3_600_000, null)).toBe(
      'The setup was not done after 60 minutes.',
    );
  });

  it('goes on counting after a stop, and says how long it was', async () => {
    const { s, stopSetup } = steps([never, never], 10_000);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 30);
    const first = await s.setupDone({ ...b, setupMs: 5000 }, stop.signal);
    expect(first.ok).toBe(false);
    expect(first.tookMs).toBeGreaterThanOrEqual(5020);
    expect(first.tookMs).toBeLessThan(9000);
    expect(stopSetup).not.toHaveBeenCalled();
    const over = await s.setupDone({ ...b, setupMs: 10_000 }, on());
    expect(over).toMatchObject({ ok: false, tookMs: 10_000 });
    expect(stopSetup).toHaveBeenCalledTimes(1);
  });

  it('is whole again for a setup that runs anew', async () => {
    const { s, setupAgain, stopSetup } = steps(
      [
        async () => ({ ok: false, reason: 'Cut off.', cutOff: true }),
        async () => ({ ok: true }),
      ],
      10_000,
    );
    const done = await s.setupDone({ ...b, setupMs: 9_999 }, on());
    expect(done.ok).toBe(true);
    expect(done.tookMs).toBeLessThan(1000);
    expect(setupAgain).toHaveBeenCalledTimes(1);
    expect(stopSetup).not.toHaveBeenCalled();
  });
});
