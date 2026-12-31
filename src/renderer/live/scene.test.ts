import { describe, expect, it } from 'vitest';
import {
  partKey,
  type LivePulse,
  type LiveRunning,
  type RunningService,
} from '../../shared/liveRunning';
import type { LiveBranch, LiveFacts, LiveRepo } from '../../shared/liveView';
import {
  sceneOf,
  splitRepo,
  type Moment,
  type Scene,
  type Stream,
} from './scene';

const NOW = Math.round(new Date(2026, 11, 29, 15).getTime() / 1000);
const HOUR = 3600;
const repo = (over: Partial<LiveRepo> = {}): LiveRepo => {
  const files = over.files ?? [
    ['src/app/a.ts', 300],
    ['src/server/b.ts', 400],
    ['README.md', 20],
  ];
  return {
    id: 'r1',
    name: 'shop',
    commit: 'c',
    marks: new Uint8Array(files.reduce((n, f) => n + f[1], 0) * 4).fill(1),
    changes: [],
    tags: [],
    ...over,
    files,
  };
};
const facts = (over: Partial<LiveFacts> = {}): LiveFacts => ({
  stamp: 's',
  project: 'Shop',
  readAt: NOW,
  repos: [repo()],
  pulls: [],
  failed: [],
  missing: [],
  ...over,
});
/** At the end of the recording. */
const end = (
  streams: Stream[],
  branches: LiveBranch[] | null = [],
): Moment => ({
  count: (of) => streams.filter(of).reduce((n, s) => n + s.events.length, 0),
  last: (of) => streams.find(of)?.events.at(-1) ?? null,
  fresh: () => null,
  branches,
  pulse: null,
});

describe('splitRepo', () => {
  it('goes into the folder that has most, down to where it branches', () => {
    expect(
      splitRepo('shop', repo().files).map((s) => [s.name, s.files]),
    ).toEqual([
      ['src/server', [1]],
      ['src/app', [0]],
      ['Everything else', [2]],
    ]);
  });

  it('keeps a small or flat repository whole', () => {
    expect(splitRepo('shop', [['a.ts', 5]])).toMatchObject([{ name: 'shop' }]);
    expect(splitRepo('shop', [])).toHaveLength(1);
    expect(
      splitRepo('shop', [
        ['src/a.ts', 5],
        ['src/b.ts', 9],
      ]),
    ).toMatchObject([{ name: 'shop', files: [0, 1] }]);
  });
});

describe('sceneOf', () => {
  it('gives each repository a block when there are more', () => {
    const s = sceneOf(
      facts({ repos: [repo(), repo({ id: 'r2', name: 'api' })] }),
    );
    expect(s.blocks.map((b) => b.name)).toEqual(['shop', 'api']);
    const ids = s.sheets.map((x) => `${x.repoId}/${x.path}`);
    expect(new Set(ids).size).toBe(6);
    expect(s.marks).toHaveLength(2 * 720 * 4);
  });

  it('makes a pulse of a merge, with the files it changed and its tile', () => {
    const s = sceneOf(
      facts({
        repos: [
          repo({
            changes: [
              {
                id: 'old',
                at: NOW - 30 * 24 * HOUR,
                who: 'you',
                title: 'Old',
                pull: null,
                files: [],
              },
              {
                id: 'abc',
                at: NOW - HOUR,
                who: 'bots',
                title: 'Faster (#7)',
                pull: 7,
                files: [0],
              },
            ],
          }),
        ],
        pulls: [
          {
            repoId: 'r1',
            id: 7,
            title: 'Faster',
            who: 'bots',
            opened: NOW - 2 * HOUR,
            ended: NOW - HOUR,
            merged: true,
          },
        ],
      }),
    );
    const app = s.blocks.find((b) => b.name === 'src/app')!;
    const merged = s.streams.find((x) => x.to === 'below')!;
    expect(merged).toMatchObject({ from: app.key, color: 'green' });
    const [e] = merged.events;
    expect(s.sheets[e!.sheets[0]!]!.path).toBe('src/app/a.ts');
    expect(s.sheets[e!.tile!]!.text).toEqual(['#7  14:00', 'Faster']);
    // Opened in the block it changed later.
    expect(s.streams.find((x) => x.from === 'bots')!.to).toBe(app.key);
    expect(s.sheets.filter((x) => x.kind === 'tile')).toHaveLength(2);
    expect(s.lid({ key: 'bots', look: 'card' }, end(s.streams))).toEqual({
      big: '1',
      unit: 'pull request',
      rows: [{ text: '1 merged', tone: 'dim' }],
    });
  });

  it('says who writes, and what waits', () => {
    const s = sceneOf(facts());
    const branch: LiveBranch = {
      key: 'k',
      taskId: 't',
      repoId: 'r1',
      title: 'Wrong VAT',
      who: 'bot',
      waiting: false,
      building: true,
      files: [{ path: 'src/app/a.ts', changed: [[0, 1]], marks: null }],
      pages: [],
    };
    const app = s.blocks.find((b) => b.name === 'src/app')!;
    expect(
      s.lid({ key: app.key, look: 'block' }, end([], [branch])).rows[0]!.text,
    ).toBe('A bot is writing here');
    expect(s.status(end([], [branch])).text).toBe('A bot works on: Wrong VAT');
    expect(
      s.status(end([], [{ ...branch, building: false, waiting: true }])).text,
    ).toBe('One branch waits for a person.');
  });

  it('draws a project without code or tracker', () => {
    const s = sceneOf(facts({ repos: [] }));
    expect(s.blocks).toEqual([]);
    expect(s.cards.map((c) => c.key)).toEqual(['you', 'failed', 'releases']);
    expect(s.clock.length).toBe(30);
  });
});

