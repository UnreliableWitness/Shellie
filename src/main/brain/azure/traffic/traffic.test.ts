import { describe, expect, it } from 'vitest';
import type { AzRun } from '../az';
import {
  askTraffic,
  LogFailed,
  MOST,
  openLog,
  QUESTIONS,
  type Answers,
  type CallRow,
  type LogAnswer,
  type RouteRow,
} from './ask';
import {
  parseTraffic,
  rateWords,
  renderTraffic,
  ownNames,
  timeWords,
} from './files';
import { measure, plainName } from './measure';
import type { ServiceTraffic } from './model';
import { hostsOf, type KnownResource } from './resources';
import { keepFigure, settle } from './settle';

const AT = '2026-12-29T06:00:00.000Z';
const SEEN = '2026-12-29T05:00:00.000Z';
const DAYS = new Set([0, 1, 2, 3, 4, 5, 6]);

const figures = {
  times: 7000,
  lately: 7000,
  failed: 0,
  ms: 120,
  days: DAYS,
  seen: SEEN,
};
const routeRow = (app: string, name: string, o: Partial<RouteRow> = {}) => ({
  app,
  name,
  absent: 0,
  ...figures,
  ...o,
});
const callRow = (app: string, host: string, o: Partial<CallRow> = {}) => ({
  app,
  host,
  database: '',
  what: 'HTTP',
  ...figures,
  ...o,
});
const answers = (o: Partial<Answers>): Answers => {
  const apps = new Set([
    ...(o.routes ?? []).map((r) => r.app),
    ...(o.calls ?? []).map((r) => r.app),
    ...(o.pairs ?? []).flatMap((p) => [p.app, p.other]),
  ]);
  return {
    services: [...apps].map((app) => ({ app, seen: SEEN })),
    routes: [],
    calls: [],
    pairs: [],
    cut: false,
    ...o,
  };
};
const resource = (
  name: string,
  type: string,
  hosts: string[] = [],
): KnownResource => ({
  file: `${type.split('/').at(-1)}-${name}.md`.toLowerCase(),
  name,
  type: type.toLowerCase(),
  hosts,
  images: [],
});
const APP = 'Microsoft.App/containerApps';

const measured = (
  a: Partial<Answers>,
  resources: KnownResource[] = [],
  known: ServiceTraffic[] = [],
  environment = 'dev',
  at = AT,
) => measure({ environment, answers: [answers(a)], resources, known, at });
const settled = (
  a: Partial<Answers>,
  o: {
    resources?: KnownResource[];
    known?: ServiceTraffic[];
    at?: string;
    before?: string;
  } = {},
) =>
  settle({
    known: o.known ?? [],
    measured: measured(a, o.resources, o.known, 'dev', o.at),
    files: new Set((o.resources ?? []).map((r) => r.file)),
    at: o.at ?? AT,
    before: o.before,
  });
const later = (days: number) =>
  new Date(Date.parse(AT) + days * 86_400_000).toISOString();

describe('the questions', () => {
  it('ask for no text, body, full address, person or place', () => {
    for (const q of Object.values(QUESTIONS))
      expect(q).not.toMatch(
        /\bdata\b|\burl\b|message|user_|client_|session|customDimensions|\*\s*$|city|country/i,
      );
  });

  const table = (names: string[], rows: unknown[][]): LogAnswer => ({
    tables: [{ columns: names.map((name) => ({ name })), rows }],
  });

  it('fail as a whole when one of them fails', async () => {
    await expect(
      askTraffic((q) =>
        q === QUESTIONS.pairs
          ? Promise.reject(new LogFailed('failed'))
          : Promise.resolve(table([], [])),
      ),
    ).rejects.toThrow(LogFailed);
  });

  it('fail when a log answered only a part', async () => {
    await expect(
      askTraffic(async (q) => ({
        ...table([], []),
        ...(q === QUESTIONS.routes && { error: { code: 'PartialError' } }),
      })),
    ).rejects.toThrow('only a part');
  });

  it('say so when an answer was cut', async () => {
    const got = await askTraffic(async (q) =>
      q === QUESTIONS.services
        ? table(
            ['app', 'times', 'seen'],
            Array.from({ length: MOST.services }, (_, i) => [`s${i}`, 1, SEEN]),
          )
        : table([], []),
    );
    expect(got.cut).toBe(true);
  });

  it('read days that come as text', async () => {
    const got = await askTraffic(async (q) =>
      q === QUESTIONS.calls
        ? table(
            [
              'app',
              'host',
              'database',
              'what',
              'times',
              'lately',
              'failed',
              'ms',
              'days',
              'seen',
            ],
            [
              [
                'shop',
                'a.example.com',
                '',
                'HTTP',
                9,
                3,
                0,
                null,
                '[0,3]',
                SEEN,
              ],
            ],
          )
        : table([], []),
    );
    expect(got.calls[0]).toMatchObject({ ms: null, days: new Set([0, 3]) });
  });
});

