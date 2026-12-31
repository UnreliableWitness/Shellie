import { PrivateMessageError } from './privateMessage';
import { sentTelemetry } from '../test-helpers/sentTelemetry';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Handlers } from '../../shared/ipc';
import { sentAt } from '../ipc/sentAt';
import { TokenUnavailableError } from '../services/ConnectionStore';
import { NoopTelemetry, type Telemetry } from './AppInsightsClient';
import {
  adoOperation,
  changedKeys,
  forwardRendererTelemetry,
  installId,
  pathOperation,
  sensitiveValues,
  telemetryOptedOut,
  timedFetch,
  trackHandlerFailures,
} from './helpers';
import { PerfStats } from './perf';

function recorder() {
  const calls: [string, ...unknown[]][] = [];
  const t: Telemetry = {
    ...NoopTelemetry,
    event: (...a) => calls.push(['event', ...a]),
    pageView: (...a) => calls.push(['pageView', ...a]),
    exception: (...a) => calls.push(['exception', ...a]),
    exceptionParts: (...a) => calls.push(['exceptionParts', ...a]),
    dependency: (...a) => calls.push(['dependency', ...a]),
  };
  return { t, calls };
}

describe('adoOperation', () => {
  it('replaces a repository name in a git route', () => {
    expect(
      adoOperation(
        'https://dev.azure.com/acme/Other/_apis/git/repositories/secret-repo/pullrequests?x=1',
      ).name,
    ).toBe('GET _apis/git/repositories/{repo}/pullrequests');
    expect(
      adoOperation(
        'https://dev.azure.com/acme/Other/_apis/git/repositories/0f8fad5b-d9cb-469f-a165-70867728950e/pullrequests/7',
      ).name,
    ).toBe('GET _apis/git/repositories/{id}/pullrequests/{id}');
  });
  it('keeps only the API route, with ids replaced', () => {
    expect(
      adoOperation(
        'https://dev.azure.com/acme/Secret%20Project/_apis/wit/workitems/42?api-version=7.1',
      ),
    ).toEqual({
      name: 'GET _apis/wit/workitems/{id}',
      target: 'dev.azure.com',
    });
    expect(
      adoOperation('https://acme.visualstudio.com/p/_apis/wit/wiql', 'post'),
    ).toEqual({ name: 'POST _apis/wit/wiql', target: 'visualstudio.com' });
    expect(adoOperation('https://dev.azure.com/acme/p').name).toBe(
      'GET (other)',
    );
  });
});

describe('timedFetch', () => {
  it('records a dependency per request without the URL', async () => {
    const { t, calls } = recorder();
    const f = timedFetch(
      t,
      (async () =>
        new Response('', { status: 401 })) as unknown as typeof fetch,
    );
    await f('https://dev.azure.com/acme/p/_apis/projects/p');
    const [kind, dep] = calls[0] as [string, Record<string, unknown>];
    expect(kind).toBe('dependency');
    expect(dep).toMatchObject({
      name: 'GET _apis/projects/{project}',
      target: 'dev.azure.com',
      resultCode: '401',
      success: false,
    });
    expect(JSON.stringify(dep)).not.toContain('acme');
  });

  it('records a failed request and rethrows', async () => {
    const { t, calls } = recorder();
    const f = timedFetch(t, (async () => {
      throw new Error('ENOTFOUND');
    }) as unknown as typeof fetch);
    await expect(f('https://dev.azure.com/a/_apis/x')).rejects.toThrow(
      'ENOTFOUND',
    );
    expect(calls[0][1]).toMatchObject({ resultCode: 'error', success: false });
  });

  it('names a request by its path on a fixed target, never the host or query', async () => {
    const { t, calls } = recorder();
    const f = timedFetch(
      t,
      (async () => new Response('{}')) as unknown as typeof fetch,
      pathOperation('cost-server'),
    );
    await f('https://costs.acme.example/api/v1/hello?email=me%40acme.example');
    await f('https://costs.acme.example/api/v1/records/42', { method: 'post' });
    expect(calls.map((c) => c[1])).toMatchObject([
      { name: 'GET /api/v1/hello', target: 'cost-server', success: true },
      { name: 'POST /api/v1/records/{id}', target: 'cost-server' },
    ]);
    expect(JSON.stringify(calls)).not.toContain('acme');
  });
});

