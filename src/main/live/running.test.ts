import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureConfig } from '../../shared/brainAzure';
import { isWorse, partKey, RUNNING } from '../../shared/liveRunning';
import { withTraffic } from '../../shared/running';
import type { AzRun } from '../brain/azure/az';
import { runningIn, writeRunningPages } from '../brain/azure/traffic/disk';
import { renderTraffic } from '../brain/azure/traffic/files';
import type { ServiceTraffic } from '../brain/azure/traffic/model';
import { cleanupTempRepos, makeRepo } from '../test-helpers/gitRepo';
import { createRunning, createRunningHere, type RunningDeps } from './running';

const SUB = '00000000-0000-0000-0000-000000000000';
const LOG = `/subscriptions/${SUB}/resourceGroups/rg/providers/microsoft.insights/components/log`;
const NOW = Date.UTC(2026, 11, 30, 10, 20, 30);
const usual = { perDay: 1000, ms: 100, fails: 1 };
const service = (
  name: string,
  over: Partial<ServiceTraffic> = {},
): ServiceTraffic => ({
  service: name,
  logged: `${name}-prod`,
  file: null,
  answered: [],
  routes: [],
  otherRoutes: 0,
  calls: [],
  otherSystems: 0,
  ...over,
});
const REPO = 'wiki/shellie-repo-shop.md';