describe('openLog', () => {
  const az: AzRun = async (args) => ({
    code: 0,
    stderr: '',
    stdout: JSON.stringify(
      args[0] === 'account'
        ? { accessToken: 'pass-of-an-hour' }
        : { properties: { AppId: '00000000-0000-0000-0000-000000000001' } },
    ),
  });
  const answering = (status: number, body: unknown) =>
    (async () =>
      new Response(JSON.stringify(body), { status })) as typeof fetch;

  it('says that this sign-in may not read it, and never what the log answered', async () => {
    const read = await openLog(
      { run: az, fetcher: answering(403, { error: 'an.peeters@example.com' }) },
      'sub',
      '/log',
    );
    await expect(read('requests')).rejects.toMatchObject({
      problem: 'forbidden',
      message: 'This sign-in may not read this log.',
    });
  });
});

describe('plainName', () => {
  it.each([
    ['shop-api-prod', 'production', 'shop-api'],
    ['prod-shop-api', 'production', 'shop-api'],
    ['Shop.Api', 'dev', 'Shop.Api'],
    ['shop-emea', 'emea', 'shop'],
    ['dev', 'dev', 'dev'],
    ['product-api', 'prod', 'product-api'],
  ])('%s in %s is %s', (logged, environment, wanted) => {
    expect(plainName(logged, environment)).toBe(wanted);
  });
});

describe('hostsOf', () => {
  it('takes where a resource answers, and no address out of its settings', () => {
    expect(
      hostsOf({
        configuration: {
          ingress: { fqdn: 'Shop.internal.x.azurecontainerapps.io' },
        },
        template: {
          containers: [
            {
              env: [{ name: 'FILES_URL', value: 'https://files.example.com' }],
            },
          ],
        },
        enabledHostNames: [
          'shop.azurewebsites.net',
          'shop.scm.azurewebsites.net',
        ],
        primaryEndpoints: { blob: 'https://acct.blob.core.windows.net/' },
      }).sort(),
    ).toEqual([
      'acct.blob.core.windows.net',
      'shop.azurewebsites.net',
      'shop.internal.x.azurecontainerapps.io',
    ]);
  });
});

