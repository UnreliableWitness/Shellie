import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Brain } from '../../../shared/brain';
import type { GitClient } from '../../services/GitClient';
import { createBrainAzure } from './service';
import type {
  AzureEnvironment,
  AzureEnvironmentResult,
} from '../../../shared/brainAzure';
import type { AzResource } from './az';
import { SECRET_NOTE, redact } from './clean';
import { buildEnvironment } from './map';
import { renderOverview, renderResource, resourceFileName } from './render';

const ids = (name: string, type: string, group = 'rg-a') =>
  `/subscriptions/s1/resourceGroups/${group}/providers/${type}/${name}`;

type Made = {
  name: string;
  type: string;
  group?: string;
  lines?: { label: string; text: string }[];
  props?: unknown;
  deep?: Record<string, unknown>;
  id?: string;
};

function file(m: Made): { name: string; text: string; res: AzResource } {
  const res: AzResource = {
    id: m.id ?? ids(m.name, m.type, m.group),
    name: m.name,
    type: m.type,
    location: 'westeurope',
    tags: {},
  };
  return {
    name: resourceFileName(res),
    res,
    text: renderResource({
      res,
      environment: 'Dev',
      group: m.group ?? 'rg-a',
      lines: m.lines ?? [],
      props: redact(m.props ?? {}),
      kept: [],
      deep: m.deep ? redact(m.deep) : undefined,
    }),
  };
}

const env: AzureEnvironment = {
  name: 'Dev',
  subscriptionName: 'Main',
  subscriptionId: 'sub-1',
  resourceGroups: ['rg-b', 'rg-a', 'rg-empty'],
};
const ok: AzureEnvironmentResult = {
  name: 'Dev',
  resources: 0,
  changed: 0,
  added: 0,
  removed: 0,
  notRefreshed: null,
  failed: [],
  notReadable: [],
  genericOnly: [],
};

function build(
  made: Made[],
  result: Partial<AzureEnvironmentResult> = {},
  e = env,
) {
  const files = made.map(file);
  const overview = renderOverview({
    environment: e,
    at: '2026-12-12T09:05:59Z',
    resources: files.map((f) => ({ res: f.res, file: f.name })),
    result: { ...ok, ...result },
  });
  return buildEnvironment(
    'dev',
    overview,
    files.map(({ name, text }) => ({ name, text })),
  );
}

const fixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'containerapp-show.json'), 'utf8'),
) as Record<string, unknown>;

const app: Made = {
  name: 'ca-orders-api',
  type: 'Microsoft.App/containerApps',
  props: fixture,
  id: fixture.id as string,
  lines: [
    { label: 'Ingress', text: 'external, port 8080' },
    {
      label: 'May',
      text: 'Key Vault Secrets User on kv-orders-dev (resource)',
    },
  ],
};
const vault: Made = {
  name: 'kv-orders-dev',
  type: 'Microsoft.KeyVault/vaults',
};

describe('buildEnvironment, the environment', () => {
  it('gives null for text that is not an overview', () => {
    expect(buildEnvironment('dev', '# Something\n', [])).toBeNull();
  });
  it('carries the overview and gathers the groups', () => {
    const e = build([app, { ...vault, group: 'rg-z' }], {
      notReadable: ['sql'],
      failed: ['b'],
    })!;
    expect(e).toMatchObject({
      slug: 'dev',
      name: 'Dev',
      readOn: '2026-12-12 09:05 UTC',
      notRefreshed: false,
      subscription: 'Main',
      notReadable: ['sql'],
      failed: ['b'],
      groups: ['rg-a', 'rg-b', 'rg-empty', 'rg-z'],
    });
  });
  it('skips a file that is not a resource file', () => {
    const files = [file(vault), { name: 'junk.md', text: 'hello' }];
    const overview = renderOverview({
      environment: env,
      at: '2026-12-12T09:05:59Z',
      resources: [],
      result: ok,
    });
    expect(buildEnvironment('dev', overview, files)?.resources).toHaveLength(1);
  });
});

describe('buildEnvironment, resources', () => {
  it('gives key, file, lowercased type, group, location and the table rows', () => {
    const r = build([app])!.resources[0];
    expect(r).toMatchObject({
      key: 'dev/containerapps-ca-orders-api',
      file: 'sources/azure/dev/containerapps-ca-orders-api.md',
      id: fixture.id,
      name: 'ca-orders-api',
      type: 'microsoft.app/containerapps',
      group: 'rg-a',
      location: 'westeurope',
      moreNotListed: [],
    });
    expect(r.facts).toEqual(app.lines);
  });
});

