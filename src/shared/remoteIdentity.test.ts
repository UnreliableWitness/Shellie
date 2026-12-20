import { describe, expect, it } from 'vitest';
import {
  cleanAddress,
  looksLikeToken,
  remoteIdentity,
  repositoryPageName,
} from './remoteIdentity';

describe('remoteIdentity', () => {
  it('is one identity for every Azure DevOps form of a repository', () => {
    const forms = [
      'https://dev.azure.com/contoso/Web%20Shop/_git/DXP',
      'https://contoso@dev.azure.com/contoso/Web%20Shop/_git/DXP',
      'https://dev.azure.com/contoso/Web%20Shop/_git/DXP.git',
      'https://dev.azure.com/contoso/Web%20Shop/_git/DXP/',
      'https://contoso.visualstudio.com/Web%20Shop/_git/DXP',
      'https://contoso.visualstudio.com/DefaultCollection/Web%20Shop/_git/DXP',
      'git@ssh.dev.azure.com:v3/contoso/Web%20Shop/DXP',
      'ssh://git@ssh.dev.azure.com/v3/contoso/Web%20Shop/DXP',
      'contoso@vs-ssh.visualstudio.com:v3/contoso/Web%20Shop/DXP',
      'https://dev.azure.com/Contoso/web%20shop/_git/dxp',
      'https://dev.azure.com/contoso/Web%20Shop/_git/DXP?path=/src&version=GBmain',
      'https://dev.azure.com/contoso/Web%20Shop/_git/DXP#readme',
      'http://dev.azure.com/contoso/Web%20Shop/_git/DXP',
      'ssh://ssh.dev.azure.com/v3/contoso/Web%20Shop/DXP',
      'ssh.dev.azure.com:v3/contoso/Web%20Shop/DXP',
      'https://me:pass@dev.azure.com/contoso/Web%20Shop/_git/DXP',
    ];
    const ids = new Set(forms.map(remoteIdentity));
    expect([...ids]).toEqual(['dev.azure.com/contoso/web shop/dxp']);
  });

  it('folds the short Azure DevOps form, where the project shares the repository name', () => {
    const ids = new Set(
      [
        'https://dev.azure.com/org/_git/repo',
        'https://dev.azure.com/org/repo/_git/repo',
        'https://org.visualstudio.com/_git/repo',
        'https://org.visualstudio.com/DefaultCollection/_git/repo',
        'git@ssh.dev.azure.com:v3/org/repo/repo',
      ].map(remoteIdentity),
    );
    expect([...ids]).toEqual(['dev.azure.com/org/repo/repo']);
  });

  it('never gives an identity with _git in it', () => {
    for (const url of [
      'https://dev.azure.com/org/a/b/_git/repo',
      'https://dev.azure.com/org/_git',
      'https://example.com/org/_git/repo',
      'ssh://ssh.dev.azure.com/v2/org/p/r',
    ])
      expect(remoteIdentity(url), url).toBeNull();
  });

  it('is one identity for every GitHub form of a repository', () => {
    const forms = [
      'https://github.com/Acme/web.git',
      'https://github.com/Acme/web',
      'https://me@github.com/Acme/web/',
      'ssh://git@github.com/Acme/web.git',
      'git@github.com:Acme/web.git',
      'git@github.com:acme/WEB',
      'https://www.github.com/acme/web',
      'ssh://git@ssh.github.com:443/acme/web.git',
      'https://github.com/acme/web.git?tab=readme',
    ];
    expect([...new Set(forms.map(remoteIdentity))]).toEqual([
      'github.com/acme/web',
    ]);
  });

  it('folds other hosts by host and path', () => {
    const forms = [
      'https://gitlab.com/Group/Sub/Tool.git',
      'https://GitLab.com/group/sub/tool/',
      'ssh://git@gitlab.com:2222/group/sub/tool.git',
      'git@gitlab.com:group/sub/tool.git',
    ];
    expect([...new Set(forms.map(remoteIdentity))]).toEqual([
      'gitlab.com/group/sub/tool',
    ]);
  });

  it('differs across organizations and owners', () => {
    expect(
      remoteIdentity('https://dev.azure.com/contoso/Web/_git/api'),
    ).not.toBe(remoteIdentity('https://dev.azure.com/fabrikam/Web/_git/api'));
    expect(remoteIdentity('git@github.com:acme/api.git')).not.toBe(
      remoteIdentity('git@github.com:other/api.git'),
    );
    // The same owner and name on two hosts are two repositories.
    expect(remoteIdentity('https://github.com/acme/api')).not.toBe(
      remoteIdentity('https://gitlab.com/acme/api'),
    );
  });

  it('is null for a local path or an unreadable URL', () => {
    for (const url of [
      '',
      '   ',
      '/Users/me/origin.git',
      './origin',
      '../origin.git',
      '~/code/origin',
      'file:///Users/me/origin.git',
      'C:\\code\\origin.git',
      'C:/code/origin.git',
      '\\\\server\\share\\origin.git',
      'not a url',
      'https://',
      'https://example.com',
      'https://example.com/',
      'ftp://example.com/a/b.git',
    ])
      expect(remoteIdentity(url), url).toBeNull();
  });
});

