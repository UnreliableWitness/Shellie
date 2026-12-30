import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  ModuleSchema,
  SHELLIE_MODULES,
} from '../../../../shared/brainOntology';
import { buildOntology } from '../../ontology/modules';
import { validateOntology } from '../../ontology/validate';
import { parsePage } from '../../pages';
import { templateFiles } from '../../templates';
import type { Call, ServiceTraffic } from './model';
import {
  answerOf,
  namesOnPages,
  NOT_OURS,
  runningPages,
  type RunningEnvironment,
} from './pages';
import { imageName, suggestRepository } from './suggest';

const TODAY = '2026-12-29';
const part = { perDay: 100, ms: 100, fails: 0 };
const toService = (name: string, quiet?: string): Call => ({
  to: { is: 'service', name },
  ...part,
  ...(quiet && { quiet }),
});
const toDatabase = (name: string, file: string | null = null): Call => ({
  to: { is: 'system', name, kind: 'database', file },
  ...part,
});
const service = (name: string, o: Partial<ServiceTraffic> = {}) => ({
  service: name,
  logged: name,
  file: null,
  answered: [],
  routes: [],
  otherRoutes: 0,
  calls: [],
  otherSystems: 0,
  ...o,
});
const env = (
  name: string,
  services: ServiceTraffic[],
  live = true,
  o: Partial<RunningEnvironment> = {},
): RunningEnvironment => ({
  name,
  slug: name,
  live,
  services: new Map(services.map((s) => [`${s.service}.md`, s])),
  read: true,
  apps: new Map(),
  systems: new Map(),
  ...o,
});
const REPO = 'wiki/shellie-repo-shop.md';
const repositories = new Map([[REPO, 'shop']]);
const SHOP = 'wiki/shellie-service-shop.md';
const FILES = 'wiki/shellie-service-files.md';
const ORDERS = 'wiki/shellie-system-orders.md';

const make = (
  environments: RunningEnvironment[],
  o: Partial<Parameters<typeof runningPages>[0]> = {},
) =>
  runningPages({
    environments,
    existing: new Map(),
    repositories,
    today: TODAY,
    ...o,
  });

const both = [
  env('production', [
    service('shop', {
      file: 'containerapps-shop.md',
      calls: [toService('files'), toDatabase('orders', 'databases-orders.md')],
    }),
    service('files'),
  ]),
  env('test', [
    service('shop', {
      logged: 'shop-test',
      calls: [toService('files', '2026-12-01')],
    }),
    service('files', { quiet: '2026-12-01' }),
  ]),
];

