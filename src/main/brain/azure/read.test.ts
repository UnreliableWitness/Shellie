import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureConfig } from '../../../shared/brainAzure';
import { GitClient } from '../../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../../test-helpers/gitRepo';
import { AZURE_MESSAGE } from '../brainCommits';
import type { AzResource, AzRun } from './az';
import { writeAzureConfig } from './config';
import { AZURE_DIR, readAzure } from './read';
import { parseResourceFile } from './render';
import { FORBIDDEN, fixture } from './readers/fakeAz.testhelper';

const SUB = '00000000-0000-0000-0000-000000000000';
const groupId = (group: string) =>
  `/subscriptions/${SUB}/resourceGroups/${group}`;
const CA_ID = `${groupId('rg-orders-dev')}/providers/Microsoft.App/containerApps/ca-orders-api`;
const LOGS_ID = `${groupId('rg-orders-dev')}/providers/Microsoft.OperationalInsights/workspaces/logs-dev`;
const QA_ID = `${groupId('rg-orders-qa')}/providers/Microsoft.OperationalInsights/workspaces/logs-qa`;

const listed = (id: string, type: string): AzResource => ({
  id,
  name: id.split('/').pop()!,
  type,
  location: 'westeurope',
  tags: {},
});
const CA = listed(CA_ID, 'Microsoft.App/containerApps');
const LOGS = listed(LOGS_ID, 'Microsoft.OperationalInsights/workspaces');
const QA_LOGS = listed(QA_ID, 'Microsoft.OperationalInsights/workspaces');

const generic = (res: AzResource) => ({
  id: res.id,
  name: res.name,
  type: res.type,
  location: res.location,
  etag: 'changes-every-time',
  properties: { retentionInDays: 30, provisioningState: 'Succeeded' },
});

const SIGNED_OUT = {
  code: 1,
  stdout: '',
  stderr: "ERROR: Please run 'az login' to setup account.",
};

/** A fake Azure: group listings, `resource show` answers and `rest` routes, with calls in flight counted. */
function fakeAzure() {
  const world = {
    lists: {} as Record<string, AzResource[] | 'not-found'>,
    shows: {} as Record<string, unknown>,
    rest: {} as Record<string, unknown>,
    signedOut: false,
    roleForbidden: false,
    onCall: (_args: string[]) => {},
  };
  const calls: string[][] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const ok = (v: unknown) => ({
    code: 0,
    stdout: JSON.stringify(v),
    stderr: '',
  });
  const run: AzRun = async (args) => {
    calls.push(args);
    world.onCall(args);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((r) => setImmediate(r));
      if (world.signedOut) return SIGNED_OUT;
      const verb = args.slice(0, 2).join(' ');
      if (verb === 'account show')
        return ok({ tenantId: 't', user: { name: 'someone@example.com' } });
      if (verb === 'resource list') {
        const list = world.lists[args[args.indexOf('--resource-group') + 1]];
        if (list === undefined || list === 'not-found')
          return {
            code: 3,
            stdout: '',
            stderr:
              '(ResourceGroupNotFound) Resource group could not be found.',
          };
        return ok(list);
      }
      if (verb === 'role assignment')
        return world.roleForbidden
          ? {
              code: 1,
              stdout: '',
              stderr:
                '(AuthorizationFailed) The client does not have authorization',
            }
          : ok([]);
      if (verb === 'resource show') {
        const answer = world.shows[args[args.indexOf('--ids') + 1]];
        return answer === undefined
          ? { code: 3, stdout: '', stderr: '(ResourceNotFound) gone' }
          : ok(answer);
      }
      if (args[0] === 'rest') {
        const url = new URL(args[args.indexOf('--url') + 1]);
        const key = Object.keys(world.rest).find((k) =>
          url.pathname.endsWith(k),
        );
        if (key === undefined)
          return { code: 3, stdout: '', stderr: '(ResourceNotFound) none' };
        if (world.rest[key] === FORBIDDEN)
          return {
            code: 1,
            stdout: '',
            stderr:
              '(AuthorizationFailed) The client does not have authorization',
          };
        return ok(world.rest[key]);
      }
      return { code: 2, stdout: '', stderr: `unexpected ${args.join(' ')}` };
    } finally {
      inFlight--;
    }
  };
  return { world, run, calls, maxInFlight: () => maxInFlight };
}

const env = (name: string, ...resourceGroups: string[]) => ({
  name,
  subscriptionId: SUB,
  subscriptionName: 'Orders',
  resourceGroups,
});