describe('buildEnvironment, parts', () => {
  it('reads a container app: containers, settings, scale rules', () => {
    const r = build([app])!.resources[0];
    const containers = r.parts.filter((p) => p.kind === 'container');
    expect(containers).toHaveLength(1);
    expect(containers[0]).toMatchObject({
      name: 'orders-api',
      facts: [
        { label: 'Image', text: 'acrorders.azurecr.io/orders-api:1.4.2' },
      ],
    });
    const settings = containers[0].parts;
    expect(settings.map((s) => [s.kind, s.name])).toEqual([
      ['setting', 'ORDERS_DB'],
      ['setting', 'DB_PASSWORD'],
      ['setting', 'SERVICEBUS__NS'],
    ]);
    // A setting is its name: no value, plain or not.
    for (const s of settings) expect(s.facts).toEqual([]);
    expect(
      r.parts.filter((p) => p.kind === 'scale rule').map((p) => p.name),
    ).toEqual(['http-scale', 'queue-scale']);
  });
  it('never carries the secret note as a Value', () => {
    const r = build([app])!.resources[0];
    expect(JSON.stringify(r.parts)).not.toContain(SECRET_NOTE);
  });
  it('reads a SQL server', () => {
    const r = build([
      {
        name: 'sql1',
        type: 'Microsoft.Sql/servers',
        deep: {
          databases: [{ name: 'orders' }, { name: 'master' }],
          databasesMore: true,
          firewallRules: [{ name: 'AllowAzure' }],
        },
      },
    ])!.resources[0];
    expect(r.parts.map((p) => [p.kind, p.name])).toEqual([
      ['database', 'orders'],
      ['database', 'master'],
      ['firewall rule', 'AllowAzure'],
    ]);
    expect(r.moreNotListed).toEqual(['database']);
  });
  it('reads a storage account', () => {
    const r = build([
      {
        name: 'storders',
        type: 'Microsoft.Storage/storageAccounts',
        deep: {
          containers: [{ name: 'files' }],
          queues: [{ name: 'jobs' }],
          queuesMore: true,
        },
      },
    ])!.resources[0];
    expect(r.parts.map((p) => [p.kind, p.name])).toEqual([
      ['blob container', 'files'],
      ['queue', 'jobs'],
    ]);
    expect(r.moreNotListed).toEqual(['queue']);
  });
  it('reads a service bus namespace with topics and subscriptions', () => {
    const r = build([
      {
        name: 'sb1',
        type: 'Microsoft.ServiceBus/namespaces',
        deep: {
          queues: [{ name: 'orders' }],
          topics: [
            {
              name: 'events',
              subscriptions: [{ name: 'billing' }, { name: 'mail' }],
              subscriptionsMore: true,
            },
            { name: 'bare', subscriptionsNotRead: true },
          ],
        },
      },
    ])!.resources[0];
    expect(r.parts).toEqual([
      { kind: 'queue', name: 'orders', facts: [], parts: [] },
      {
        kind: 'topic',
        name: 'events',
        facts: [],
        parts: [
          { kind: 'subscription', name: 'billing', facts: [], parts: [] },
          { kind: 'subscription', name: 'mail', facts: [], parts: [] },
        ],
      },
      { kind: 'topic', name: 'bare', facts: [], parts: [] },
    ]);
    expect(r.moreNotListed).toEqual(['subscription']);
  });
  it('reads an API Management service', () => {
    const r = build([
      {
        name: 'apim1',
        type: 'Microsoft.ApiManagement/service',
        deep: {
          apis: [
            {
              name: 'a1',
              properties: { displayName: 'Orders', path: 'orders' },
            },
            { name: 'a2', properties: {} },
          ],
          backends: [
            { name: 'b1', properties: { url: 'https://x.example.com/api' } },
            { name: 'b2', properties: { url: SECRET_NOTE } },
            { name: 'b3' },
          ],
          backendsMore: true,
        },
      },
    ])!.resources[0];
    expect(r.parts).toEqual([
      {
        kind: 'API',
        name: 'Orders',
        facts: [{ label: 'Path', text: '/orders' }],
        parts: [],
      },
      { kind: 'API', name: 'a2', facts: [], parts: [] },
      {
        kind: 'backend',
        name: 'b1',
        facts: [{ label: 'Address', text: 'https://x.example.com/api' }],
        parts: [],
      },
      { kind: 'backend', name: 'b2', facts: [], parts: [] },
      { kind: 'backend', name: 'b3', facts: [], parts: [] },
    ]);
    expect(r.moreNotListed).toEqual(['backend']);
  });
  it('gives no parts to any other type', () => {
    const r = build([{ ...vault, deep: { queues: [{ name: 'x' }] } }])!
      .resources[0];
    expect(r.parts).toEqual([]);
    expect(r.moreNotListed).toEqual([]);
  });
});