describe('what calls what', () => {
  const to = (m: ReturnType<typeof measured>, app: string) =>
    m.services
      .find((s) => s.logged === app)!
      .calls.map((c) => [c.to.is, c.to.name, c.named]);

  it('is a service when a call and the request that answered it belong together', () => {
    const m = measured({
      calls: [callRow('shop', 'files.example.com')],
      pairs: [
        {
          app: 'shop',
          other: 'files',
          host: 'files.example.com',
          what: 'HTTP',
          times: 100,
          logged: 100,
        },
      ],
    });
    expect(to(m, 'shop')).toEqual([['service', 'files', true]]);
  });

  it('stays that service on a day without such a pair', () => {
    const first = {
      calls: [callRow('shop', 'files.example.com')],
      pairs: [
        {
          app: 'shop',
          other: 'files',
          host: 'files.example.com',
          what: 'HTTP',
          times: 100,
          logged: 100,
        },
      ],
    };
    const known = settled(first);
    const m = measured(
      { calls: first.calls, routes: [routeRow('files', 'GET /a')] },
      [],
      known,
    );
    expect(to(m, 'shop')).toEqual([['service', 'files', true]]);
  });

  it('is a service when the address is exactly one resource’s, and a guess never is', () => {
    const files = resource('files', APP, ['files.x.azurecontainerapps.io']);
    const calls = [
      callRow('shop', 'files.x.azurecontainerapps.io'),
      callRow('shop', 'files'),
    ];
    const routes = [routeRow('files', 'GET /a')];
    expect(to(measured({ calls, routes }, [files]), 'shop')).toEqual([
      ['service', 'files', true],
    ]);
    // Two resources with one address: it says nothing of which.
    const twin = resource('files-2', APP, ['files.x.azurecontainerapps.io']);
    expect(
      to(measured({ calls: [calls[0]], routes }, [files, twin]), 'shop'),
    ).toEqual([['system', 'files.x.azurecontainerapps.io', true]]);
  });

  it('is a system by its resource: the database, not its server', () => {
    const m = measured(
      {
        calls: [
          callRow('shop', 'sql-shop.database.windows.net', {
            database: 'orders',
            what: 'SQL',
          }),
          callRow('shop', 'acct.blob.core.windows.net'),
          callRow('shop', 'acct.queue.core.windows.net'),
        ],
      },
      [
        resource('sql-shop', 'Microsoft.Sql/servers', [
          'sql-shop.database.windows.net',
        ]),
        resource('sql-shop/orders', 'Microsoft.Sql/servers/databases'),
        resource('acct', 'Microsoft.Storage/storageAccounts', [
          'acct.blob.core.windows.net',
          'acct.queue.core.windows.net',
        ]),
      ],
    );
    expect(m.services[0].calls.map((c) => c.to)).toEqual([
      {
        is: 'system',
        name: 'orders',
        kind: 'database',
        file: 'databases-sql-shop/orders.md',
      },
      {
        is: 'system',
        name: 'acct',
        kind: 'storage',
        file: 'storageaccounts-acct.md',
      },
    ]);
  });

  it('is the queue for both sides of a message', () => {
    const m = measured({
      calls: [
        callRow('shop', 'ns.servicebus.windows.net', {
          what: 'Azure Service Bus',
        }),
      ],
      pairs: [
        {
          app: 'shop',
          other: 'mailer',
          host: 'ns.servicebus.windows.net',
          what: 'Azure Service Bus',
          times: 100,
          logged: 100,
        },
      ],
    });
    expect(to(m, 'shop')).toEqual([
      ['system', 'ns.servicebus.windows.net', true],
    ]);
    expect(to(m, 'mailer')).toEqual([
      ['system', 'ns.servicebus.windows.net', true],
    ]);
  });

  it('leaves out computer addresses, the log itself and a name no resource has', () => {
    const m = measured({
      calls: [
        callRow('shop', '169.254.169.254'),
        callRow('shop', 'localhost'),
        callRow('shop', 'westeurope-1.in.applicationinsights.azure.com'),
        callRow('shop', 'db'),
      ],
    });
    expect(to(m, 'shop')).toEqual([]);
  });

  it('names an outside system only when it is called often, and never one of many places or one with an id', () => {
    const rare = { times: 5, lately: 5, days: new Set([0]) };
    const [s] = settled({
      calls: [
        callRow('shop', 'pay.example.com'),
        callRow('shop', 'once.example.org', rare),
        callRow('shop', 'c12345.example.net'),
        ...Array.from({ length: 25 }, (_, i) =>
          callRow(
            'shop',
            `customer${'abcdefghijklmnopqrstuvwxy'[i]}.tenant.example`,
          ),
        ),
      ],
    });
    expect(s.calls.map((c) => c.to.name).sort()).toEqual([
      '*.tenant.example',
      'pay.example.com',
    ]);
    expect(s.otherSystems).toBe(2);
    const text = renderTraffic(s, 'dev');
    for (const gone of ['once.example', 'c12345', 'customera'])
      expect(text).not.toContain(gone);
  });
});