describe('trackHandlerFailures', () => {
  it('reports the channel of a rejected call, not its arguments, and rethrows', async () => {
    const { t, calls } = recorder();
    const wrapped = trackHandlerFailures(
      {
        'repos:add': async () => {
          throw new Error('nope');
        },
        'repos:list': async () => [],
      } as unknown as Handlers,
      t,
    );
    await expect(wrapped['repos:add']('/Users/x/secret')).rejects.toThrow(
      'nope',
    );
    expect(await wrapped['repos:list']()).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0][2]).toEqual({ source: 'ipc', channel: 'repos:add' });
  });

  it('sends the fixed sentence of an error whose message names things, once, never the message itself', async () => {
    const said =
      'These changed since the ontology was accepted: Steering committee';
    const t = sentTelemetry();
    try {
      // The person still reads the full sentence.
      expect(
        await t.call('brain:ontology:takeBack', async () => {
          throw new PrivateMessageError(
            said,
            'Take back of the ontology refused.',
          );
        }),
      ).toBe(said);
      const { text, exceptions } = await t.sent();
      expect(text).toContain('Take back of the ontology refused.');
      expect(text).toContain('brain:ontology:takeBack');
      expect(text).not.toContain('Steering');
      // Electron logs a failed call too: that is the same one.
      expect(exceptions).toBe(1);
    } finally {
      t.undo();
    }
  });

  it('sends the fixed sentence too for what the window says of it, in a notice or as an error', async () => {
    const said =
      'Steering committee could not be shared: its folder is open in the team of Robin';
    const t = sentTelemetry();
    const notice = (message: string) =>
      forwardRendererTelemetry(
        { type: 'event', name: 'notice', props: { level: 'error', message } },
        t.client,
      );
    try {
      await t.call('brain:teams:inspect', async () => {
        throw new PrivateMessageError(said, 'A Teams folder call failed.');
      });
      notice(said);
      notice(`The folder was not opened. ${said}. Try again.`);
      // Longer than a property may be: what is cut off may not hide what it is.
      notice(`${'x'.repeat(190)} ${said}`);
      notice(said.slice(0, 60));
      forwardRendererTelemetry(
        {
          type: 'exception',
          errorType: 'Error',
          message: said,
          stack: `Error: ${said}\n    at share (app.js:1:2)`,
        },
        t.client,
      );
      console.error(`[teams] ${said}`);
      notice('Another failure');
      const { text } = await t.sent();
      expect(text).not.toMatch(/steering|robin/i);
      expect(text).toContain('The folder was not opened. A Teams folder call');
      expect(text).toContain('at share (app.js:1:2)');
      expect(text).toContain('Another failure');
    } finally {
      t.undo();
    }
  });

  it('adds why a stored token could not be read', async () => {
    const { t, calls } = recorder();
    const wrapped = trackHandlerFailures(
      {
        'workItems:types': async () => {
          throw new TokenUnavailableError('Stored token could not be read', {
            cause: new Error('bad key'),
          });
        },
      } as unknown as Handlers,
      t,
    );
    await expect(wrapped['workItems:types']('c')).rejects.toThrow();
    expect(calls[0][2]).toEqual({
      source: 'ipc',
      channel: 'workItems:types',
      reason: 'Error: bad key',
    });
  });

  it('times every call under its channel', async () => {
    const stats = new PerfStats();
    const wrapped = trackHandlerFailures(
      {
        'repos:add': async () => {
          throw new Error('nope');
        },
        'repos:list': async () => [],
      } as unknown as Handlers,
      NoopTelemetry,
      stats,
    );
    await wrapped['repos:list']();
    await wrapped['repos:list']();
    await expect(wrapped['repos:add']('x')).rejects.toThrow();
    const sent: unknown[][] = [];
    stats.report({ ...NoopTelemetry, metric: (...a) => sent.push(a) });
    expect(
      sent.map((m) => [m[0], m[2], (m[3] as { count: number }).count]),
    ).toEqual([
      ['ipc.ms', { op: 'repos:list', outcome: 'ok' }, 2],
      ['ipc.ms', { op: 'repos:add', outcome: 'failed' }, 1],
    ]);
  });

  it('records the wait from the renderer send to the handler start apart from ipc.ms', async () => {
    const stats = new PerfStats();
    const wrapped = trackHandlerFailures(
      { 'repos:list': async () => [] } as unknown as Handlers,
      NoopTelemetry,
      stats,
    );
    await sentAt(Date.now() - 50, () => wrapped['repos:list']());
    // A future send time (clock step) counts as no wait; a call without one gives no sample.
    await sentAt(Date.now() + 1000, () => wrapped['repos:list']());
    await wrapped['repos:list']();
    const sent: unknown[][] = [];
    stats.report({ ...NoopTelemetry, metric: (...a) => sent.push(a) });
    const queue = sent.find((m) => m[0] === 'ipc.queue.ms');
    expect(queue?.[2]).toEqual({ op: 'repos:list', outcome: 'ok' });
    const q = queue?.[3] as { count: number; min: number; max: number };
    expect(q.count).toBe(2);
    expect(q.min).toBe(0);
    expect(q.max).toBeGreaterThanOrEqual(50);
    expect(q.max).toBeLessThan(1000);
    expect(sent.find((m) => m[0] === 'ipc.ms')?.[3]).toMatchObject({
      count: 3,
    });
  });
});

