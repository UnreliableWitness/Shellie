import { describe, expect, it } from 'vitest';
import {
  partKey,
  type LivePulse,
  type LiveRunning,
  type Now,
  type RunningService,
  type Usual,
} from '../../shared/liveRunning';
import { healthOf } from './health';

const usual = (perDay: number, ms = 50, fails = 1): Usual => ({
  perDay,
  ms,
  fails,
  quiet: false,
});
const service = (
  name: string,
  perDay: number,
  calls: [to: string, perDay: number, ms?: number][] = [],
): RunningService => ({
  key: name,
  name,
  usual: usual(perDay),
  logs: true,
  routes: [],
  otherRoutes: 0,
  moreRoutes: [],
  page: null,
  calls: calls.map(([to, n, ms]) => ({ to, ...usual(n, ms) })),
  code: { is: 'unknown' },
});
const running: LiveRunning = {
  brainId: 'b1',
  environments: [],
  slug: 'prod',
  name: 'prod',
  asks: true,
  services: [
    service('web', 144_000, [
      ['api', 100_000],
      ['mail', 100, 900],
    ]),
    service('api', 100_000, [
      ['db', 200_000, 5],
      // Back to where it came from: the path ends all the same.
      ['web', 300_000],
    ]),
    service('mail', 100),
  ],
  systems: [{ key: 'db', name: 'db', kind: 'database' }],
  missing: [],
};
const now = (times: number, failed = 0, ms: number | null = 50): Now => ({
  times,
  failed,
  ms,
});
const pulse = (over: Partial<LivePulse> = {}): LivePulse => ({
  slug: 'prod',
  from: 0,
  to: 600,
  services: { web: now(1000), api: now(700), mail: now(1) },
  routes: {},
  calls: {
    [partKey('web', 'api')]: now(700),
    [partKey('web', 'mail')]: now(1),
    [partKey('api', 'db')]: now(1400, 0, 5),
    [partKey('api', 'web')]: now(0, 0, null),
  },
  problem: null,
  ...over,
});
const titles = (p: LivePulse | null) =>
  healthOf(running, p).findings.map((f) => f.title);

describe('what stands out', () => {
  it('follows the busiest path to its end, also around a circle', () => {
    const h = healthOf(running, null);
    expect([...h.path]).toEqual([partKey('web', 'api'), partKey('api', 'db')]);
    expect(h.findings.map((f) => [f.title, f.text])).toEqual([
      ['A slow call', 'web to mail: 900 ms'],
      ['The busiest path', 'web to api to db, 144,000 requests a day'],
    ]);
  });

  it('is warmest where most of the traffic is', () => {
    const { heat } = healthOf(running, pulse());
    expect(heat.get('web')).toBe(1);
    expect(heat.get('api')!).toBeLessThan(1);
    expect(heat.get('mail')!).toBeLessThan(heat.get('api')!);
    expect(heat.get(partKey('api', 'web'))).toBe(0);
  });

  it('puts what fails first, then what is slower, then what is silent', () => {
    const p = pulse({
      services: {
        web: now(1000, 200),
        api: now(700, 0, 120),
        mail: now(0, 0, null),
      },
    });
    expect(titles(p).slice(0, 2)).toEqual(['web fails more', 'api is slower']);
    expect(healthOf(running, p).says).toEqual({
      text: 'Of 3 services 1 fails more than usual, 1 is slower.',
      tone: 'bad',
    });
    // Of one that gets a request now and then no silence is told.
    expect(titles(p).join()).not.toContain('silent');
    expect(
      titles(
        pulse({ services: { web: now(1000), api: now(0), mail: now(0) } }),
      ),
    ).toContain('api is silent');
  });

  it('tells of a call that fails once, not as a slow one too', () => {
    const key = partKey('web', 'mail');
    const h = healthOf(
      running,
      pulse({ calls: { ...pulse().calls, [key]: now(20, 10, 900) } }),
    );
    expect(h.findings.filter((f) => f.key === key)).toMatchObject([
      { tone: 'bad', tag: '50% fail', ends: ['web', 'mail'] },
    ]);
    expect(h.slow.has(key)).toBe(true);
  });

  it('says so when nothing is worse, and has nothing to say of nothing', () => {
    expect(healthOf(running, pulse()).says.tone).toBe('good');
    const none = healthOf({ ...running, services: [], systems: [] }, null);
    expect(none.findings).toEqual([]);
    expect(none.heat.size).toBe(0);
  });
});
