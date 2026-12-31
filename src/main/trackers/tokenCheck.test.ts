import { describe, expect, it } from 'vitest';
import { fakeGithub } from '../test-helpers/fakeGithub';
import { checkToken } from './tokenCheck';

type Answer = { status?: number; body?: unknown } | 'down';

/** An Azure DevOps that answers by a part of the path; everything else reads. */
function ado(answers: Record<string, Answer> = {}) {
  const calls: string[] = [];
  const all: [string, Answer][] = [
    ...Object.entries(answers),
    [
      'connectionData',
      {
        body: {
          authenticatedUser: {
            providerDisplayName: 'Anna',
            properties: { Account: { $value: 'anna@contoso.com' } },
          },
        },
      },
    ],
    ['/_apis/projects', { body: { value: [{ id: 'p1', name: 'Webshop' }] } }],
    ['wiql', { body: { workItems: [] } }],
    ['/git/repositories', { body: { value: [] } }],
    ['/wiki/wikis', { body: { value: [] } }],
  ];
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    const hit = all.find(([part]) => url.includes(part))?.[1];
    if (!hit || hit === 'down') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(hit.body ?? {}), {
      status: hit.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const check = (pat = 'abc123', project?: string) =>
    checkToken(
      {
        host: 'azure-devops',
        organizationUrl: 'https://dev.azure.com/contoso',
        pat,
        project,
      },
      fetchImpl,
    );
  return { calls, check };
}
const states = (r: { lines: { permission: string; state: string }[] }) =>
  Object.fromEntries(r.lines.map((l) => [l.permission, l.state]));

describe('checking an Azure DevOps token', () => {
  it('reads each permission and says that writing is not checked', async () => {
    const r = await ado().check();
    expect(r).toEqual({
      user: 'Anna',
      ok: true,
      problem: null,
      lines: [
        {
          permission: 'Work Items',
          state: 'read-only-checked',
          say: 'can read; writing is not checked',
        },
        {
          permission: 'Code',
          state: 'read-only-checked',
          say: 'can read; writing is not checked',
        },
        { permission: 'Project and Team', state: 'ok', say: '' },
        { permission: 'Wiki', state: 'ok', say: '' },
      ],
    });
  });

  it('names a missing permission and what to do', async () => {
    const r = await ado({ '/_apis/projects': { status: 403 } }).check(
      'abc123',
      'Webshop',
    );
    expect(r.ok).toBe(false);
    expect(r.lines[2]).toEqual({
      permission: 'Project and Team',
      state: 'missing',
      say: 'Read is missing. Edit the token, tick it, save, then Check again.',
    });
    expect(states(r)['Work Items']).toBe('read-only-checked');
  });

  it('asks Read & write of the ones Shellie writes to', async () => {
    const r = await ado({ wiql: { status: 401 } }).check();
    expect(r.lines[0].say).toBe(
      'Read & write is missing. Edit the token, tick it, save, then Check again.',
    );
    expect(r.ok).toBe(false);
  });

  it('is fine without the wiki', async () => {
    const r = await ado({ '/wiki/wikis': { status: 403 } }).check();
    expect(states(r).Wiki).toBe('missing');
    expect(r.ok).toBe(true);
  });

  it('never calls a permission missing when it could not be read', async () => {
    const r = await ado({ '/git/repositories': 'down' }).check();
    expect(states(r).Code).toBe('unknown');
    const noProject = await ado({ '/_apis/projects': { status: 403 } }).check();
    expect(states(noProject)).toEqual({
      'Work Items': 'unknown',
      Code: 'unknown',
      'Project and Team': 'missing',
      Wiki: 'unknown',
    });
  });

  it('says why a token is not accepted', async () => {
    const r = await ado({ connectionData: { status: 401 } }).check();
    expect(r).toEqual({
      user: null,
      ok: false,
      lines: [],
      problem:
        'Azure DevOps does not accept this token. It may have expired or belong to another organization. An expired token cannot be renewed: make a new one.',
    });
    const down = await ado({ connectionData: 'down' }).check();
    expect(down.ok).toBe(false);
    expect(down.problem).toContain('Could not reach');
  });

  it.each([
    'https://dev.azure.com/contoso/_usersSettings/tokens',
    'my shellie token',
    'anna@contoso.com',
    '  ',
  ])('refuses "%s" without sending it', async (pat) => {
    const t = ado();
    const r = await t.check(pat);
    expect(r.ok).toBe(false);
    expect(r.problem).toMatch(/token/);
    expect(t.calls).toEqual([]);
  });
});

describe('checking a GitHub token', () => {
  const github = (scopes: string | null, sso = false) => {
    const gh = fakeGithub({
      'GET /user': { body: { login: 'anna-x' } },
      'GET /orgs/acme/repos?per_page=1': sso
        ? {
            status: 403,
            headers: {
              'x-github-sso':
                'required; url=https://github.com/orgs/acme/sso?a=1',
            },
          }
        : { body: [] },
      'GET /orgs/anna-x/repos?per_page=1': { status: 404, body: {} },
    });
    gh.token.scopes = scopes;
    return gh;
  };

  it('compares the scopes and names what is missing', async () => {
    const r = await checkToken(
      { host: 'github', pat: 'ghp_x', owner: 'anna-x' },
      github('repo, admin:org').fetch,
    );
    expect(r.user).toBe('anna-x');
    expect(states(r)).toEqual({
      repo: 'ok',
      project: 'missing',
      'read:org': 'ok',
      workflow: 'missing',
    });
    expect(r.lines[1].say).toBe(
      'Missing. Edit the token, tick it, save, then Check again.',
    );
    expect(r.ok).toBe(false);
  });

  it('is fine without workflow', async () => {
    const r = await checkToken(
      { host: 'github', pat: 'ghp_x' },
      github('repo, project, read:org').fetch,
    );
    expect(r.ok).toBe(true);
  });

  it('asks for a classic token', async () => {
    const gh = github('repo');
    const r = await checkToken(
      { host: 'github', pat: 'github_pat_x' },
      gh.fetch,
    );
    expect(r.problem).toContain('classic token');
    expect(gh.calls).toEqual([]);
  });

  it('says when single sign-on still has to be authorised', async () => {
    const r = await checkToken(
      { host: 'github', pat: 'ghp_x', owner: 'acme' },
      github('repo, project, read:org, workflow', true).fetch,
    );
    expect(r.ok).toBe(false);
    expect(r.problem).toBe(
      'Authorise this token for acme: https://github.com/orgs/acme/sso?a=1',
    );
  });
});
