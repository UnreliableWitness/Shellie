import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureConfig } from '../../../../shared/brainAzure';
import { NOT_OURS, withTraffic } from '../../../../shared/running';
import { GitClient } from '../../../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../../../test-helpers/gitRepo';
import type { AzResource, AzRun } from '../az';
import { readAzure } from '../read';
import { QUESTIONS } from './ask';
import { checkAnswers, servicesView, writeRunningPages } from './disk';

const SUB = '00000000-0000-0000-0000-000000000000';
const APP_ID = '11111111-1111-1111-1111-111111111111';
const id = (type: string, name: string) =>
  `/subscriptions/${SUB}/resourceGroups/rg-shop/providers/${type}/${name}`;
const resource = (type: string, name: string): AzResource => ({
  id: id(type, name),
  name,
  type,
  location: 'westeurope',
  tags: {},
});
const INSIGHTS = resource('microsoft.insights/components', 'shop-log');
const DATABASE = resource('Microsoft.Sql/servers', 'shop-sql');
const SHOP = 'wiki/shellie-service-shop.md';
const FILES = 'wiki/shellie-service-files.md';
const REPO = 'wiki/shellie-repo-shop.md';

const FIGURES = ['times', 'lately', 'failed', 'ms', 'days', 'seen'];
const figures = (seen: string) => [
  7000,
  700,
  0,
  120,
  JSON.stringify([0, 1, 2, 3, 4]),
  seen,
];