describe('what runs', () => {
  const usual = { perDay: 1440, ms: 100, fails: 1, quiet: false };
  const service = (
    name: string,
    over: Partial<RunningService> = {},
  ): RunningService => ({
    key: `service ${name}`,
    name,
    usual,
    logs: true,
    routes: [{ name: 'GET /cart', ...usual }],
    otherRoutes: 0,
    moreRoutes: [],
    page: null,
    calls: [],
    code: { is: 'unknown' },
    ...over,
  });
  const inShop = {
    code: { is: 'repository', repoId: 'r1' },
  } as const;
  const running: LiveRunning = {
    brainId: 'b1',
    environments: [{ slug: 'prod', name: 'prod' }],
    slug: 'prod',
    name: 'prod',
    asks: true,
    services: [
      service('web', {
        ...inShop,
        calls: [
          { to: 'service orders', ...usual },
          { to: 'system database db', ...usual },
        ],
      }),
      service('orders', inShop),
      service('mail', { usual: null, routes: [], logs: false }),
    ],
    systems: [{ key: 'system database db', name: 'db', kind: 'database' }],
    missing: [],
  };
  const pulse = (failed: number): LivePulse => ({
    slug: 'prod',
    from: 0,
    to: 600,
    services: { 'service web': { times: 200, failed, ms: 90 } },
    routes: {
      [partKey('service web', 'GET /cart')]: { times: 200, failed, ms: 90 },
    },
    calls: {},
    problem: null,
  });
  const scene = () =>
    sceneOf(
      facts({ repos: [repo(), repo({ id: 'r2', name: 'tools' })] }),
      running,
    );

  it('is one block of code under all services that come from it', () => {
    const s = scene();
    expect(s.blocks.map((b) => b.name)).toEqual(['shop', 'tools']);
    const looks = (key: string) =>
      s.panes.filter((p) => p.key.endsWith(key)).map((p) => [p.look, p.stays]);
    expect(looks('service web')).toEqual([
      ['routes', false],
      ['service', false],
    ]);
    // Nothing lies under it: its figures stay.
    expect(looks('service mail')).toEqual([['service', true]]);
    // Code has no figures over it, on its own neither: it would look like a service.
    expect(looks('r1:0')).toEqual([]);
    expect(looks('r2:0')).toEqual([]);
    expect(s.calls).toHaveLength(2);
    expect(s.place).toBe('prod');
  });

  it('has what people and bots did on it only when that is asked for', () => {
    const change = {
      id: 'c1',
      at: NOW - HOUR,
      who: 'you' as const,
      title: 'New',
      pull: null,
      files: [0],
    };
    const of = (hasWork: boolean) =>
      sceneOf(
        facts({ repos: [repo({ changes: [change] })] }),
        running,
        hasWork,
      );
    const tiles = (s: Scene) => s.sheets.filter((x) => x.kind === 'tile');
    expect(tiles(of(false))).toEqual([]);
    expect(of(false).cards).toEqual([]);
    expect(of(false).way('r1:0', 'below', null)).toBeNull();
    expect(tiles(of(true)).length).toBeGreaterThan(0);
    expect(of(true).cards.length).toBeGreaterThan(0);
    expect(of(true).place).not.toBe(of(false).place);
    // Without anything that runs there is nothing else to show.
    expect(sceneOf(facts()).cards.length).toBeGreaterThan(0);
  });

  it('says why there is no code under a service, and why code is on its own', () => {
    const of = (code: RunningService['code']) => {
      const s = sceneOf(
        facts({ repos: [repo(), repo({ id: 'r2', name: 'tools' })] }),
        { ...running, services: [service('web', { code })] },
      );
      const { rows } = s.lid(
        { key: 'service web', look: 'service' },
        { ...end(s.streams), pulse: pulse(2) },
      );
      return [rows.slice(3).map((r) => r.text), s.notes.map((n) => n.text)];
    };
    const nowhere = ['Code that runs nowhere we know of'];
    expect(of({ is: 'unknown' })).toEqual([
      ['Its code: nobody said yet'],
      ['Code: nobody said yet in which service it runs'],
    ]);
    expect(of({ is: 'not-ours' })).toEqual([['Not our code'], nowhere]);
    expect(of({ is: 'repository', repoId: null })).toEqual([
      ['Its code is not on this computer'],
      nowhere,
    ]);
    expect(of(inShop.code)).toEqual([[], nowhere]);
  });

  it('says what goes on beside what is usual, and only at Now', () => {
    const s = scene();
    const at = (p: LivePulse | null): Moment => ({
      ...end(s.streams),
      pulse: p,
    });
    expect(
      s.lid({ key: 'service web', look: 'service' }, at(null)),
    ).toMatchObject({
      big: '1,440',
      unit: 'requests a day',
    });
    expect(
      s.lid({ key: 'service web', look: 'service' }, at(pulse(2))),
    ).toMatchObject({
      big: '20',
      unit: 'requests a minute',
      rows: [
        { text: '1% fail', tone: 'plain' },
        { text: '90 ms, usually 100 ms' },
        { text: 'Usually 1,440 a day' },
      ],
    });
    expect(
      s.lid({ key: 'service web', look: 'service' }, at(pulse(2))).isBad,
    ).toBe(false);
    expect(
      s.lid({ key: 'service web', look: 'service' }, at(pulse(40))).isBad,
    ).toBe(true);
    expect(s.status(at(pulse(40)))).toEqual({
      text: 'Of 3 services 1 fails more than usual.',
      tone: 'bad',
    });
    expect(
      s.lid({ key: 'service web', look: 'routes' }, at(pulse(40))).routes,
    ).toEqual([
      {
        name: 'GET /cart',
        text: '20 a minute, 90 ms, 20% fail',
        share: 1,
        tone: 'bad',
      },
    ]);
    expect(s.lid({ key: 'service mail', look: 'service' }, at(null)).unit).toBe(
      'It has no log',
    );
    expect(
      s.lid({ key: 'system database db', look: 'small' }, at(null)).rows[0]!
        .text,
    ).toBe('database');
  });

  it('has the steps above it, each with a way to who does it', () => {
    const services = running.services.map((s) => ({ ...s, page: s.name }));
    const recipe = {
      version: 1 as const,
      at: '7',
      steps: [
        {
          name: 'Pay',
          about: 'Takes the money.',
          parts: [{ service: 'orders', routes: null }],
        },
        {
          name: 'Browse',
          about: '',
          parts: [{ service: 'web', routes: ['GET /cart'] }],
        },
      ],
      names: { web: 'The shop' },
      knew: [],
    };
    const s = sceneOf(facts(), { ...running, services }, false, recipe);
    expect(s.panes.filter((p) => p.look === 'step').map((p) => p.name)).toEqual(
      ['Pay', 'Browse', 'Not in a step'],
    );
    expect(s.steps.map((x) => x.to.map((t) => t.key))).toEqual([
      ['service orders'],
      ['service web'],
      [],
    ]);
    // An order between steps, and none to what is in no step.
    expect(s.steps.map((x) => x.next !== null)).toEqual([true, false, false]);
    expect(s.place).toBe('prod/7');
    expect(s.home).toHaveLength(2);
    const at = (p: LivePulse | null) => ({ ...end(s.streams), pulse: p });
    const lid = (key: string, p: LivePulse | null) =>
      s.lid({ key, look: 'step' }, at(p));
    expect(lid('step 1', pulse(40))).toMatchObject({
      isBad: true,
      big: '20',
      unit: 'requests a minute',
      rows: [{ text: 'GET /cart: 20% fail, usually 1%', tone: 'bad' }],
    });
    expect(lid('step 0', null)).toMatchObject({
      big: '1,440',
      rows: [{ text: '100 ms, 1% fail' }, { text: 'Takes the money.' }],
    });
    expect(lid('step none', null).rows[0]!.text).toBe('mail');
    expect(s.lid({ key: 'service web', look: 'service' }, at(null)).under).toBe(
      'web',
    );
    expect(s.status(at(pulse(40))).text).toBe(
      'Of 2 steps 1 fails more than usual.',
    );
    // Behind "Show the work" it is about the work.
    expect(
      sceneOf(facts(), { ...running, services }, true, recipe).steps,
    ).toEqual([]);
  });

  it('draws what runs of a project without code here', () => {
    const s = sceneOf(facts({ repos: [] }), running);
    expect(s.blocks).toEqual([]);
    expect(s.services).toHaveLength(3);
    expect(s.panes.every((p) => p.rect.every(Number.isFinite))).toBe(true);
  });
});