describe('a read that sees less than the one before', () => {
  const pair = (
    app: string,
    other: string,
    host: string,
    o: { what?: string; times?: number; logged?: number } = {},
  ) => ({
    app,
    other,
    host,
    what: 'HTTP',
    times: 100,
    logged: o.times ?? 100,
    ...o,
  });
  const calls = (s: ServiceTraffic) =>
    s.calls.map((c) => [c.to.is, c.to.name, c.quiet ?? null]);
  const of = (all: ServiceTraffic[], logged: string) =>
    all.find((s) => s.logged === logged)!;

  it('keeps a web app’s service, that logs under another name, when no pair is seen', () => {
    const resources = [
      resource('app-shop-dev', 'Microsoft.Web/sites', [
        'app-shop-dev.azurewebsites.net',
      ]),
    ];
    const rows = {
      calls: [callRow('Web', 'app-shop-dev.azurewebsites.net')],
      routes: [routeRow('Shop.Api', 'GET /cart')],
    };
    const first = settled(
      {
        ...rows,
        pairs: [pair('Web', 'Shop.Api', 'app-shop-dev.azurewebsites.net')],
      },
      { resources },
    );
    expect(of(first, 'Shop.Api').file).toBe('sites-app-shop-dev.md');
    const next = settled(rows, { resources, known: first, at: later(1) });
    expect(next).toEqual(first);
  });

  it('keeps the service behind a short name', () => {
    const rows = {
      calls: [callRow('Web', 'orders-svc')],
      routes: [routeRow('orders', 'GET /a')],
    };
    const first = settled({
      ...rows,
      pairs: [pair('Web', 'orders', 'orders-svc')],
    });
    expect(calls(of(first, 'Web'))).toEqual([['service', 'orders', null]]);
    expect(settled(rows, { known: first, at: later(1) })).toEqual(first);
  });

  it('keeps both services behind one address, each with its share', () => {
    const rows = {
      calls: [callRow('Web', 'api.example.com')],
      routes: [routeRow('orders', 'GET /a'), routeRow('users', 'GET /b')],
    };
    const first = settled({
      ...rows,
      pairs: [
        pair('Web', 'orders', 'api.example.com', { times: 300 }),
        pair('Web', 'users', 'api.example.com', { times: 100 }),
      ],
    });
    expect(of(first, 'Web').calls.map((c) => [c.to.name, c.perDay])).toEqual([
      ['orders', 800],
      ['users', 300],
    ]);
    expect(settled(rows, { known: first, at: later(1) })).toEqual(first);
    // A few answers of one of them say nothing of the other; many do.
    const few = settled(
      {
        ...rows,
        pairs: [pair('Web', 'users', 'api.example.com', { times: 4 })],
      },
      { known: first, at: later(1) },
    );
    expect(few).toEqual(first);
    const moved = settled(
      { ...rows, pairs: [pair('Web', 'users', 'api.example.com')] },
      { known: first, at: later(1), before: '2026-12-29' },
    );
    expect(calls(of(moved, 'Web'))).toEqual([
      ['service', 'users', null],
      ['service', 'orders', '2026-12-29'],
    ]);
  });

  it('keeps who takes messages from a queue', () => {
    const host = 'ns.servicebus.windows.net';
    const rows = {
      calls: [callRow('Web', host, { what: 'Azure Service Bus' })],
      routes: [routeRow('mailer', 'mail process')],
    };
    const first = settled({
      ...rows,
      pairs: [pair('Web', 'mailer', host, { what: 'Azure Service Bus' })],
    });
    expect(calls(of(first, 'mailer'))).toEqual([['system', host, null]]);
    expect(settled(rows, { known: first, at: later(1) })).toEqual(first);
  });

  it('dates what is in no answer any more after the read that still saw it', () => {
    const first = settled({ routes: [routeRow('shop', 'GET /cart')] });
    const [s] = settled(
      { services: [], routes: [] },
      { known: first, at: later(1), before: '2026-12-29' },
    );
    expect([s.quiet, s.routes[0].quiet]).toEqual(['2026-12-29', '2026-12-29']);
  });

  it('does not take one logged call that stands for many for many', () => {
    const rows = {
      calls: [callRow('Web', 'api.example.com')],
      routes: [routeRow('orders', 'GET /a'), routeRow('users', 'GET /b')],
    };
    const first = settled({
      ...rows,
      pairs: [
        pair('Web', 'orders', 'api.example.com'),
        pair('Web', 'users', 'api.example.com'),
      ],
    });
    const next = settled(
      {
        ...rows,
        pairs: [
          pair('Web', 'users', 'api.example.com', { times: 100, logged: 1 }),
        ],
      },
      { known: first, at: later(1) },
    );
    expect(next).toEqual(first);
  });

  it('lets a service go that has not answered for a month while another did, with few calls too', () => {
    const rows = {
      calls: [callRow('Web', 'api.example.com')],
      routes: [routeRow('old', 'GET /a'), routeRow('new', 'GET /b')],
    };
    let known = settled({
      ...rows,
      pairs: [pair('Web', 'old', 'api.example.com', { times: 9 })],
    });
    const texts = new Set<string>();
    for (let day = 1; day <= 40; day++) {
      known = settled(
        {
          ...rows,
          pairs: [pair('Web', 'new', 'api.example.com', { times: 9 })],
        },
        { known, at: later(day), before: later(day - 1).slice(0, 10) },
      );
      texts.add(JSON.stringify(known));
    }
    expect(
      of(known, 'Web')
        .calls.filter((c) => !c.quiet)
        .map((c) => c.to.name),
    ).toEqual(['new']);
    // And not another file each day.
    expect(texts.size).toBeLessThan(8);
  });

  it('takes what turned out to be a service for that service, and leaves no quiet system behind', () => {
    const resources = [
      resource('app-shop-dev', 'Microsoft.Web/sites', [
        'app-shop-dev.azurewebsites.net',
      ]),
    ];
    const rows = {
      calls: [
        callRow('Web', 'app-shop-dev.azurewebsites.net'),
        callRow('Web', 'pay.example.com'),
      ],
      routes: [routeRow('Shop.Api', 'GET /cart'), routeRow('pay', 'GET /x')],
    };
    const first = settled(rows, { resources });
    expect(of(first, 'Web').calls.map((c) => c.to.is)).toEqual([
      'system',
      'system',
    ]);
    const next = settled(
      {
        ...rows,
        pairs: [
          pair('Web', 'Shop.Api', 'app-shop-dev.azurewebsites.net'),
          pair('Web', 'pay', 'pay.example.com'),
        ],
      },
      { resources, known: first, at: later(1) },
    );
    expect(calls(of(next, 'Web')).sort()).toEqual([
      ['service', 'Shop.Api', null],
      ['service', 'pay', null],
    ]);
  });

  it('remembers who answers on a name with a small number in it', () => {
    const rows = {
      calls: [
        callRow('Web', 'orders-v2'),
        callRow('Web', 's3.eu-west-1.amazonaws.com'),
      ],
      routes: [routeRow('orders', 'GET /a')],
    };
    const first = settled({
      ...rows,
      pairs: [pair('Web', 'orders', 'orders-v2')],
    });
    expect(calls(of(first, 'Web')).sort()).toEqual([
      ['service', 'orders', null],
      ['system', 's3.eu-west-1.amazonaws.com', null],
    ]);
    expect(settled(rows, { known: first, at: later(1) })).toEqual(first);
  });

  it('takes a full list of pairs for a cut answer', async () => {
    const full = (await askTraffic(async (q) => ({
      tables: [
        q === QUESTIONS.pairs
          ? {
              columns: ['app', 'other', 'host', 'what', 'times', 'logged'].map(
                (name) => ({
                  name,
                }),
              ),
              rows: Array.from({ length: 500 }, () => [
                'a',
                'b',
                'h',
                'x',
                1,
                1,
              ]),
            }
          : { columns: [], rows: [] },
      ],
    }))) as Answers;
    expect(full.cut).toBe(true);
  });
});