describe('buildEnvironment, lines', () => {
  const may = (text: string): Made => ({
    name: 'who',
    type: 'Microsoft.App/containerApps',
    lines: [{ label: 'May', text }],
  });
  const linesOf = (made: Made[]) => build(made)!.lines;

  it('turns a May fact about a resource into a line', () => {
    expect(linesOf([app, vault])).toEqual([
      {
        kind: 'may',
        from: 'dev/containerapps-ca-orders-api',
        to: 'dev/vaults-kv-orders-dev',
        text: 'Key Vault Secrets User',
      },
    ]);
  });
  it('ignores case in the name', () => {
    const upper: Made = { ...vault, name: 'KV-Orders-Dev' };
    expect(linesOf([app, upper])).toHaveLength(1);
  });
  it('turns a part of a resource into a line to that resource', () => {
    const st: Made = {
      name: 'storders',
      type: 'Microsoft.Storage/storageAccounts',
    };
    const lines = linesOf([
      may(
        'Blob Reader on storders/blobServices/default/containers/x (part of a resource)',
      ),
      st,
    ]);
    expect(lines).toEqual([
      {
        kind: 'may',
        from: 'dev/containerapps-who',
        to: 'dev/storageaccounts-storders',
        text: 'Blob Reader on blobServices/default/containers/x',
      },
    ]);
  });
  it('gives no line for a resource group, an unknown name or a name held twice', () => {
    expect(linesOf([may('Reader on rg-a (resource group)'), vault])).toEqual(
      [],
    );
    expect(linesOf([may('Reader on nothing (resource)'), vault])).toEqual([]);
    const twin: Made = { ...vault, type: 'Microsoft.Web/sites' };
    expect(
      linesOf([may('Reader on kv-orders-dev (resource)'), vault, twin]),
    ).toEqual([]);
  });
  it('uses the last " on " before the closing bracket', () => {
    expect(
      linesOf([may('Reader on Behalf on kv-orders-dev (resource)'), vault]),
    ).toMatchObject([{ text: 'Reader on Behalf' }]);
  });
  it('links a container app to its environment and a site to its plan', () => {
    const cae: Made = {
      name: 'cae-orders-dev',
      type: 'Microsoft.App/managedEnvironments',
      id: (
        (fixture.properties as Record<string, unknown>)
          .managedEnvironmentId as string
      ).toUpperCase(),
    };
    const plan: Made = { name: 'plan1', type: 'Microsoft.Web/serverfarms' };
    const site: Made = {
      name: 'web1',
      type: 'Microsoft.Web/sites',
      props: {
        properties: {
          serverFarmId: plan.id ?? ids('plan1', 'Microsoft.Web/serverfarms'),
        },
      },
    };
    expect(linesOf([app, cae, plan, site])).toEqual(
      expect.arrayContaining([
        {
          kind: 'runs-in',
          from: 'dev/containerapps-ca-orders-api',
          to: 'dev/managedenvironments-cae-orders-dev',
          text: 'runs in',
        },
        {
          kind: 'runs-in',
          from: 'dev/sites-web1',
          to: 'dev/serverfarms-plan1',
          text: 'runs in',
        },
      ]),
    );
    expect(linesOf([app, plan])).toEqual([]);
  });
  it('uses environmentId when there is no managedEnvironmentId', () => {
    const envId = ids('cae', 'Microsoft.App/managedEnvironments');
    const a: Made = {
      name: 'a',
      type: 'Microsoft.App/containerApps',
      props: { properties: { environmentId: envId } },
    };
    const cae: Made = {
      name: 'cae',
      type: 'Microsoft.App/managedEnvironments',
    };
    expect(linesOf([a, cae])).toMatchObject([{ kind: 'runs-in' }]);
  });
  it('points an API Management backend at the app or site it names', () => {
    const apim: Made = {
      name: 'apim1',
      type: 'Microsoft.ApiManagement/service',
      deep: {
        backends: [
          {
            name: 'orders',
            properties: {
              url: 'HTTPS://CA-orders-api.example.westeurope.azurecontainerapps.io/v1',
            },
          },
          {
            name: 'web',
            properties: { url: 'https://web1.azurewebsites.net' },
          },
          { name: 'bad', properties: { url: 'not a url' } },
          { name: 'secret', properties: { url: SECRET_NOTE } },
        ],
      },
    };
    const site: Made = {
      name: 'web1',
      type: 'Microsoft.Web/sites',
      props: { properties: { defaultHostName: 'web1.azurewebsites.net' } },
    };
    expect(
      linesOf([apim, app, site]).filter((l) => l.kind === 'points-at'),
    ).toEqual([
      {
        kind: 'points-at',
        from: 'dev/service-apim1',
        to: 'dev/containerapps-ca-orders-api',
        text: 'backend orders points at',
      },
      {
        kind: 'points-at',
        from: 'dev/service-apim1',
        to: 'dev/sites-web1',
        text: 'backend web points at',
      },
    ]);
  });
  it('draws no points-at line when two resources hold the backend host', () => {
    const apim: Made = {
      name: 'apim1',
      type: 'Microsoft.ApiManagement/service',
      deep: {
        backends: [
          { name: 'web', properties: { url: 'https://shared.example.net' } },
        ],
      },
    };
    const site = (name: string): Made => ({
      name,
      type: 'Microsoft.Web/sites',
      props: { properties: { defaultHostName: 'shared.example.net' } },
    });
    expect(linesOf([apim, site('web1'), site('web2')])).toEqual([]);
    expect(linesOf([apim, site('web1')])).toHaveLength(1);
  });
  it('draws no runs-in line when two files hold the id it points to', () => {
    const planId = ids('plan1', 'Microsoft.Web/serverfarms');
    const site: Made = {
      name: 'web1',
      type: 'Microsoft.Web/sites',
      props: { properties: { serverFarmId: planId } },
    };
    const plan = (name: string): Made => ({
      name,
      type: 'Microsoft.Web/serverfarms',
      id: planId,
    });
    expect(linesOf([site, plan('plan1')])).toHaveLength(1);
    expect(linesOf([site, plan('plan1'), plan('plan1-copy')])).toEqual([]);
  });
  it('lists lines sorted by kind, from, to, text, without repeats', () => {
    const a = linesOf([app, vault]);
    const b = linesOf([vault, app]);
    expect(a).toEqual(b);
    const two: Made = {
      ...app,
      lines: [
        { label: 'May', text: 'Zed on kv-orders-dev (resource)' },
        { label: 'May', text: 'Alpha on kv-orders-dev (resource)' },
        { label: 'May', text: 'Alpha on kv-orders-dev (resource)' },
      ],
    };
    expect(linesOf([two, vault]).map((l) => l.text)).toEqual(['Alpha', 'Zed']);
  });
});