describe('runningPages', () => {
  it('makes one page for a service in all environments, and one for a system', () => {
    const { writes, removes } = make(both);
    expect(removes).toEqual([]);
    expect([...writes.keys()].sort()).toEqual([FILES, SHOP, ORDERS]);
    expect(writes.get(SHOP)).toBe(`---
title: shop
summary: A service that runs in production and test. It calls files. It uses orders.
type: shellieService
code: not-known
callsService:
  - ${FILES}
usesSystem:
  - ${ORDERS}
sources:
  - sources/azure/production/traffic/shop.md
  - sources/azure/test/traffic/shop.md
last_updated: ${TODAY}
---

# shop

A service that runs in production and test. It calls files. It uses orders.

## production

- Runs in [shop](../sources/azure/production/containerapps-shop.md)
- Calls [files](shellie-service-files.md)
- Uses [orders](shellie-system-orders.md), a database
- [How often, how long and what fails](../sources/azure/production/traffic/shop.md)

## test

- Logs as shop-test; where it runs is not known
- Calls [files](shellie-service-files.md) (quiet, last seen 2026-12-01)
- [How often, how long and what fails](../sources/azure/test/traffic/shop.md)

## Code

Not known. A person can say it on the brain's Sources page, under Azure.
`);
    expect(writes.get(ORDERS)).toContain('A database, used by shop.');
    expect(writes.get(ORDERS)).toContain(
      'sources:\n  - sources/azure/production/databases-orders.md\n  - sources/azure/production/traffic/shop.md\n',
    );
  });

  const listed = {
    apps: new Map([
      ['containerapps-shop.md', { name: 'shop', resource: 'shop-prod' }],
    ]),
    systems: new Map([
      ['databases-orders.md', { name: 'orders', kind: 'database' as const }],
    ]),
  };
  it('gives an app and a database that no log told of a page', () => {
    const { writes } = make([env('production', [], false, listed)]);
    expect(writes.get(SHOP)).toContain(
      'summary: A service that runs in production.\n',
    );
    expect(writes.get(SHOP)).toContain(`## production

- Runs in [shop-prod](../sources/azure/production/containerapps-shop.md)
- Its traffic is not read, so what it calls is not known

## Code`);
    expect(writes.get(ORDERS)).toContain(`summary: A database in production.
type: shellieSystem
sources:
  - sources/azure/production/databases-orders.md
`);
    expect(writes.get(ORDERS)).toContain(
      '- Traffic is not read here, so who uses it is not known',
    );
    // Its traffic is read from now on: the same two pages, with what is known.
    const next = make(
      [both[0], env('test', [], false, { ...listed, read: false })],
      { existing: writes },
    );
    expect(next.removes).toEqual([]);
    expect([...next.writes.keys()].sort()).toEqual([FILES, SHOP, ORDERS]);
    expect(next.writes.get(SHOP)).toContain('runs in production and test.');
    expect(next.writes.get(SHOP)).toContain(
      'Azure is not read here any more: this is how it was.',
    );
    expect(next.writes.get(ORDERS)).toContain('A database, used by shop.');
  });

  it('keeps the page of a service whose figures are damaged, though Azure lists its app', () => {
    const existing = make(both).writes;
    const { writes, removes } = make([env('production', [], true, listed)], {
      existing,
      broken: ['sources/azure/production/traffic/shop.md'],
    });
    expect([...writes.keys()]).toEqual([]);
    expect(removes).toEqual([FILES]);
  });

  it('reads back what each resource is called on its page', () => {
    const { writes } = make([env('production', [], false, listed)]);
    expect([...namesOnPages(writes, 'production')]).toEqual([
      ['containerapps-shop.md', { name: 'shop', kind: 'app without a log' }],
      ['databases-orders.md', { name: 'orders', kind: 'database' }],
    ]);
    expect(namesOnPages(writes, 'prod').size).toBe(0);
  });

  it('fits the brain’s own structure, with every relation there', () => {
    const files = templateFiles('Acme');
    const { ontology } = buildOntology(
      SHELLIE_MODULES.map((m) => {
        const file = `ontology/${m}.yaml`;
        return {
          file,
          module: ModuleSchema.parse(
            parse(files.find((f) => f.path === file)!.content),
          ),
        };
      }),
    );
    const { writes } = make(both, { answers: new Map([[SHOP, REPO]]) });
    const pages = [
      ...writes,
      [
        REPO,
        '---\ntitle: shop\nsummary: x\ntype: shellieRepository\nrole: work\n---\n',
      ] as const,
    ].map(([p, text]) => parsePage(p, text));
    const check = validateOntology(ontology, [], pages);
    expect(check.issues).toEqual([]);
    expect(check.edges.map((e) => [e.relation, e.to]).sort()).toEqual([
      ['callsService', FILES],
      ['runsRepository', REPO],
      ['usesSystem', ORDERS],
    ]);
  });

  it('writes nothing when nothing changed, on another day and with Windows line ends', () => {
    const { writes } = make(both);
    expect(make(both, { existing: writes, today: '2026-12-30' })).toEqual({
      writes: new Map(),
      removes: [],
    });
    const crlf = new Map(
      [...writes].map(([p, t]) => [p, t.replaceAll('\n', '\r\n')]),
    );
    expect(
      make(both, { existing: crlf, today: '2026-12-30' }).writes.size,
    ).toBe(0);
  });

  it('keeps what a person said through a read, until that repository is gone', () => {
    const said = make(both, {
      answers: new Map([
        [SHOP, REPO],
        [FILES, NOT_OURS],
      ]),
    }).writes;
    expect(said.get(SHOP)).toContain(`code: known\nrunsRepository: ${REPO}\n`);
    expect(said.get(SHOP)).toContain(
      'Its code is in [shop](shellie-repo-shop.md): a person said so.',
    );
    const next = make(
      [env('production', [service('shop'), service('files')])],
      {
        existing: said,
        today: '2026-12-30',
      },
    );
    expect(answerOf(next.writes.get(SHOP))).toBe(REPO);
    expect(answerOf(next.writes.get(FILES))).toBe(NOT_OURS);
    expect(next.removes).toEqual([ORDERS]);
    const gone = make(both, { existing: said, repositories: new Map() });
    expect(answerOf(gone.writes.get(SHOP))).toBeNull();
    expect(gone.writes.get(SHOP)).toContain('code: not-known');
  });

  it('keeps each page its own when two names give one file name', () => {
    const one = make([env('dev', [service('shop-api')])]).writes;
    const two = make([env('dev', [service('Shop.Api'), service('shop-api')])], {
      existing: one,
    });
    expect([...two.writes.keys()]).toEqual([
      'wiki/shellie-service-shop-api-2.md',
    ]);
    expect(two.writes.get('wiki/shellie-service-shop-api-2.md')).toContain(
      'title: Shop.Api',
    );
  });

  it('gives a database and a cache with one name a page each, the same ones every time', () => {
    const cache: Call = {
      to: { is: 'system', name: 'contoso', kind: 'cache', file: null },
      ...part,
    };
    const one = make([
      env('dev', [service('shop', { calls: [toDatabase('contoso')] })]),
    ]).writes;
    const DB = 'wiki/shellie-system-contoso.md';
    const CACHE = 'wiki/shellie-system-contoso-2.md';
    const two = make(
      [
        env('dev', [
          service('shop', { calls: [cache, toDatabase('contoso')] }),
        ]),
      ],
      { existing: one },
    );
    expect(two.removes).toEqual([]);
    expect(two.writes.get(DB)).toContain('title: contoso (database)');
    expect(two.writes.get(CACHE)).toContain('title: contoso (cache)');
    const back = make([env('dev', [service('shop', { calls: [cache] })])], {
      existing: new Map([...one, ...two.writes]),
    });
    expect(back.removes).toEqual([DB]);
    expect(back.writes.get(CACHE)).toContain('title: contoso\n');
  });

  it('leaves a person’s page with such a name alone', () => {
    const { writes, removes } = make(both, { foreign: [SHOP] });
    expect(writes.has(SHOP)).toBe(false);
    expect(writes.has('wiki/shellie-service-shop-2.md')).toBe(true);
    expect(removes).toEqual([]);
  });

  it('says when an environment is not read any more, and names a called service that is gone without a link', () => {
    const { writes } = make([
      env('dev', [service('shop', { calls: [toService('gone')] })], false),
    ]);
    expect(writes.get(SHOP)).toContain(
      'Its traffic is not read any more: this is how it was.',
    );
    expect(writes.get(SHOP)).toContain('- Calls gone\n');
    expect(writes.get(SHOP)).not.toContain('callsService');
  });

  it('keeps a name with markdown in it whole', () => {
    const { writes } = make([
      env('dev', [
        service('shop', { calls: [toService('[ns]/files')] }),
        service('[ns]/files'),
      ]),
    ]);
    expect(writes.get(SHOP)).toContain(
      '- Calls [(ns)/files](shellie-service-ns-files.md)',
    );
  });
});

describe('suggestRepository', () => {
  const repos = [
    { page: 'a', name: 'shop' },
    { page: 'b', name: 'shop-files' },
    { page: 'c', name: 'Mailer' },
  ];
  const suggest = (names: string[], images: string[] = []) =>
    suggestRepository({ names, images }, repos);

  it('goes by the image first, then by the service’s name', () => {
    expect(imageName('acr.example.io/team/shop-files:1.2@sha256:ab')).toBe(
      'shop-files',
    );
    expect(suggest(['web'], ['acr.example.io/mailer:4'])).toBe('c');
    expect(suggest(['shop-files'])).toBe('b');
    expect(suggest(['shop-api'])).toBe('a');
    expect(suggest(['shop-files-worker'])).toBe('b');
  });

  it('suggests nothing when none fits, or two do', () => {
    expect(suggest(['billing'])).toBeNull();
    expect(
      suggestRepository({ names: ['shop'], images: [] }, [
        { page: 'a', name: 'shop' },
        { page: 'z', name: 'Shop' },
      ]),
    ).toBeNull();
  });
});