describe('what runs, for the live view', () => {
  let brain: string;
  let config: AzureConfig;
  let deps: RunningDeps;
  let now: number;
  /** What the log answers: rows by the first word of the question. */
  let log: { requests: unknown[][]; dependencies: unknown[][]; status: number };
  const asked: string[] = [];
  const ran: string[] = [];

  const environment = (name: string, on = true) =>
    withTraffic(
      {
        name,
        subscriptionId: SUB,
        subscriptionName: 'Shop',
        resourceGroups: ['rg'],
      },
      on,
    );
  const put = (env: string, s: ServiceTraffic) => {
    const file = path.join(
      brain,
      `sources/azure/${env}/traffic/${s.service}.md`,
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, renderTraffic(s, env));
  };
  const answer = (service_: string, repo: string) =>
    writeRunningPages(
      brain,
      config,
      '2026-12-30',
      new Map([[`wiki/shellie-service-${service_}.md`, repo]]),
    );
  const row = (app: string, name: string[], times: number, failed: number) => [
    app,
    ...name,
    times,
    failed,
    90,
    '2026-12-30T10:12:00Z',
  ];

  beforeEach(async () => {
    brain = makeRepo('brain');
    fs.mkdirSync(path.join(brain, 'wiki'));
    fs.writeFileSync(
      path.join(brain, REPO),
      '---\ntitle: Shop\ntype: shellieRepository\naddress: https://dev.azure.com/a/b/_git/my%20shop\n---\n\n# Shop\n',
    );
    config = { environments: [environment('dev'), environment('prod')] };
    now = NOW;
    asked.length = ran.length = 0;
    log = { requests: [], dependencies: [], status: 200 };
    put('dev', service('shop'));
    put(
      'prod',
      service('shop', {
        routes: [
          { name: 'GET /cart', ...usual },
          { name: 'POST /pay', ...usual, perDay: 3000, ms: 300 },
        ],
        calls: [
          { to: { is: 'service', name: 'orders' }, ...usual },
          {
            to: {
              is: 'system',
              name: 'pay.example.com',
              kind: 'outside system',
              file: null,
            },
            ...usual,
          },
        ],
        answered: [
          { host: 'orders.internal.net', by: [{ service: 'orders-prod' }] },
        ],
      }),
    );
    put('prod', service('orders', { quiet: '2026-12-01' }));
    await answer('shop', REPO);
    const run: AzRun = async (args) => {
      ran.push(args.slice(0, 2).join(' '));
      const ok = (v: unknown) => ({
        code: 0,
        stdout: JSON.stringify(v),
        stderr: '',
      });
      if (args[1] === 'get-access-token') return ok({ accessToken: 'pass' });
      if (args[1] === 'show')
        return ok({
          properties: { AppId: '11111111-1111-1111-1111-111111111111' },
        });
      return ok([
        {
          id: LOG,
          name: 'log',
          type: 'microsoft.insights/components',
          location: 'x',
          tags: {},
        },
      ]);
    };
    deps = {
      brain: () => ({ id: 'b1', path: brain }),
      config: async () => config,
      repositories: async () => new Map([['my shop', 'r1']]),
      run,
      fetcher: (async (_url: string, init: RequestInit) => {
        const { query } = JSON.parse(String(init.body)) as { query: string };
        asked.push(query);
        const isRoutes = query.startsWith('requests');
        const names = isRoutes
          ? ['app', 'name', 'times', 'failed', 'ms', 'seen', 'absent']
          : [
              'app',
              'host',
              'database',
              'what',
              'times',
              'failed',
              'ms',
              'seen',
            ];
        return new Response(
          JSON.stringify({
            tables: [
              {
                columns: names.map((name) => ({ name })),
                rows: isRoutes ? log.requests : log.dependencies,
              },
            ],
          }),
          { status: log.status },
        );
      }) as unknown as typeof fetch,
      now: () => now,
    };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    cleanupTempRepos();
  });

  it('opens at the environment people use, with whose code each service is', async () => {
    const r = (await createRunning(deps).running('c1', null))!;
    expect(r).toMatchObject({ slug: 'prod', asks: true, brainId: 'b1' });
    expect(r.environments.map((e) => e.name)).toEqual(['dev', 'prod']);
    const shop = r.services.find((s) => s.name === 'shop')!;
    expect(shop.code).toEqual({
      is: 'repository',
      repoId: 'r1',
    });
    expect(shop.usual).toEqual({
      perDay: 4000,
      ms: 250,
      fails: 1,
      quiet: false,
    });
    expect(shop.routes.map((x) => x.name)).toEqual(['POST /pay', 'GET /cart']);
    expect(r.services.find((s) => s.name === 'orders')).toMatchObject({
      usual: null,
      code: { is: 'unknown' },
    });
    expect(r.systems.map((s) => s.name)).toEqual(['pay.example.com']);
    expect(new Set(shop.calls.map((c) => c.to))).toEqual(
      new Set([
        r.services.find((s) => s.name === 'orders')!.key,
        r.systems[0]!.key,
      ]),
    );
    expect(ran).toEqual([]);
  });

  it('takes the one asked for, and the usual one for one that is gone', async () => {
    const running = createRunning(deps);
    expect((await running.running('c1', 'dev'))!.slug).toBe('dev');
    expect((await running.running('c1', 'gone'))!.slug).toBe('prod');
    expect(
      await createRunning({ ...deps, brain: () => null }).running('c1', null),
    ).toBeNull();
  });

  it('has the services of a design however little they are used, with their pages and all routes', async () => {
    for (let i = 0; i < RUNNING.services; i++)
      put(
        'prod',
        service(`busy${i}`, { routes: [{ name: 'GET /', ...usual }] }),
      );
    const routes = Array.from({ length: RUNNING.routes + 2 }, (_, i) => ({
      name: `GET /${i}`,
      ...usual,
      perDay: 10 - i / 10,
    }));
    put('prod', service('refunds', { routes }));
    await answer('shop', REPO);
    const page = 'wiki/shellie-service-refunds.md';
    const of = async () =>
      (await createRunning(deps).running('c1', 'prod'))!.services;
    const isIt = (s: { name: string }) => s.name === 'refunds';
    expect(await of()).toHaveLength(RUNNING.services);
    expect((await of()).some(isIt)).toBe(false);
    deps = { ...deps, wanted: async () => new Set([page]) };
    const refunds = (await of()).find(isIt)!;
    expect(refunds.page).toBe(page);
    expect(refunds.routes).toHaveLength(RUNNING.routes);
    expect(refunds.moreRoutes).toHaveLength(2);
    expect(refunds.otherRoutes).toBe(2);
  });

  it('tells what goes on by the brain’s own names, and nothing it has no name for', async () => {
    const running = createRunning(deps);
    log.requests = [
      [...row('shop-prod', ['GET /cart'], 50, 10), 0],
      [...row('shop-prod', ['GET /customer/ann'], 9, 0), 0],
      [...row('other', ['GET /x'], 9, 0), 0],
      // An api with many routes in one folder: none of them is taken for a value.
      ...Array.from({ length: 30 }, (_, i) => [
        ...row(
          'shop-prod',
          [`GET /${'abcdefghijklmnopqrstuvwxyzABCD'[i]}x`],
          1,
          0,
        ),
        0,
      ]),
    ];
    log.dependencies = [
      row('shop-prod', ['orders.internal.net', '', 'Http'], 40, 0),
    ];
    const r = (await running.running('c1', 'prod'))!;
    const shop = r.services.find((s) => s.name === 'shop')!;
    const orders = r.services.find((s) => s.name === 'orders')!;
    const p = (await running.pulse('c1', 'prod'))!;
    expect(p.problem).toBeNull();
    expect(new Date(p.from * 1000).toISOString()).toBe(
      '2026-12-30T10:05:00.000Z',
    );
    expect(new Date(p.to * 1000).toISOString()).toBe(
      '2026-12-30T10:15:00.000Z',
    );
    expect(asked[0]).toContain('datetime(2026-12-30T10:05:00.000Z)');
    expect(p.services).toEqual({
      [shop.key]: { times: 50, failed: 10, ms: 90 },
    });
    expect(p.routes[partKey(shop.key, 'POST /pay')]!.times).toBe(0);
    expect(p.calls).toEqual({
      [partKey(shop.key, orders.key)]: { times: 40, failed: 0, ms: 90 },
      [partKey(shop.key, r.systems[0]!.key)]: { times: 0, failed: 0, ms: null },
    });
    expect(JSON.stringify(p)).not.toMatch(/ann|other|pass/);
  });

  it('asks for a pass once in a while, not with every question', async () => {
    const running = createRunning(deps);
    await running.pulse('c1', 'prod');
    const first = ran.length;
    now += 60_000;
    await Promise.all([
      running.pulse('c1', 'prod'),
      running.pulse('c1', 'prod'),
    ]);
    expect(ran).toHaveLength(first);
    expect(asked).toHaveLength(4);
    now += 31 * 60_000;
    await running.pulse('c1', 'prod');
    expect(ran).toHaveLength(2 * first);
  });

  it('reads the brain once for the view and its figures, again later or once it changed', async () => {
    const read = vi.fn(runningIn);
    const here = createRunningHere(() => now, read);
    const running = createRunning({ ...deps, here });
    await Promise.all([
      running.running('c1', 'prod'),
      running.running('c1', 'prod'),
    ]);
    await running.pulse('c1', 'prod');
    expect(read).toHaveBeenCalledTimes(1);
    now += 90_000;
    await running.running('c1', 'prod');
    expect(read).toHaveBeenCalledTimes(2);
    here.clear();
    await running.running('c1', 'prod');
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('reads again after a read that failed', async () => {
    const read = vi.fn(runningIn).mockRejectedValueOnce(new Error('locked'));
    const running = createRunning({
      ...deps,
      here: createRunningHere(() => now, read),
    });
    await expect(running.running('c1', 'prod')).rejects.toThrow('locked');
    expect((await running.running('c1', 'prod'))!.slug).toBe('prod');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('asks nothing where nobody said yes', async () => {
    config = { environments: [environment('dev'), environment('prod', false)] };
    const running = createRunning(deps);
    expect((await running.running('c1', 'prod'))!.asks).toBe(false);
    expect(await running.pulse('c1', 'prod')).toBeNull();
    expect(await running.pulse('c1', 'gone')).toBeNull();
    expect(ran).toEqual([]);
  });

  it('says why there are no figures, and rests before it asks again', async () => {
    log.status = 403;
    const running = createRunning(deps);
    const p = (await running.pulse('c1', 'prod'))!;
    expect(p.problem).toBe('This sign-in may not read this log.');
    expect(p.services).toEqual({});
    const n = asked.length;
    log.status = 200;
    now += 60_000;
    expect((await running.pulse('c1', 'prod'))!.problem).not.toBeNull();
    expect(asked).toHaveLength(n);
    now += 5 * 60_000;
    expect((await running.pulse('c1', 'prod'))!.problem).toBeNull();
  });
});

describe('isWorse', () => {
  const u = { perDay: 1, ms: 1, fails: 4, quiet: false };
  it('is for clearly more than usual, not for one of a few', () => {
    expect(isWorse({ times: 2, failed: 1, ms: 1 }, u)).toBe(false);
    expect(isWorse({ times: 100, failed: 7, ms: 1 }, u)).toBe(false);
    expect(isWorse({ times: 100, failed: 8, ms: 1 }, u)).toBe(true);
    expect(isWorse({ times: 100, failed: 4, ms: 1 }, null)).toBe(false);
    expect(isWorse({ times: 0, failed: 0, ms: null }, null)).toBe(false);
  });
});
