import { describe, expect, it } from 'vitest';
import {
  partKey,
  type LivePulse,
  type LiveRunning,
  type Now,
  type RunningService,
  type Usual,
} from '../../shared/liveRunning';
import type { LiveRecipe } from '../../shared/liveSteps';
import { healthOf } from './health';
import { outsideOf, stateOf, stepsOf, withNames, withSteps } from './steps';

const usual = (perDay: number, ms = 50): Usual => ({
  perDay,
  ms,
  fails: 1,
  quiet: false,
});
const service = (
  name: string,
  routes: string[],
  over: Partial<RunningService> = {},
): RunningService => ({
  key: name,
  name,
  page: `page/${name}`,
  usual: usual(14_400 * Math.max(1, routes.length)),
  logs: true,
  routes: routes.map((r) => ({ name: r, ...usual(14_400) })),
  moreRoutes: [],
  otherRoutes: 0,
  calls: [],
  code: { is: 'unknown' },
  ...over,
});
const running: LiveRunning = {
  brainId: 'b1',
  environments: [],
  slug: 'prod',
  name: 'prod',
  asks: true,
  services: [
    service('shop', ['order', 'pay'], {
      moreRoutes: [{ name: 'refund', ...usual(14_400, 100) }],
    }),
    service('courier', ['track']),
    service('mail', [], { usual: null, logs: false }),
    service('cron', ['tick']),
  ],
  systems: [],
  missing: [],
};
const recipe: LiveRecipe = {
  version: 1,
  at: '1',
  steps: [
    {
      name: 'Order',
      about: '',
      parts: [{ service: 'page/shop', routes: ['order', 'old name'] }],
    },
    {
      name: 'Pay',
      about: '',
      parts: [{ service: 'page/shop', routes: ['pay', 'refund'] }],
    },
    {
      name: 'Deliver',
      about: '',
      parts: [
        { service: 'page/courier', routes: null },
        { service: 'page/mail', routes: null },
      ],
    },
    { name: 'Return', about: '', parts: [{ service: 'page/x', routes: null }] },
  ],
  names: { 'page/courier': 'The van' },
  knew: [],
};
const now = (times: number, failed = 0, ms: number | null = 50): Now => ({
  times,
  failed,
  ms,
});
const pulse = (
  services: Record<string, Now>,
  routes: Record<string, Now>,
): LivePulse => ({
  slug: 'prod',
  from: 0,
  to: 600,
  services,
  routes,
  calls: {},
  problem: null,
});
const calm = {
  services: { shop: now(300), courier: now(100), cron: now(100) },
  routes: {
    [partKey('shop', 'order')]: now(100),
    [partKey('shop', 'pay')]: now(100),
    [partKey('shop', 'refund')]: now(100, 0, 110),
    [partKey('courier', 'track')]: now(100),
  },
};
const steps = stepsOf(running, recipe);

describe('steps', () => {
  it('are made of what runs here, and tell what is in none', () => {
    expect(
      steps.map((s) =>
        s.parts.map((p) => [p.service.name, p.routes?.map((r) => r.name)]),
      ),
    ).toEqual([
      [['shop', ['order']]],
      [['shop', ['pay', 'refund']]],
      [
        ['courier', undefined],
        ['mail', undefined],
      ],
      [],
    ]);
    expect(outsideOf(running, recipe).map((s) => s.name)).toEqual(['cron']);
    expect(withNames(running, recipe).services[1]).toMatchObject({
      name: 'The van',
      logName: 'courier',
    });
  });

  it('add up their routes, and leave out a service without a log', () => {
    const p = pulse(calm.services, calm.routes);
    expect(stateOf(steps[1]!, p)).toMatchObject({
      tone: 'good',
      why: null,
      now: { times: 200, failed: 0, ms: 80 },
      usual: { perDay: 28_800, ms: 75 },
    });
    expect(stateOf(steps[2]!, p).now).toEqual(now(100));
    expect(stateOf(steps[2]!, null)).toMatchObject({
      tone: 'plain',
      now: null,
    });
    expect(stateOf(steps[3]!, p)).toMatchObject({ tone: 'dim', usual: null });
  });

  it('are red for one route that fails, though the service does not, and only that step', () => {
    const p = pulse(
      { ...calm.services, shop: now(3000, 10) },
      { ...calm.routes, [partKey('shop', 'pay')]: now(100, 10) },
    );
    expect(stateOf(steps[0]!, p).tone).toBe('good');
    expect(stateOf(steps[1]!, p)).toMatchObject({
      tone: 'bad',
      why: 'pay: 10% fail, usually 1%',
      causes: ['shop'],
    });
    const all = healthOf(running, p);
    expect(all.says.tone).toBe('good');
    const h = withSteps(all, steps, p);
    expect(h.says).toEqual({
      text: 'Of 4 steps 1 fails more than usual.',
      tone: 'bad',
    });
    expect(h.findings[0]).toMatchObject({
      title: 'Pay fails more',
      ends: ['shop'],
    });
  });

  it('say it instead of their service, and a service in no step says it itself', () => {
    const p = pulse(
      { ...calm.services, courier: now(100, 50), cron: now(100, 40) },
      { ...calm.routes, [partKey('courier', 'track')]: now(100, 50) },
    );
    const h = withSteps(healthOf(running, p), steps, p);
    expect(h.findings.map((f) => f.title)).toEqual([
      'Deliver fails more',
      'cron fails more',
    ]);
  });

  it('are amber for a part that is slower or silent', () => {
    const slow = pulse(
      { ...calm.services, courier: now(100, 0, 400) },
      calm.routes,
    );
    expect(stateOf(steps[2]!, slow)).toMatchObject({
      tone: 'wait',
      is: 'slower',
      why: 'courier: 400 ms, usually 50 ms',
    });
    const still = pulse(calm.services, {
      ...calm.routes,
      [partKey('shop', 'order')]: now(0, 0, null),
    });
    expect(stateOf(steps[0]!, still)).toMatchObject({
      tone: 'wait',
      is: 'silent',
    });
    expect(withSteps(healthOf(running, still), steps, still).says.text).toBe(
      'Of 4 steps 1 is slower or silent.',
    );
  });

  it('change nothing without figures of now', () => {
    const h = healthOf(running, null);
    expect(withSteps(h, steps, null)).toBe(h);
  });
});