describe('a read with traffic', () => {
  const client = new GitClient();
  let brain: string;
  let config: AzureConfig;
  let listed: AzResource[];
  let day: string;
  /** What the log answers, by question. */
  let world: { calls: string[]; status: number; partial: boolean };
  const asked = vi.fn();
  const texts: string[] = [];

  const run: AzRun = async (args) => {
    const ok = (v: unknown) => ({
      code: 0,
      stdout: JSON.stringify(v),
      stderr: '',
    });
    const verb = args.slice(0, 2).join(' ');
    texts.push(args.join(' '));
    if (verb === 'account show') return ok({ user: { name: 'me' } });
    if (verb === 'account get-access-token')
      return ok({ accessToken: 'pass-of-an-hour' });
    if (verb === 'resource list') return ok(listed);
    if (verb === 'role assignment') return ok([]);
    if (verb === 'resource show') {
      const r = listed.find((x) => args.includes(x.id));
      return r
        ? ok({
            ...r,
            properties:
              r === INSIGHTS
                ? { AppId: APP_ID }
                : r === DATABASE
                  ? {
                      fullyQualifiedDomainName: 'shop-sql.database.windows.net',
                    }
                  : {},
          })
        : { code: 3, stdout: '', stderr: '(ResourceNotFound) gone' };
    }
    if (listed.length > 2) return ok({ value: [] });
    return { code: 3, stdout: '', stderr: '(ResourceNotFound) none' };
  };
  const fetcher = (async (url: string, init: RequestInit) => {
    asked(url);
    const { query } = JSON.parse(String(init.body)) as { query: string };
    const seen = `${day}T08:00:00Z`;
    const table = (names: string[], rows: unknown[][]) => ({
      tables: [{ columns: names.map((name) => ({ name })), rows }],
      ...(world.partial && { error: { code: 'PartialError' } }),
    });
    const body =
      query === QUESTIONS.services
        ? table(
            ['app', 'times', 'seen'],
            [
              ['shop', 9000, seen],
              ['files', 100, seen],
            ],
          )
        : query === QUESTIONS.routes
          ? table(
              ['app', 'name', ...FIGURES, 'absent'],
              [['shop', 'GET /cart', ...figures(seen), 0]],
            )
          : query === QUESTIONS.calls
            ? table(
                ['app', 'host', 'database', 'what', ...FIGURES],
                world.calls.map((host) => [
                  'shop',
                  host,
                  '',
                  host.includes('database') ? 'SQL' : 'Http',
                  ...figures(seen),
                ]),
              )
            : table(['app', 'other', 'host', 'what', 'times', 'logged'], []);
    return new Response(JSON.stringify(body), { status: world.status });
  }) as unknown as typeof fetch;

  const read = (extra: Partial<Parameters<typeof readAzure>[0]> = {}) =>
    readAzure({
      run,
      git: client,
      brainDir: brain,
      config,
      now: () => new Date(`${day}T09:30:00Z`),
      fetcher,
      ...extra,
    });
  const at = (rel: string) => path.join(brain, rel);
  const text = (rel: string) => readFileSync(at(rel), 'utf8');
  const status = () => git(brain, 'status', '--porcelain').trim();
  const head = () => git(brain, 'rev-parse', 'HEAD').trim();
  const last = () =>
    git(brain, 'show', '--name-only', '--format=%B', 'HEAD').trim();

  beforeEach(() => {
    brain = makeRepo('brain');
    mkdirSync(at('wiki'));
    writeFileSync(
      at(REPO),
      '---\ntitle: shop\ntype: shellieRepository\naddress: https://github.com/acme/shop.git\n---\n\n# shop\n',
    );
    git(brain, 'add', '-A');
    git(brain, 'commit', '-q', '-m', 'setup');
    listed = [INSIGHTS, DATABASE];
    day = '2026-12-28';
    world = {
      calls: ['shop-sql.database.windows.net'],
      status: 200,
      partial: false,
    };
    asked.mockClear();
    texts.length = 0;
    config = {
      environments: [
        withTraffic(
          {
            name: 'dev',
            subscriptionId: SUB,
            subscriptionName: 'Shop',
            resourceGroups: ['rg-shop'],
          },
          true,
        ),
      ],
    };
  });
  afterEach(() => cleanupTempRepos());

  it('writes the figures and the pages with the resources, in one commit', async () => {
    writeFileSync(at('wiki/mine.md'), 'my own work\n');
    const before = head();
    const r = await read();
    expect(r).toMatchObject({ ok: true, committed: true });
    expect(r.environments[0].traffic).toEqual({
      logs: 1,
      services: 2,
      notRefreshed: null,
    });
    expect(git(brain, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe(
      '1',
    );
    expect(last()).toContain('dev: 2 services run, by its traffic');
    expect(last()).toContain('sources/azure/dev/traffic/shop.md');
    expect(last()).toContain(SHOP);
    expect(text(SHOP)).toContain('usesSystem');
    expect(text('sources/azure/dev/traffic/shop.md')).toContain('GET /cart');
    expect(text('sources/azure/dev/overview.md')).toContain(
      '## Traffic\n\nMeasured by Application Insights, read with the rest.\n\n- [files](traffic/files.md)\n- [shop](traffic/shop.md)',
    );
    expect(status()).toBe('?? wiki/mine.md');
  });

  it('changes only the overview’s day the next day when nothing changed', async () => {
    await read();
    day = '2026-12-29';
    await read();
    expect(git(brain, 'show', '--name-only', '--format=', 'HEAD').trim()).toBe(
      'sources/azure/dev/overview.md',
    );
    const before = head();
    expect((await read()).committed).toBe(false);
    expect(head()).toBe(before);
    expect(status()).toBe('');
  });

  it('says in words what changed', async () => {
    await read();
    day = '2026-12-29';
    world.calls.push('pay.example.com');
    await read();
    expect(last()).toContain('dev: shop now uses pay.example.com');
  });

  it('asks no log without a yes, for another place than the yes was for, or with older skills', async () => {
    const yes = config.environments[0];
    config = { environments: [withTraffic(yes, false)] };
    await read();
    config = {
      environments: [{ ...yes, resourceGroups: ['rg-shop', 'rg-b'] }],
    };
    await read();
    config = { environments: [yes] };
    await read({ fetcher: undefined });
    expect(asked).not.toHaveBeenCalled();
    expect(texts.some((t) => t.includes('get-access-token'))).toBe(false);
    expect(existsSync(at('sources/azure/dev/traffic'))).toBe(false);
    expect(existsSync(at(SHOP))).toBe(false);
  });

  it('keeps what it knew when the log does not answer, or answers a part, and says so', async () => {
    await read();
    const [page, figuresBefore] = [
      text(SHOP),
      text('sources/azure/dev/traffic/shop.md'),
    ];
    day = '2026-12-29';
    world.calls = [];
    world.status = 403;
    const r = await read();
    expect(r.ok).toBe(true);
    expect(r.environments[0].traffic).toEqual({
      logs: 1,
      services: 2,
      notRefreshed: 'forbidden',
    });
    expect(text('sources/azure/dev/overview.md')).toContain(
      'These figures are of an earlier read. On 2026-12-29 the log gave no answer',
    );
    world.status = 200;
    world.partial = true;
    expect((await read()).environments[0].traffic?.notRefreshed).toBe('failed');
    expect(text(SHOP)).toBe(page);
    expect(text('sources/azure/dev/traffic/shop.md')).toBe(figuresBefore);
  });

  it('says there is no log when an environment has none', async () => {
    listed = [DATABASE];
    const r = await read();
    expect(r.environments[0].traffic).toEqual({
      logs: 0,
      services: 0,
      notRefreshed: null,
    });
    expect(asked).not.toHaveBeenCalled();
  });

  it('keeps the figures and says they are old once it is switched off', async () => {
    await read();
    config = { environments: [withTraffic(config.environments[0], false)] };
    await read();
    expect(existsSync(at('sources/azure/dev/traffic/shop.md'))).toBe(true);
    expect(text(SHOP)).toContain('Its traffic is not read any more');
    expect(text('sources/azure/dev/overview.md')).toContain(
      'Not read any more: this is how it was.',
    );
  });

  it('commits what an earlier read left behind', async () => {
    await read();
    git(brain, 'reset', '-q', '--soft', 'HEAD~1');
    git(brain, 'reset', '-q');
    expect(status()).not.toBe('');
    expect((await read()).committed).toBe(true);
    expect(status()).toBe('');
  });

  it.each([
    ['held', (p: string) => chmodSync(p, 0o000)],
    [
      'of a newer Shellie',
      (p: string) =>
        writeFileSync(
          p,
          readFileSync(p, 'utf8').replaceAll('"database"', '"star chart"'),
        ),
    ],
  ])(
    'keeps the pages and the answers when a file of figures is %s',
    async (why, spoil) => {
      // Root and Windows read a file whatever its mode is.
      if (
        why === 'held' &&
        (process.platform === 'win32' || process.getuid?.() === 0)
      )
        return;
      await read();
      await writeRunningPages(brain, config, day, new Map([[SHOP, REPO]]));
      const page = text(SHOP);
      const file = at('sources/azure/dev/traffic/shop.md');
      spoil(file);
      day = '2026-12-29';
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const r = await read();
      errors.mockRestore();
      // Git cannot read a held file either: then the whole read says so.
      expect(r.ok).toBe(why !== 'held');
      expect(r.environments[0].traffic?.notRefreshed).toBe('failed');
      expect(text(SHOP)).toBe(page);
      expect(text('sources/azure/dev/overview.md')).toContain(
        '- [shop](traffic/shop.md)',
      );
      expect(existsSync(file)).toBe(true);
      await expect(
        writeRunningPages(brain, config, day, new Map([[FILES, NOT_OURS]])),
      ).rejects.toThrow(why === 'held' ? 'Try again' : 'Update Shellie');
      expect(text(SHOP)).toBe(page);
      chmodSync(file, 0o644);
    },
  );

  it('keeps the page and the answer of a file that was cut off or is empty', async () => {
    await read();
    await writeRunningPages(brain, config, day, new Map([[SHOP, REPO]]));
    const page = text(SHOP);
    const file = 'sources/azure/dev/traffic/shop.md';
    for (const left of [text(file).slice(0, 60), '']) {
      writeFileSync(at(file), left);
      await writeRunningPages(brain, config, day, new Map([[FILES, NOT_OURS]]));
      expect(text(SHOP)).toBe(page);
    }
  });

  it('writes a damaged file again, and keeps its page and the answer until then', async () => {
    await read();
    await writeRunningPages(brain, config, day, new Map([[SHOP, REPO]]));
    const page = text(SHOP);
    const file = 'sources/azure/dev/traffic/shop.md';
    writeFileSync(at(file), text(file).replace('"calls": [', '<<<<<<< "calls'));
    await writeRunningPages(brain, config, day, new Map([[FILES, NOT_OURS]]));
    expect(text(SHOP)).toBe(page);
    expect(text(FILES)).toContain('code: not-ours');
    await read();
    expect(text(file)).not.toContain('<<<<<<<');
    expect(text(SHOP)).toContain(`runsRepository: ${REPO}`);
  });

  describe('resources no log told of', () => {
    const pages = () =>
      readdirSync(at('wiki'))
        .filter((n) => /^shellie-(service|system)-/.test(n))
        .sort();
    const all = () => [
      INSIGHTS,
      DATABASE,
      resource('Microsoft.App/containerApps', 'shop-dev'),
      resource('Microsoft.App/containerApps', 'mailer-dev'),
      resource('Microsoft.Storage/storageAccounts', 'stshopdev'),
      resource('Microsoft.ServiceBus/namespaces', 'bus-dev'),
      resource('Microsoft.Network/virtualNetworks', 'net-dev'),
    ];

    it('have a page, one per thing, and it goes when Azure has it no more', async () => {
      listed = all();
      await read({ resourcePages: true });
      expect(pages()).toEqual([
        'shellie-service-files.md',
        'shellie-service-mailer.md',
        'shellie-service-shop.md',
        'shellie-system-bus.md',
        'shellie-system-shop-sql.md',
        'shellie-system-stshopdev.md',
      ]);
      expect(status()).toBe('');
      const shop = text(SHOP);
      expect(shop).toContain(
        '- Runs in [shop](../sources/azure/dev/containerapps-shop-dev.md)',
      );
      expect(shop.match(/^## dev$/gm)).toHaveLength(1);
      const was = head();
      await read({ resourcePages: true });
      expect(head()).toBe(was);
      // Its repository can be said like that of any service.
      const view = await servicesView(brain, config);
      expect(view.services.map((s) => s.name)).toContain('mailer');
      listed = all().filter((x) => x.name !== 'bus-dev');
      await read({ resourcePages: true });
      expect(pages()).not.toContain('shellie-system-bus.md');
    });

    it('have none in a brain with older skills', async () => {
      listed = all();
      await read();
      expect(pages()).toEqual([
        'shellie-service-files.md',
        'shellie-service-shop.md',
        'shellie-system-shop-sql.md',
      ]);
    });
  });

  it('never takes or removes a person’s own page with such a name', async () => {
    writeFileSync(at('wiki/shellie-service-notes.md'), '# My notes\n');
    await read();
    expect(text('wiki/shellie-service-notes.md')).toBe('# My notes\n');
    expect(status()).toBe('?? wiki/shellie-service-notes.md');
  });

  it('suggests a repository, takes an answer, and keeps it through the next read', async () => {
    await read();
    const view = await servicesView(brain, config);
    expect(view.repositories).toEqual([{ page: REPO, name: 'shop' }]);
    expect(
      view.services.map((s) => [
        s.page,
        s.environments,
        s.suggestion,
        s.answer,
      ]),
    ).toEqual([
      [FILES, ['dev'], null, null],
      [SHOP, ['dev'], REPO, null],
    ]);
    expect(() => checkAnswers(view, { [SHOP]: 'wiki/other.md' })).toThrow();
    expect(() => checkAnswers(view, { 'wiki/x.md': REPO })).toThrow();
    await writeRunningPages(
      brain,
      config,
      day,
      checkAnswers(view, { [SHOP]: REPO, [FILES]: NOT_OURS }),
    );
    git(brain, 'add', '-A');
    git(brain, 'commit', '-q', '-m', 'answered');
    day = '2026-12-29';
    world.calls.push('pay.example.com');
    await read();
    expect(
      (await servicesView(brain, config)).services.map((s) => s.answer),
    ).toEqual([NOT_OURS, REPO]);
    expect(text(SHOP)).toContain('pay.example.com');
  });
});