describe('buildEnvironment, a file with broken Properties JSON', () => {
  it('lists the resource with no parts next to a valid one', () => {
    const good = file(app);
    const bad = file({ ...app, name: 'ca-broken', id: undefined });
    const text = bad.text.replace(
      /(## Properties[\s\S]*?```json\n)[\s\S]*?(\n```)/,
      '$1{ not json$2',
    );
    expect(text).not.toBe(bad.text);
    const overview = renderOverview({
      environment: env,
      at: '2026-12-12T09:05:59Z',
      resources: [good, bad].map((f) => ({ res: f.res, file: f.name })),
      result: ok,
    });
    const built = buildEnvironment('dev', overview, [
      { name: good.name, text: good.text },
      { name: bad.name, text },
    ])!;
    expect(built.resources.map((r) => r.name)).toEqual([
      'ca-broken',
      'ca-orders-api',
    ]);
    expect(built.resources[0].parts).toEqual([]);
    expect(built.resources[1].parts.length).toBeGreaterThan(0);
  });
});

describe('the service map', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(
      dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })),
    );
  });

  let azRuns = 0;
  async function service(archived = false) {
    azRuns = 0;
    const dir = await fs.mkdtemp(join(os.tmpdir(), 'shellie-map-'));
    dirs.push(dir);
    const brain = { id: 'b1', path: dir, archived } as unknown as Brain;
    const svc = createBrainAzure({
      brains: {
        get: (id) => (id === 'b1' ? brain : undefined),
        patch: async () => brain,
      },
      git: {} as GitClient,
      run: async () => {
        azRuns++;
        throw new Error('az must not run');
      },
      jobRunning: () => false,
      changed: () => undefined,
      progress: () => undefined,
      event: () => undefined,
    });
    return { dir, svc };
  }

  async function write(dir: string, rel: string, text: string) {
    await fs.mkdir(join(dir, rel, '..'), { recursive: true });
    await fs.writeFile(join(dir, rel), text);
  }

  async function environment(
    dir: string,
    slug: string,
    e: AzureEnvironment,
    made: Made[],
  ) {
    const files = made.map(file);
    await write(
      dir,
      `sources/azure/${slug}/overview.md`,
      renderOverview({
        environment: e,
        at: '2026-12-12T09:05:59Z',
        resources: files.map((f) => ({ res: f.res, file: f.name })),
        result: { ...ok, name: e.name },
      }),
    );
    for (const f of files)
      await write(dir, `sources/azure/${slug}/${f.name}`, f.text);
  }

  it('gives an empty map for a brain without Azure files', async () => {
    const { svc } = await service();
    expect(await svc.map('b1')).toEqual({
      environments: [],
      pagesByResource: {},
      resourcesByPage: {},
    });
  });

  it('reads two environments and the wiki pages that name a resource', async () => {
    const { dir, svc } = await service(true);
    await environment(dir, 'dev', env, [app, vault]);
    await environment(dir, 'prod', { ...env, name: 'Prod' }, [vault]);
    await write(
      dir,
      'wiki/orders.md',
      '---\ntitle: Orders\nlast_updated: 2026-12-01\n---\n# Orders\nSecrets live in kv-orders-dev.\n',
    );
    await write(dir, 'wiki/other.md', '# Other\nNothing here.\n');
    const map = await svc.map('b1');
    expect(map.environments.map((e) => e.slug)).toEqual(['dev', 'prod']);
    expect(map.environments[0].resources.map((r) => r.name)).toContain(
      'ca-orders-api',
    );
    expect(map.pagesByResource).toEqual({
      'kv-orders-dev': ['wiki/orders.md'],
    });
    expect(map.resourcesByPage).toEqual({
      'wiki/orders.md': ['kv-orders-dev'],
    });
  });

  it('skips a folder that has no overview and one that is not an overview', async () => {
    const { dir, svc } = await service();
    await environment(dir, 'dev', env, [vault]);
    await write(dir, 'sources/azure/stray/kv-x.md', 'text');
    await write(dir, 'sources/azure/odd/overview.md', '# Not an overview\n');
    expect((await svc.map('b1')).environments.map((e) => e.slug)).toEqual([
      'dev',
    ]);
  });

  it('overviews lists the read environments from files alone, never running az', async () => {
    const { dir, svc } = await service();
    await write(
      dir,
      'brain/azure.json',
      JSON.stringify({
        environments: [
          { ...env, subscriptionId: '11111111-2222-3333-4444-555555555555' },
        ],
      }),
    );
    expect(await svc.overviews('b1')).toEqual([]);
    await environment(dir, 'dev', env, [vault]);
    await environment(dir, 'prod', { ...env, name: 'Prod' }, [vault]);
    expect(await svc.overviews('b1')).toEqual(['dev', 'prod']);
    expect(azRuns).toBe(0);
  });

  it('keeps the map until a file of it changes in size or time', async () => {
    const { dir, svc } = await service();
    await environment(dir, 'dev', env, [vault]);
    await write(
      dir,
      'wiki/orders.md',
      '# Orders\nSecrets live in kv-orders-dev.\n',
    );
    const first = await svc.map('b1');
    expect(await svc.map('b1')).toBe(first);
    // A new wiki page that names the vault: a new, correct map.
    await write(dir, 'wiki/more.md', '# More\nAlso kv-orders-dev.\n');
    const second = await svc.map('b1');
    expect(second).not.toBe(first);
    expect(second.pagesByResource['kv-orders-dev']).toEqual([
      'wiki/more.md',
      'wiki/orders.md',
    ]);
    expect(await svc.map('b1')).toBe(second);
    // A rewrite with the same size but a later time.
    const file1 = join(dir, 'wiki/more.md');
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(file1, later, later);
    expect(await svc.map('b1')).not.toBe(second);
    // A resource file that goes away.
    const third = await svc.map('b1');
    await fs.rm(join(dir, 'sources/azure/dev', file(vault).name));
    const fourth = await svc.map('b1');
    expect(fourth).not.toBe(third);
    expect(fourth.environments[0].resources).toEqual([]);
  });

  it('throws for an unknown brain', async () => {
    const { svc } = await service();
    await expect(svc.map('nope')).rejects.toThrow('Unknown brain');
  });
});
