import { describe, expect, it } from 'vitest';
import {
  checkAddress,
  cleanAddress,
  looksLikeToken,
  remoteIdentity,
  unusualPort,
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
      ['me:hunter2@github.com:acme/api.git', 'me@github.com:acme/api.git'],
      ['git@github.com:acme/api.git', 'git@github.com:acme/api.git'],
      [
        'ssh://git@example.com:2222/a/b.git',
        'ssh://git@example.com:2222/a/b.git',
      ],
      ['ssh://deploy@example.com/a/b.git', 'ssh://deploy@example.com/a/b.git'],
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

describe('cleanAddress, more forms', () => {
  it('keeps IPv6 hosts in brackets and refuses look-alike @ and control characters', () => {
    expect(cleanAddress('ssh://git@[2001:db8::1]:2222/a/b.git')).toBe(
      'ssh://git@[2001:db8::1]:2222/a/b.git',
    );
    expect(cleanAddress('git@[::1]:a/b.git')).toBe('git@[::1]:a/b.git');
    expect(cleanAddress('https://me:pw@[::1]:8443/a/b.git')).toBe(
      'https://[::1]:8443/a/b.git',
    );
    for (const url of [
      'https://me＠github.com/a/b.git',
      'git﹫github.com:a/b.git',
      'https://github.com/a/b.git\u0007',
      'https://github.com/a\u007f/b.git',
    ])
      expect(cleanAddress(url), url).toBeNull();
  });
});

describe('checkAddress', () => {
  it('gives the clean form of an address with nothing to drop', () => {
    for (const [raw, clean] of [
      ['git@github.com:acme/api.git', 'git@github.com:acme/api.git'],
      [
        'ssh://jane@gerrit.example.com:29418/acme/api',
        'ssh://jane@gerrit.example.com:29418/acme/api',
      ],
      ['HTTPS://GitHub.com/acme/api.git', 'https://github.com/acme/api.git'],
      [
        '  https://dev.azure.com/c/p/_git/r  ',
        'https://dev.azure.com/c/p/_git/r',
      ],
      [
        'https://dev.azure.com/c/p/_git/3f2a9c1e-7b4d-4e8a-9f61-2c5d8e7a0b14',
        'https://dev.azure.com/c/p/_git/3f2a9c1e-7b4d-4e8a-9f61-2c5d8e7a0b14',
      ],
    ])
      expect(checkAddress(raw), raw).toEqual({
        ok: true,
        clean,
        identity: remoteIdentity(clean),
      });
  });

  it('refuses what a page never keeps, naming the clean form and not the secret', () => {
    for (const [raw, clean] of [
      [
        'https://me:hunter2@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
      [
        'https://contoso@dev.azure.com/c/p/_git/r',
        'https://dev.azure.com/c/p/_git/r',
      ],
      ['me:hunter2@github.com:acme/api.git', 'me@github.com:acme/api.git'],
      [
        'ssh://me%3Ahunter2@example.com/a/b.git',
        'ssh://me@example.com/a/b.git',
      ],
      [
        'https://example.com/a/b.git?token=hunter2',
        'https://example.com/a/b.git',
      ],
      ['https://example.com/a/b.git#hunter2', 'https://example.com/a/b.git'],
    ]) {
      const r = checkAddress(raw);
      expect(r.ok, raw).toBe(false);
      if (r.ok) continue;
      expect(r.problem).toContain(`must be written as ${clean};`);
      expect(r.problem).not.toContain('hunter2');
    }
  });

  it('refuses tokens by prefix, odd characters and what is not a remote', () => {
    expect(checkAddress('https://example.com/ghp_x/api.git')).toEqual({
      ok: false,
      problem:
        'has a part that looks like a token; write the address without it',
    });
    expect(checkAddress('https://me＠github.com/a/b.git')).toEqual({
      ok: false,
      problem: 'has a character that does not belong in an address',
    });
    expect(checkAddress('/Users/me/api.git')).toEqual({
      ok: false,
      problem: 'is not a git remote address',
    });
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
      'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
    ])
      expect(looksLikeToken(t), t).toBe(true);
    for (const n of [
      'npm-feed-contoso-internal-packages-and-more',
      'Azure DevOps contoso',
      'api',
    ])
      expect(looksLikeToken(n), n).toBe(false);
  });

  it('finds a token inside a name: each part split on spaces and :=,;"\'() is tested', () => {
    const pat = `${'a1B2'.repeat(19)}AZDOx9Y8`;
    for (const t of [
      'npm ghp_abc123',
      'token: ghp_abc123',
      'token:ghp_abc123',
      'feed=glpat-xyz',
      'npm, github_pat_11AAA',
      '"ghp_abc"',
      "'ghp_abc'",
      '(ghp_abc)',
      'a;ghp_abc',
      `Azure DevOps ${pat}`,
      'npm a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
      'gho_abc',
      'AWS AKIAIOSFODNN7EXAMPLE',
      'key -----BEGIN',
      // An Azure DevOps token has no prefix: its shape is the only guard, whatever stands around it.
      `npm ${pat}.`,
      `https://me:${pat}@dev.azure.com/acme`,
      `npm [${pat}]`,
      `npm <${pat}>`,
      `npm {${pat}}`,
      `npm ${pat}!`,
    ])
      expect(looksLikeToken(t), t).toBe(true);
    for (const n of [
      'Is this the feed? Yes!',
      'npm [contoso feed] <internal>',
      'me@contoso.com',
      'Azure DevOps contoso',
      'npm: contoso-feed',
      'GitHub acme (board 3)',
      'Azure DevOps contoso, NuGet feed',
      // A GUID, an address with digits, a version, a host name, an ordinary word.
      'NuGet 3f2504e0-4f89-11d3-9a0c-0305e82c3301',
      'npm https://pkgs.dev.azure.com/contoso/_packaging/feed1/npm/registry/',
      'Node 22.11.0',
      'registry.npmjs.org',
      'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8',
    ])
      expect(looksLikeToken(n), n).toBe(false);
  });
});

describe('unusualPort', () => {
  it('names a port only when it is not the scheme’s own', () => {
    expect(unusualPort('https://git.example.com:8443/a/b')).toBe('8443');
    expect(unusualPort('ssh://git@git.example.com:2222/a/b')).toBe('2222');
    for (const url of [
      'https://git.example.com/a/b',
      'https://git.example.com:443/a/b',
      'ssh://git@git.example.com:22/a/b',
      'git@git.example.com:a/b',
      'C:\\a\\b',
    ])
      expect(unusualPort(url), url).toBeNull();
  });
});