describe('forwardRendererTelemetry', () => {
  it('forwards valid messages tagged as renderer and ignores malformed ones', () => {
    const { t, calls } = recorder();
    forwardRendererTelemetry(
      { type: 'event', name: 'focus.toggled', props: { on: true } },
      t,
    );
    forwardRendererTelemetry({ type: 'pageView', name: 'settings' }, t);
    forwardRendererTelemetry(
      { type: 'event', name: 'renderer.longTasks', measurements: { count: 2 } },
      t,
    );
    forwardRendererTelemetry(
      { type: 'event', name: 'bad', measurements: { count: 'two' } },
      t,
    );
    forwardRendererTelemetry(
      { type: 'exception', errorType: 'TypeError', message: 'x', stack: 's' },
      t,
    );
    forwardRendererTelemetry({ type: 'event', name: 'has spaces' }, t);
    forwardRendererTelemetry(
      { type: 'event', name: 'ok', props: { a: {} } },
      t,
    );
    forwardRendererTelemetry('junk', t);
    expect(calls).toEqual([
      ['event', 'focus.toggled', { on: true, process: 'renderer' }, undefined],
      ['pageView', 'settings', { process: 'renderer' }],
      ['event', 'renderer.longTasks', { process: 'renderer' }, { count: 2 }],
      [
        'exceptionParts',
        { errorType: 'TypeError', message: 'x', stack: 's' },
        { process: 'renderer' },
      ],
    ]);
  });
});

describe('installId', () => {
  it('creates a random id once and reuses it', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-tel-'));
    const a = await installId(dir);
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(await installId(dir)).toBe(a);
    expect(readFileSync(path.join(dir, 'telemetry-id'), 'utf8')).toBe(a);
  });
});