describe('readAzure', () => {
  const client = new GitClient();
  let brain: string;
  let az: ReturnType<typeof fakeAzure>;
  let config: AzureConfig;
  const now = () => new Date('2026-12-12T09:30:00Z');
  const read = (extra: Partial<Parameters<typeof readAzure>[0]> = {}) =>
    readAzure({
      run: az.run,
      git: client,
      brainDir: brain,
      config,
      now,
      ...extra,
    });
  const file = (rel: string) => path.join(brain, AZURE_DIR, rel);
  const text = (rel: string) => readFileSync(file(rel), 'utf8');
  const head = () => git(brain, 'rev-parse', 'HEAD').trim();
  const status = () => git(brain, 'status', '--porcelain').trim();

  beforeEach(() => {
    brain = makeRepo('brain');
    az = fakeAzure();
    az.world.lists = { 'rg-orders-dev': [CA, LOGS], 'rg-orders-qa': [QA_LOGS] };
    az.world.shows = {
      [CA_ID]: fixture('containerapp-show.json'),
      [LOGS_ID]: generic(LOGS),
      [QA_ID]: generic(QA_LOGS),
    };
    az.world.rest = {
      '/authConfigs': fixture('containerapp-authconfigs.json'),
    };
    config = {
      environments: [env('dev', 'rg-orders-dev'), env('QA', 'rg-orders-qa')],
    };
  });
  afterEach(() => cleanupTempRepos());

  it('writes every resource and an overview per environment in one commit', async () => {
    writeFileSync(path.join(brain, 'notes.md'), 'my own work\n');
    const before = head();
    const r = await read();
    expect(r).toMatchObject({ ok: true, problem: null, committed: true });
    expect(r.environments.map((e) => [e.name, e.resources, e.added])).toEqual([
      ['dev', 2, 2],
      ['QA', 1, 1],
    ]);
    expect(r.environments[0].genericOnly).toEqual([
      'microsoft.operationalinsights/workspaces',
    ]);
    const ca = text('dev/containerapps-ca-orders-api.md');
    expect(ca).toContain(
      '| Sign-in | Easy Auth on, Entra ID, unauthenticated requests → 401 |',
    );
    expect(ca).not.toContain('etag');
    expect(text('dev/workspaces-logs-dev.md')).not.toContain(
      'changes-every-time',
    );
    expect(text('dev/overview.md')).toContain('Read on 2026-12-12 09:30 UTC');
    expect(existsSync(file('qa/overview.md'))).toBe(true);
    expect(git(brain, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe(
      '1',
    );
    expect(git(brain, 'log', '-1', '--format=%s').trim()).toBe(AZURE_MESSAGE);
    // Other work in the brain stays out of the commit.
    expect(status()).toBe('?? notes.md');
  });

  it('rebuilds index.md in the same commit, one commit per read', async () => {
    mkdirSync(path.join(brain, 'wiki'));
    await writeAzureConfig(brain, config);
    git(brain, 'add', '-A');
    git(brain, 'commit', '-q', '-m', 'setup');
    const before = head();
    await read({ index: { brainName: 'Acme', jobRunning: () => false } });
    expect(git(brain, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe(
      '1',
    );
    expect(git(brain, 'log', '-1', '--format=%s').trim()).toBe(AZURE_MESSAGE);
    const committed = git(brain, 'show', '--name-only', '--format=', 'HEAD');
    expect(committed.split('\n')).toContain('index.md');
    expect(readFileSync(path.join(brain, 'index.md'), 'utf8')).toContain(
      '- [dev](sources/azure/dev/overview.md): 2 resources\n- [QA](sources/azure/qa/overview.md): 1 resource\n',
    );
    const after = head();
    const r = await read({
      index: { brainName: 'Acme', jobRunning: () => false },
    });
    expect(r.committed).toBe(false);
    expect(head()).toBe(after);
    expect(status()).toBe('');
  });

  it('leaves index.md alone when a job runs at commit time, or without an index to rebuild', async () => {
    mkdirSync(path.join(brain, 'wiki'));
    let job = false;
    // The job starts while the read runs: asked when the read commits, not when it starts.
    az.world.onCall = () => {
      job = true;
    };
    const r = await read({
      index: { brainName: 'Acme', jobRunning: () => job },
    });
    expect(r.committed).toBe(true);
    expect(existsSync(path.join(brain, 'index.md'))).toBe(false);
    await read({ index: null });
    expect(existsSync(path.join(brain, 'index.md'))).toBe(false);
  });

  it('commits the Azure files when the index cannot be rebuilt', async () => {
    mkdirSync(path.join(brain, 'wiki'));
    // A folder where index.md goes: the rebuild fails.
    mkdirSync(path.join(brain, 'index.md'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = head();
    const r = await read({
      index: { brainName: 'Acme', jobRunning: () => false },
    });
    expect(r).toMatchObject({ ok: true, committed: true });
    expect(git(brain, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe(
      '1',
    );
    const committed = git(brain, 'show', '--name-only', '--format=', 'HEAD');
    expect(committed).not.toContain('index.md');
    expect(committed).toContain('sources/azure/dev/overview.md');
    expect(errors).toHaveBeenCalledWith(
      'Azure read: index not rebuilt',
      expect.any(String),
    );
    errors.mockRestore();
  });

  it('commits nothing and touches no file when nothing changed', async () => {
    await read();
    const before = head();
    const mtime = statSync(file('dev/containerapps-ca-orders-api.md')).mtimeMs;
    const r = await read();
    expect(r.committed).toBe(false);
    expect(r.environments[0]).toMatchObject({
      added: 0,
      changed: 0,
      removed: 0,
    });
    expect(head()).toBe(before);
    expect(status()).toBe('');
    expect(statSync(file('dev/containerapps-ca-orders-api.md')).mtimeMs).toBe(
      mtime,
    );
  });

  it('changes nothing when az is signed out from the start', async () => {
    az.world.signedOut = true;
    const before = head();
    const r = await read();
    expect(r).toMatchObject({
      ok: false,
      problem: 'signed-out',
      committed: false,
    });
    expect(head()).toBe(before);
    expect(existsSync(path.join(brain, AZURE_DIR))).toBe(false);
  });

  it('keeps what was read when the sign-in ends after the first environment (Review Focus 2)', async () => {
    await read();
    const qaBefore = text('qa/workspaces-logs-qa.md');
    az.world.shows[LOGS_ID] = {
      ...generic(LOGS),
      properties: { retentionInDays: 90 },
    };
    az.world.shows[QA_ID] = {
      ...generic(QA_LOGS),
      properties: { retentionInDays: 90 },
    };
    az.world.onCall = (args) => {
      if (args.includes('rg-orders-qa')) az.world.signedOut = true;
    };
    const r = await read({ now: () => new Date('2026-12-13T09:30:00Z') });
    expect(r.ok).toBe(true);
    expect(r.committed).toBe(true);
    expect(r.environments[0]).toMatchObject({ notRefreshed: null, changed: 1 });
    expect(r.environments[1]).toMatchObject({
      notRefreshed: 'signed-out',
      changed: 0,
    });
    expect(text('dev/workspaces-logs-dev.md')).toContain(
      '"retentionInDays": 90',
    );
    expect(text('qa/workspaces-logs-qa.md')).toBe(qaBefore);
    const qa = text('qa/overview.md');
    expect(qa).toContain('Not refreshed on 2026-12-13: not signed in to Azure');
    expect(qa).toContain('Read on 2026-12-12 09:30 UTC');
    expect(qa).toContain('[logs-qa](workspaces-logs-qa.md)');
  });

  it('stops calling az once a resource read answers signed out', async () => {
    az.world.lists['rg-orders-dev'] = Array.from({ length: 40 }, (_, i) =>
      listed(
        `${groupId('rg-orders-dev')}/providers/Microsoft.Network/publicIPAddresses/ip-${i}`,
        'Microsoft.Network/publicIPAddresses',
      ),
    );
    let shows = 0;
    az.world.onCall = (args) => {
      if (args[1] === 'show' && args[0] === 'resource' && ++shows === 3)
        az.world.signedOut = true;
    };
    const r = await read();
    expect(r.environments[0].failed.length).toBeGreaterThan(30);
    expect(r.environments[1].notRefreshed).toBe('signed-out');
    expect(shows).toBeLessThanOrEqual(6);
  });

  it('removes no file of an environment when one of its groups cannot be listed (Review Focus 3)', async () => {
    await read();
    const before = text('dev/workspaces-logs-dev.md');
    az.world.lists['rg-orders-dev'] = [CA];
    config = {
      environments: [
        env('dev', 'rg-orders-dev', 'rg-typo'),
        env('QA', 'rg-orders-qa'),
      ],
    };
    const r = await read();
    expect(r.environments[0]).toMatchObject({
      notRefreshed: 'not-found',
      removed: 0,
    });
    expect(text('dev/workspaces-logs-dev.md')).toBe(before);
    expect(text('dev/overview.md')).toContain('a resource group was not found');
  });

  it('removes the file of a resource the listing no longer has', async () => {
    await read();
    az.world.lists['rg-orders-dev'] = [CA];
    const r = await read();
    expect(r.environments[0]).toMatchObject({ removed: 1, resources: 1 });
    expect(r.committed).toBe(true);
    expect(existsSync(file('dev/workspaces-logs-dev.md'))).toBe(false);
    expect(text('dev/overview.md')).not.toContain('logs-dev');
    expect(status()).toBe('');
  });

  it('says in the commit body what changed, per environment', async () => {
    const body = () => git(brain, 'log', '-1', '--format=%b').trim();
    await read();
    expect(body()).toBe('dev: 2 new resources\nQA: 1 new resource');
    az.world.lists['rg-orders-dev'] = [CA];
    az.world.shows[QA_ID] = {
      ...generic(QA_LOGS),
      properties: { retentionInDays: 90 },
    };
    await read();
    expect(git(brain, 'log', '-1', '--format=%s').trim()).toBe(AZURE_MESSAGE);
    expect(body()).toBe(
      'dev: logs-dev removed\nQA: details changed on logs-qa',
    );
    // Only the overviews: no body.
    const r = await read({ now: () => new Date('2026-12-13T06:00:00Z') });
    expect(r.committed).toBe(true);
    expect(body()).toBe('');
  });

  it('leaves the overviews alone on a quiet read the same day', async () => {
    await read();
    const before = head();
    const r = await read({ now: () => new Date('2026-12-12T17:45:00Z') });
    expect(r.committed).toBe(false);
    expect(head()).toBe(before);
    expect(text('dev/overview.md')).toContain('Read on 2026-12-12 09:30 UTC');
  });

  it('rewrites only the overviews on a quiet read the next day', async () => {
    await read();
    const before = head();
    const r = await read({ now: () => new Date('2026-12-13T06:00:00Z') });
    expect(r.committed).toBe(true);
    expect(git(brain, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe(
      '1',
    );
    expect(
      git(brain, 'diff', '--name-only', before, 'HEAD').trim().split('\n'),
    ).toEqual([
      'sources/azure/dev/overview.md',
      'sources/azure/qa/overview.md',
    ]);
    expect(text('dev/overview.md')).toContain('Read on 2026-12-13 06:00 UTC');
  });

  it('rewrites the overview the same day when a resource newly fails', async () => {
    await read();
    delete az.world.shows[LOGS_ID];
    const r = await read({ now: () => new Date('2026-12-12T17:45:00Z') });
    expect(r.committed).toBe(true);
    const overview = text('dev/overview.md');
    expect(overview).toContain('Read on 2026-12-12 17:45 UTC');
    expect(overview).toContain('## Failed on the last read\n\n- logs-dev');
  });

  it('keeps an earlier overview whole when the environment cannot be listed', async () => {
    delete az.world.shows[LOGS_ID];
    await read();
    const before = text('dev/overview.md');
    az.world.lists['rg-orders-dev'] = 'not-found';
    await read({ now: () => new Date('2026-12-13T08:00:00Z') });
    const line = 'Not refreshed on 2026-12-13: a resource group was not found';
    expect(text('dev/overview.md')).toBe(
      before.replace('Read on ', `${line}\nRead on `),
    );
    // A failed read later the same day leaves the overview as it is: no commit.
    const head1 = head();
    const r = await read({ now: () => new Date('2026-12-13T15:00:00Z') });
    expect(r.committed).toBe(false);
    expect(head()).toBe(head1);
    // A second failed read replaces its line, never adds one.
    az.world.lists['rg-orders-dev'] = 'not-found';
    await read({ now: () => new Date('2026-12-14T08:00:00Z') });
    expect(text('dev/overview.md')).toBe(
      before.replace(
        'Read on ',
        `${line.replace('2026-12-13', '2026-12-14')}\nRead on `,
      ),
    );
  });

  it('writes a not-refreshed overview with no resources when there was none', async () => {
    az.world.lists['rg-orders-qa'] = 'not-found';
    const r = await read();
    expect(r.environments[1].notRefreshed).toBe('not-found');
    const qa = text('qa/overview.md');
    expect(qa).toContain(
      'Not refreshed on 2026-12-12: a resource group was not found',
    );
    expect(qa).toContain('No resources.');
    expect(qa).not.toContain('Read on');
  });

  it('keeps a failed resource read as it was', async () => {
    await read();
    const before = text('dev/workspaces-logs-dev.md');
    delete az.world.shows[LOGS_ID];
    const r = await read();
    expect(r.environments[0].failed).toEqual(['logs-dev']);
    expect(text('dev/workspaces-logs-dev.md')).toBe(before);
    expect(text('dev/overview.md')).toContain(
      '[logs-dev](workspaces-logs-dev.md)',
    );
  });

  it('keeps the earlier sign-in under "Last read earlier" when this reader may not read it', async () => {
    await read();
    const day = git(brain, 'log', '-1', '--format=%cs').trim();
    az.world.rest['/authConfigs'] = FORBIDDEN;
    const r = await read();
    expect(r.environments[0].notReadable).toEqual(['ca-orders-api: sign-in']);
    const ca = text('dev/containerapps-ca-orders-api.md');
    expect(ca).not.toContain('| Sign-in |');
    expect(ca).toContain(
      `- Sign-in: Easy Auth on, Entra ID, unauthenticated requests → 401 (read on ${day}; not readable on the latest read)`,
    );
    // A third weak read carries it again, unchanged.
    const second = head();
    await read();
    expect(text('dev/containerapps-ca-orders-api.md')).toBe(ca);
    expect(head()).toBe(second);
  });

  it('writes what the deep reader read as its own section, and a weaker read keeps it', async () => {
    await read();
    const ca = text('dev/containerapps-ca-orders-api.md');
    const deep = ca.slice(
      ca.indexOf('## Deep read'),
      ca.indexOf('## Properties'),
    );
    expect(deep).toContain('"authConfigs"');
    expect(deep).toContain('"unauthenticatedClientAction"');
    expect(deep).not.toContain('"systemData"');
    // A file with no deep reader has none.
    expect(text('dev/workspaces-logs-dev.md')).not.toContain('## Deep read');
    // The sign-in may not be read now: its part stays, named as kept.
    az.world.rest['/authConfigs'] = FORBIDDEN;
    await read();
    const weak = text('dev/containerapps-ca-orders-api.md');
    const weakDeep = weak.slice(
      weak.indexOf('## Deep read'),
      weak.indexOf('## Properties'),
    );
    expect(weakDeep).toBe(
      deep.replace(/\n+$/, '\n\nKept from an earlier read: authConfigs\n\n'),
    );
    expect(parseResourceFile(weak)?.deep).toEqual(parseResourceFile(ca)?.deep);
  });

  it('never carries a deep part Azure dropped because role assignments may not be read', async () => {
    await read();
    const rel = 'dev/containerapps-ca-orders-api.md';
    // An earlier read had a part this one does not give.
    writeFileSync(
      file(rel),
      text(rel).replace(
        '```json\n{\n',
        '```json\n{\n  "gonePart": [\n    "x"\n  ],\n',
      ),
    );
    git(brain, 'commit', '-q', '-am', 'earlier');
    expect(parseResourceFile(text(rel))?.deep).toHaveProperty('gonePart');
    az.world.roleForbidden = true;
    const r = await read();
    expect(r.environments[0].notReadable).toContain('ca-orders-api: may');
    expect(text(rel)).not.toContain('gonePart');
    expect(text(rel)).not.toContain('Kept from an earlier read');
  });

  it('reads a large environment a few at a time and reports progress (Review Focus 5)', async () => {
    const many = Array.from({ length: 600 }, (_, i) =>
      listed(
        `${groupId('rg-orders-dev')}/providers/Microsoft.Network/publicIPAddresses/ip-${i}`,
        'Microsoft.Network/publicIPAddresses',
      ),
    );
    az.world.lists['rg-orders-dev'] = many;
    for (const res of many) az.world.shows[res.id] = generic(res);
    config = { environments: [env('dev', 'rg-orders-dev')] };
    const progress: { done: number; total: number }[] = [];
    const r = await read({ onProgress: (p) => progress.push(p) });
    expect(r.environments[0].resources).toBe(600);
    expect(az.maxInFlight()).toBeLessThanOrEqual(4);
    expect(az.maxInFlight()).toBeGreaterThanOrEqual(2);
    expect(progress.at(-1)).toEqual({
      environment: 'dev',
      done: 600,
      total: 600,
    });
  });

  it('writes nothing when stopped midway, over files an earlier read wrote', async () => {
    const many = Array.from({ length: 600 }, (_, i) =>
      listed(
        `${groupId('rg-orders-dev')}/providers/Microsoft.Network/publicIPAddresses/ip-${i}`,
        'Microsoft.Network/publicIPAddresses',
      ),
    );
    az.world.lists['rg-orders-dev'] = many;
    for (const res of many) az.world.shows[res.id] = generic(res);
    await read();
    const kept = text('dev/publicipaddresses-ip-1.md');
    // The next read would change every file.
    for (const res of many)
      az.world.shows[res.id] = {
        ...generic(res),
        properties: { retentionInDays: 90 },
      };
    az.world.lists['rg-orders-dev'] = [...many, CA];
    const stop = new AbortController();
    let shows = 0;
    az.world.onCall = (args) => {
      if (args[0] === 'resource' && args[1] === 'show' && ++shows === 100)
        stop.abort();
    };
    const before = head();
    await expect(read({ signal: stop.signal })).rejects.toThrow();
    expect(shows).toBeLessThan(110);
    expect(head()).toBe(before);
    expect(status()).toBe('');
    expect(text('dev/publicipaddresses-ip-1.md')).toBe(kept);
  });

  it('stops before the first call when already stopped', async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(read({ signal: stop.signal })).rejects.toThrow();
    expect(az.calls).toEqual([]);
  });

  it('writes tags by name only when they hold a secret', async () => {
    az.world.lists['rg-orders-dev'] = [
      {
        ...LOGS,
        tags: { owner: 'team-a', conn: 'AccountKey=abcdefghijklmnop;' },
      },
    ];
    await read();
    const logs = text('dev/workspaces-logs-dev.md');
    expect(logs).not.toContain('abcdefghijklmnop');
    expect(logs).toMatch(
      /^tags: .*"conn":"\(secret, name only\)".*"owner":"team-a"/m,
    );
  });

  it("leaves a person's own file in the folder alone", async () => {
    await read();
    writeFileSync(file('dev/notes.md'), 'my notes on dev\n');
    writeFileSync(
      file('dev/handwritten.md'),
      '---\nid: "foo"\ntype: "note"\n---\n# mine\n',
    );
    const before = head();
    const quiet = await read();
    expect(quiet.committed).toBe(false);
    expect(head()).toBe(before);
    // A read that changes something commits only its own files.
    az.world.lists['rg-orders-dev'] = [CA];
    const r = await read();
    expect(r.committed).toBe(true);
    expect(existsSync(file('dev/handwritten.md'))).toBe(true);
    expect(status().split('\n').sort()).toEqual([
      '?? sources/azure/dev/handwritten.md',
      '?? sources/azure/dev/notes.md',
    ]);
  });

  it('commits what a read cut off before its commit left behind', async () => {
    await read();
    az.world.shows[LOGS_ID] = {
      ...generic(LOGS),
      properties: { retentionInDays: 90 },
    };
    const refusing = {
      run: (dir: string, args: string[]) =>
        args[0] === 'commit'
          ? Promise.reject(new Error('git refused the commit'))
          : client.run(dir, args),
    } as unknown as GitClient;
    const before = head();
    const failedRead = await read({ git: refusing });
    expect(failedRead).toMatchObject({
      ok: false,
      problem: 'failed',
      committed: false,
    });
    expect(failedRead.environments.map((e) => e.name)).toEqual(['dev', 'QA']);
    expect(head()).toBe(before);
    // The file is on disk but not committed; the next read finds nothing to write and still commits it.
    const r = await read();
    expect(r.committed).toBe(true);
    expect(status()).toBe('');
    expect(
      git(brain, 'show', 'HEAD:sources/azure/dev/workspaces-logs-dev.md'),
    ).toContain('"retentionInDays": 90');
  });

  it('never removes the files of an environment with no resource group', async () => {
    await read();
    config = { environments: [env('dev'), env('QA', 'rg-orders-qa')] };
    const r = await read();
    expect(r.environments[0]).toMatchObject({
      notRefreshed: 'failed',
      removed: 0,
    });
    expect(existsSync(file('dev/workspaces-logs-dev.md'))).toBe(true);
    expect(existsSync(file('dev/containerapps-ca-orders-api.md'))).toBe(true);
  });
});