describe('systems with one name', () => {
  it('are kept apart: a database and a cache, and two databases on two servers', () => {
    const sql = (s: string) => `${s}.database.windows.net`;
    const resources = [
      resource('contoso-dev', 'Microsoft.Sql/servers', [sql('contoso-dev')]),
      resource('contoso-dev', 'Microsoft.Cache/redis', [
        'contoso-dev.redis.cache.windows.net',
      ]),
      resource('a', 'Microsoft.Sql/servers', [sql('a')]),
      resource('a/orders', 'Microsoft.Sql/servers/databases'),
      resource('b', 'Microsoft.Sql/servers', [sql('b')]),
      resource('b/orders', 'Microsoft.Sql/servers/databases'),
    ];
    const rows = [
      callRow('shop', sql('contoso-dev')),
      callRow('shop', 'contoso-dev.redis.cache.windows.net'),
      callRow('shop', sql('a'), { database: 'orders' }),
      callRow('shop', sql('b'), { database: 'orders' }),
    ];
    const names = (calls: CallRow[]) =>
      settled({ calls }, { resources })[0]
        .calls.map((c) =>
          c.to.is === 'system' ? `${c.to.name}, ${c.to.kind}` : '',
        )
        .sort();
    expect(names(rows)).toEqual([
      'a/orders, database',
      'b/orders, database',
      'contoso, cache',
      'contoso, database',
    ]);
    expect(names(rows.toReversed())).toEqual(names(rows));
  });
});