describe('cleanAddress', () => {
  it('keeps scheme, host, port and path, and git@ on ssh forms only', () => {
    const cases: [string, string | null][] = [
      [
        'https://me:hunter2@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
      [
        'https://user%3Apass@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
      [
        'https://a@b:c@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
      ['HTTPS://GitHub.com/Acme/api.git', 'https://github.com/Acme/api.git'],
      [
        'https://example.com:8443/a/b.git?x=1#y',
        'https://example.com:8443/a/b.git',
      ],
      ['me:hunter2@github.com:acme/api.git', 'github.com:acme/api.git'],
      ['git@github.com:acme/api.git', 'git@github.com:acme/api.git'],
      [
        'ssh://git@example.com:2222/a/b.git',
        'ssh://git@example.com:2222/a/b.git',
      ],
      ['ssh://deploy@example.com/a/b.git', 'ssh://example.com/a/b.git'],
      ['https://git@github.com/a/b.git', 'https://github.com/a/b.git'],
      ['/Users/me/api.git', null],
      ['https://example.com', null],
      ['https://u:p/ss@host.com/a', null],
      ['not a url', null],
    ];
    for (const [url, clean] of cases)
      expect(cleanAddress(url), url).toBe(clean);
  });
});

describe('looksLikeToken', () => {
  it('knows token prefixes and long mixed runs, not long names', () => {
    for (const t of [
      'ghp_x',
      'github_pat_x',
      'glpat-x',
      'gldt-x',
      'glcbt-x',
      'glrt-x',
      'ATBBx',
      'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8',
    ])
      expect(looksLikeToken(t), t).toBe(true);
    for (const n of [
      'npm-feed-contoso-internal-packages-and-more',
      'Azure DevOps contoso',
      'api',
    ])
      expect(looksLikeToken(n), n).toBe(false);
  });
});

describe('repositoryPageName', () => {
  it('is repo- and the last path part, lower-cased and slugged', () => {
    expect(
      repositoryPageName('dev.azure.com/contoso/web shop/dxp', new Set()),
    ).toBe('repo-dxp');
    expect(repositoryPageName('github.com/acme/web.site', new Set())).toBe(
      'repo-web-site',
    );
    expect(repositoryPageName('github.com/acme/Été_Tool', new Set())).toBe(
      'repo-ete-tool',
    );
  });

  it('adds the owner on a clash', () => {
    expect(
      repositoryPageName(
        'dev.azure.com/fabrikam/web/api',
        new Set(['repo-api']),
      ),
    ).toBe('repo-fabrikam-api');
    expect(
      repositoryPageName('github.com/other/api', new Set(['repo-api'])),
    ).toBe('repo-other-api');
  });

  it('adds a short stable hash when the owner name is taken too', () => {
    const taken = new Set(['repo-api', 'repo-contoso-api']);
    const a = repositoryPageName('dev.azure.com/contoso/two/api', taken);
    expect(a).toMatch(/^repo-contoso-api-[a-z0-9]{1,8}$/);
    expect(repositoryPageName('dev.azure.com/contoso/two/api', taken)).toBe(a);
    const b = repositoryPageName('dev.azure.com/contoso/three/api', taken);
    expect(b).not.toBe(a);
    // Even that taken: still a free name.
    const c = repositoryPageName(
      'dev.azure.com/contoso/two/api',
      new Set([...taken, a]),
    );
    expect(c).not.toBe(a);
    expect(c).toMatch(/^repo-contoso-api-[a-z0-9]+$/);
  });

  it('has a name for a part that slugs to nothing', () => {
    expect(repositoryPageName('example.com/acme/___', new Set())).toBe(
      'repo-repository',
    );
  });
});