describe('changedKeys and sensitiveValues', () => {
  it('lists changed keys only', () => {
    expect(changedKeys({ a: 1, b: 2, c: 3 }, { a: 1, b: 5, c: 4 })).toEqual([
      'b',
      'c',
    ]);
  });
  it('collects brain names and paths', () => {
    const v = sensitiveValues({
      repos: [],
      tasks: [],
      connections: [],
      brains: [{ name: 'Acme', path: '/b' }],
    });
    expect(v).toContain('Acme');
    expect(v).toContain('/b');
  });
  it('collects the Confluence site and what a brain follows there', () => {
    const v = sensitiveValues({
      repos: [],
      tasks: [],
      connections: [],
      brains: [
        {
          name: 'A',
          path: '/a',
          confluence: {
            siteUrl: 'https://acme.atlassian.net',
            spaceName: 'Handbook',
            rootTitle: 'Architecture',
          },
        },
      ],
    });
    expect(v).toEqual(['A', '/a', 'acme', 'Handbook', 'Architecture']);
  });
  it('collects the Teams folder a brain is shared in', () => {
    const v = sensitiveValues({
      repos: [],
      tasks: [],
      connections: [],
      brains: [
        { name: 'A', path: '/a', sharing: { folder: { path: '/od/Acme' } } },
        { name: 'B', path: '/b', sharing: {} },
        { name: 'C', path: '/c', sharing: null },
      ],
    });
    expect(v).toContain('/od/Acme');
  });
  it('collects repo, task, work item and connection identifiers', () => {
    const v = sensitiveValues({
      repos: [{ name: 'webshop', path: '/src/webshop' }],
      tasks: [
        {
          name: '',
          branch: 'feature/1-x',
          slug: '1-x',
          worktreePath: '/src/webshop.worktrees/1-x',
          workItem: { title: 'Secret title' },
        },
      ],
      connections: [
        {
          name: 'Acme',
          organizationUrl: 'https://dev.azure.com/acme-org/',
          project: 'Proj',
          user: 'jane@acme.test',
        },
      ],
      username: 'jane',
    });
    expect(v).toEqual(
      expect.arrayContaining([
        'webshop',
        '/src/webshop',
        'feature/1-x',
        'Secret title',
        'acme-org',
        'Proj',
        'jane@acme.test',
        'jane',
      ]),
    );
    expect(v).not.toContain('');
  });
  it("adds a GitHub connection's owner, board title and repository", () => {
    const v = sensitiveValues({
      repos: [],
      tasks: [],
      connections: [
        {
          name: 'Work',
          organizationUrl: 'https://github.com/Acme-Labs',
          project: 'Shown name',
          user: null,
          github: {
            owner: 'acme-labs',
            board: { title: 'Secret Roadmap' },
            repository: 'secret-shop',
          },
        },
      ],
    });
    expect(v).toEqual(
      expect.arrayContaining(['acme-labs', 'Secret Roadmap', 'secret-shop']),
    );
  });
  it("adds the repository of a GitHub task's issue, not an Azure DevOps task's project", () => {
    const task = (
      id: string,
      o: { repoId?: string | null; connectionId?: string | null },
      project: string,
    ) => ({
      name: '',
      branch: `b-${id}`,
      slug: id,
      worktreePath: `/w/${id}`,
      workItem: { title: `T ${id}`, project },
      ...o,
    });
    const v = sensitiveValues({
      repos: [{ id: 'r1', name: 'web', path: '/src/web', connectionId: 'g1' }],
      tasks: [
        task('a', { repoId: 'r1', connectionId: null }, 'not-added-repo'),
        task('b', { repoId: null, connectionId: 'g1' }, 'other-repo'),
        task('c', { repoId: null, connectionId: 'c1' }, 'Ado Project'),
      ],
      connections: [
        {
          id: 'g1',
          name: 'W',
          organizationUrl: 'https://github.com/acme',
          project: 'Board',
          user: null,
          provider: 'github',
        },
        {
          id: 'c1',
          name: 'A',
          organizationUrl: 'https://dev.azure.com/o',
          project: 'P',
          user: null,
          provider: 'azure-devops',
        },
      ],
    });
    expect(v).toEqual(expect.arrayContaining(['not-added-repo', 'other-repo']));
    expect(v).not.toContain('Ado Project');
  });

  it('adds the project and repo of stored pull requests and extra values', () => {
    const v = sensitiveValues({
      repos: [],
      tasks: [
        {
          name: '',
          branch: 'b',
          slug: 's',
          worktreePath: '/w',
          workItem: null,
          pullRequest: { project: 'Other Project', repo: 'azure-repo' },
        },
      ],
      connections: [],
      extra: ['ssh-project', 'ssh-repo'],
    });
    expect(v).toEqual(
      expect.arrayContaining([
        'Other Project',
        'azure-repo',
        'ssh-project',
        'ssh-repo',
      ]),
    );
  });
});

describe('telemetryOptedOut', () => {
  it('honours both opt-out variables', () => {
    expect(telemetryOptedOut({ SHELLIE_TELEMETRY: '0' })).toBe(true);
    expect(telemetryOptedOut({ MIAC_TELEMETRY: '0' })).toBe(true);
    expect(telemetryOptedOut({})).toBe(false);
  });
});