describe('a system’s name', () => {
  it('stays when another gets the same later', () => {
    const sql = (n: string) => [
      resource(n, 'Microsoft.Sql/servers', [`${n}.database.windows.net`]),
      resource(`${n}/orders`, 'Microsoft.Sql/servers/databases'),
    ];
    const call = (n: string) =>
      callRow('shop', `${n}.database.windows.net`, { database: 'orders' });
    const first = settled({ calls: [call('a')] }, { resources: sql('a') });
    expect(first[0].calls.map((c) => c.to.name)).toEqual(['orders']);
    const next = settled(
      { calls: [call('b'), call('a')] },
      { resources: [...sql('b'), ...sql('a')], known: first, at: later(1) },
    );
    expect(next[0].calls.map((c) => [c.to.name, c.quiet]).sort()).toEqual([
      ['b/orders', undefined],
      ['orders', undefined],
    ]);
  });
});

it('takes a server’s calls for its database once Azure lists that, and leaves no quiet server', () => {
  const server = resource('sql-a', 'Microsoft.Sql/servers', [
    'sql-a.database.windows.net',
  ]);
  const calls = [
    callRow('shop', 'sql-a.database.windows.net', { database: 'orders' }),
  ];
  const first = settled({ calls }, { resources: [server] });
  expect(first[0].calls.map((c) => c.to.name)).toEqual(['sql-a']);
  const next = settled(
    { calls },
    {
      resources: [
        server,
        resource('sql-a/orders', 'Microsoft.Sql/servers/databases'),
      ],
      known: first,
      at: later(1),
    },
  );
  expect(next[0].calls.map((c) => c.to.name)).toEqual(['orders']);
});

describe('addresses of customers', () => {
  const hosts = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      callRow('shop', `tenant${'abcdefghijklmnopqrstuvwxy'[i]}.example.com`),
    );
  const names = (s: ServiceTraffic) => s.calls.map((c) => c.to.name);

  it('stay together when few of them call the next time', () => {
    const first = settled({ calls: hosts(21) });
    expect(names(first[0])).toEqual(['*.example.com']);
    const next = settled({ calls: hosts(3) }, { known: first, at: later(1) });
    expect(names(next[0])).toEqual(['*.example.com']);
  });

  it('go from the brain once they turn out to be many', () => {
    const first = settled({ calls: hosts(3) });
    expect(names(first[0])).toHaveLength(3);
    const next = settled({ calls: hosts(21) }, { known: first, at: later(1) });
    expect(names(next[0])).toEqual(['*.example.com']);
  });
});

describe('people’s data in routes', () => {
  it('never reaches a file: rare, refused, and many values', () => {
    const rare = { times: 3, lately: 3, days: new Set([0]) };
    const [s] = settled({
      routes: [
        routeRow('shop', 'GET /cart'),
        routeRow('shop', 'GET /customer/an.peeters@example.com'),
        routeRow('shop', 'GET /wp-login.php', { absent: 7000 }),
        routeRow('shop', 'GET /jan-peeters', rare),
        // Asked often, but only on two days.
        routeRow('shop', 'GET /import-an', { days: new Set([0, 1]) }),
      ],
    });
    expect(s.routes.map((r) => r.name)).toEqual([
      'GET /cart',
      'GET /customer/:id',
    ]);
    expect(s.otherRoutes).toBe(3);
    const text = renderTraffic(s, 'dev');
    for (const gone of ['peeters', 'wp-login', 'import-an'])
      expect(text).not.toContain(gone);
  });

  it('goes from the brain at once when a place turns out to hold values', () => {
    const known = settled({
      routes: [routeRow('shop', 'GET /customer/jan-peeters')],
    });
    expect(known[0].routes[0].name).toBe('GET /customer/jan-peeters');
    const many = Array.from({ length: 25 }, (_, i) =>
      routeRow('shop', `GET /customer/x${'abcdefghijklmnopqrstuvwxy'[i]}`, {
        times: 2,
        lately: 2,
        days: new Set([i % 5]),
      }),
    );
    const [s] = settled({ routes: many }, { known, at: later(1) });
    expect(s.routes.map((r) => r.name)).toEqual(['GET /customer/:value']);
  });
});

describe('settle', () => {
  const routes = [routeRow('shop', 'GET /cart', { failed: 700 })];

  it('writes the same bytes while figures stay about the same', () => {
    const known = settled({ routes });
    const next = settled(
      {
        routes: [
          routeRow('shop', 'GET /cart', {
            lately: 9000,
            failed: 1000,
            ms: 140,
          }),
        ],
      },
      { known, at: later(1) },
    );
    expect(renderTraffic(next[0], 'dev')).toBe(renderTraffic(known[0], 'dev'));
    expect(known[0].routes[0]).toEqual({
      name: 'GET /cart',
      perDay: 1000,
      ms: 100,
      fails: 10,
    });
  });

  it('takes the new figure when it differs by half or more', () => {
    expect(keepFigure(100, 149)).toBe(100);
    expect(keepFigure(100, 150)).toBe(200);
    expect(keepFigure(100, 51)).toBe(100);
    expect(keepFigure(100, 50)).toBe(50);
    expect(keepFigure(undefined, 63)).toBe(60);
    expect(keepFigure(5, 0)).toBe(0);
  });

  it('keeps what is quiet with the day it was last seen, and lets it go after 90 days', () => {
    const known = settled({
      routes: [...routes, routeRow('shop', 'GET /old')],
    });
    const old = (at: string, seen?: string, from = known) =>
      settled(
        {
          routes: [
            ...routes,
            ...(seen
              ? [routeRow('shop', 'GET /old', { lately: 0, seen })]
              : []),
          ],
        },
        { known: from, at },
      );
    const quiet = old(later(10), SEEN);
    expect(quiet[0].routes.find((r) => r.name === 'GET /old')).toEqual({
      name: 'GET /old',
      perDay: 1000,
      ms: 100,
      fails: 0,
      quiet: '2026-12-29',
    });
    expect(renderTraffic(quiet[0], 'dev')).toContain(
      '- GET /old, last seen 2026-12-29',
    );
    // Out of the days that are read: the day it was seen is still known.
    const after60 = old(later(60), undefined, quiet);
    expect(after60[0].routes).toHaveLength(2);
    expect(old(later(91), undefined, after60)[0].routes).toHaveLength(1);
  });

  it('keeps a call and a service for a year, but not a quiet service whose resource is gone', () => {
    const files = resource('files', APP, ['files.x.io']);
    const known = settled(
      {
        calls: [callRow('shop', 'pay.example.com')],
        routes: [routeRow('files', 'GET /a')],
      },
      { resources: [files] },
    );
    const nothing = (days: number, resources: KnownResource[]) =>
      settled({}, { known, at: later(days), resources });
    expect(nothing(40, [files]).map((s) => [s.service, s.quiet])).toEqual([
      ['files', '2027-01-08'],
      ['shop', '2027-01-08'],
    ]);
    expect(nothing(40, []).map((s) => s.service)).toEqual(['shop']);
    const quiet = nothing(40, [files]);
    expect(
      settled({}, { known: quiet, at: later(376), resources: [files] }),
    ).toEqual([]);
  });

  it('knows nothing of what is not in an answer that was cut', () => {
    const known = settled({ routes });
    expect(
      settle({
        known,
        measured: { services: [], folded: [], cut: true },
        files: new Set(),
        at: later(1),
      }),
    ).toEqual(known);
  });

  it('gives two services of one environment never one name, and keeps a name once given', () => {
    const known = settled({ routes: [routeRow('shop-dev', 'GET /a')] });
    expect(known[0].service).toBe('shop');
    const both = settled(
      {
        routes: [routeRow('shop-dev', 'GET /a'), routeRow('shop', 'GET /a')],
      },
      { known },
    );
    expect(both.map((s) => [s.logged, s.service])).toEqual([
      ['shop', 'shop'],
      ['shop-dev', 'shop-dev'],
    ]);
    // Another one that only looks like it leaves the first its name.
    const third = settled(
      {
        routes: [
          routeRow('shop-dev', 'GET /a'),
          routeRow('shop-test', 'GET /a'),
        ],
      },
      { known },
    );
    expect(third.map((s) => s.service)).toEqual(['shop', 'shop-test']);
  });
});

describe('a service’s file', () => {
  it('reads back as what was written', () => {
    const [s] = settled(
      {
        routes: [routeRow('shop-dev', 'GET /cart')],
        calls: [callRow('shop-dev', 'pay.example.com')],
      },
      { resources: [resource('shop-dev', APP)] },
    );
    expect(parseTraffic(renderTraffic(s, 'dev'))).toEqual(s);
    expect(
      parseTraffic(renderTraffic(s, 'dev').replaceAll('\n', '\r\n')),
    ).toEqual(s);
    expect(parseTraffic('# A note\n')).toBeNull();
    expect(renderTraffic(s, 'dev')).toContain(
      '| GET /cart | 40 an hour | 100 ms | none |',
    );
  });

  it('says how often in the unit that reads best', () => {
    expect(rateWords(432_000)).toBe('5 a second');
    expect(rateWords(16_800)).toBe('700 an hour');
    expect(rateWords(20)).toBe('20 a day');
    expect(rateWords(0.3)).toBe('2 a week');
    expect(rateWords(0.05)).toBe('less than once a week');
    expect(timeWords(2000)).toBe('2 s');
    expect(timeWords(null)).toBe('not known');
  });

  it('has a name of its own, which stays', () => {
    const both = [
      { key: 'Shop.Api', name: 'Shop.Api' },
      { key: 'shop-api', name: 'shop-api' },
    ];
    const first = ownNames(both, new Map());
    expect([...first.values()].sort()).toEqual(['shop-api', 'shop-api-2']);
    expect(
      ownNames([both[1]], new Map([['shop-api', first.get('shop-api')!]])).get(
        'shop-api',
      ),
    ).toBe(first.get('shop-api'));
  });
});
