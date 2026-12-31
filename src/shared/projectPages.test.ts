import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  FIELD_WORDS,
  isShelliePagePath,
  PageNotWritten,
  PROJECT_PAGE,
  REPOSITORY_PAGE_PREFIX,
  repositoryDisplayName,
  repositoryPageName,
  type PageRead,
  type ProjectFacts,
  type RepositoryFacts,
  readProjectPage,
  readRepositoryPage,
  writeProjectPage,
  writeRepositoryPage,
} from './projectPages';

const TODAY = '2026-12-20';

const project: ProjectFacts = {
  name: 'Web Shop',
  tracker: {
    kind: 'azure-devops',
    organization: 'contoso',
    project: 'Web Shop',
  },
  signIns: ['Azure DevOps contoso', 'npm feed contoso'],
  bots: ['triage', 'scope-guard'],
};

const repo: RepositoryFacts = {
  address: 'https://dev.azure.com/contoso/Web%20Shop/_git/api',
  role: 'work',
  defaultBranch: 'main',
  needs: [
    { tool: 'node', range: '>=22' },
    { tool: 'dotnet', range: '9' },
  ],
  callsRepository: ['wiki/shellie-repo-payments.md'],
  dependsOnRepository: [],
  usesRepositoryAsReference: ['wiki/shellie-repo-design-system.md'],
  showsHowToUseRepository: [],
  settings: null,
};

const frontOf = (text: string) =>
  parse(/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)![1]) as Record<
    string,
    unknown
  >;

const problemsOf = (r: PageRead<unknown>) => (r.ok ? [] : r.problems);

describe('the project page', () => {
  it('round trips, with the usual front matter for the generic checks', () => {
    const text = writeProjectPage(project, {
      summary: 'What the Web Shop project is.',
      body: '# Web Shop\n\nThe shop.\n',
      today: TODAY,
    });
    const front = frontOf(text);
    expect(front).toMatchObject({
      title: 'Web Shop',
      summary: 'What the Web Shop project is.',
      type: 'shellieProject',
      sources: [],
      last_updated: TODAY,
    });
    const read = readProjectPage(text);
    expect(read).toEqual({
      ok: true,
      facts: project,
      body: '# Web Shop\n\nThe shop.\n',
    });
  });

  it('round trips a GitHub tracker with and without a board', () => {
    for (const board of [3, null]) {
      const facts: ProjectFacts = {
        ...project,
        tracker: { kind: 'github', owner: 'Acme', board },
      };
      const text = writeProjectPage(facts, {
        summary: 's',
        body: 'b\n',
        today: TODAY,
      });
      expect(readProjectPage(text)).toMatchObject({ ok: true, facts });
    }
  });

  it('round trips the repository a GitHub project was made from', () => {
    const facts: ProjectFacts = {
      ...project,
      tracker: {
        kind: 'github',
        owner: 'Acme',
        board: null,
        repository: 'kwito',
      },
    };
    const o = { summary: 's', body: 'b\n', today: TODAY };
    const text = writeProjectPage(facts, o);
    expect(readProjectPage(text)).toMatchObject({ ok: true, facts });
    // Taken out again, its key goes too.
    const without: ProjectFacts = {
      ...project,
      tracker: { kind: 'github', owner: 'Acme', board: null },
    };
    const next = writeProjectPage(without, { ...o, existing: text });
    expect(next).not.toContain('repository');
    expect(readProjectPage(next)).toEqual(
      expect.objectContaining({ ok: true, facts: without }),
    );
  });

  it('writes its keys in a fixed order', () => {
    const text = writeProjectPage(project, {
      summary: 's',
      body: 'b\n',
      today: TODAY,
    });
    expect(Object.keys(frontOf(text))).toEqual([
      'title',
      'summary',
      'type',
      'name',
      'tracker',
      'signIns',
      'bots',
      'sources',
      'last_updated',
    ]);
  });

  it('names each broken field', () => {
    const page = (front: string) =>
      `---\ntitle: P\nsummary: s\nsources: []\nlast_updated: ${TODAY}\n${front}\n---\n\nBody\n`;
    const cases: [string, string][] = [
      ['type: component\nname: P\ntracker: {kind: github, owner: a}', 'type'],
      ['type: shellieProject\ntracker: {kind: github, owner: a}', 'name'],
      ['type: shellieProject\nname: P', 'tracker'],
      [
        'type: shellieProject\nname: P\ntracker: {kind: gitlab}',
        'tracker.kind',
      ],
      [
        'type: shellieProject\nname: P\ntracker: {kind: azure-devops, project: x}',
        'tracker.organization',
      ],
      [
        'type: shellieProject\nname: P\ntracker: {kind: azure-devops, organization: x}',
        'tracker.project',
      ],
      [
        'type: shellieProject\nname: P\ntracker: {kind: github}',
        'tracker.owner',
      ],
      [
        'type: shellieProject\nname: P\ntracker: {kind: github, owner: a, board: two}',
        'tracker.board',
      ],
      [
        'type: shellieProject\nname: P\ntracker: {kind: github, owner: a, board: -1}',
        'tracker.board',
      ],
      [
        'type: shellieProject\nname: P\ntracker: {kind: github, owner: a}\nsignIns: npm',
        'signIns',
      ],
      [
        'type: shellieProject\nname: P\ntracker: {kind: github, owner: a}\nsignIns: [3]',
        'signIns.1',
      ],
      [
        'type: shellieProject\nname: P\ntracker: {kind: github, owner: a}\nbots: [Not A Bot]',
        'bots.1',
      ],
    ];
    for (const [front, field] of cases) {
      const problems = problemsOf(readProjectPage(page(front)));
      expect(
        problems.map((p) => p.field),
        front,
      ).toContain(field);
      for (const p of problems) {
        expect(p.message).toMatch(/\.$/);
        // A wrong type has its own sentence: the page does not say what it is.
        if (p.field === 'type')
          expect(p.message).toBe(
            'This page does not say it is a project page.',
          );
        else
          expect(p.message.toLowerCase()).toContain(
            FIELD_WORDS[p.field.split('.')[0]].toLowerCase(),
          );
      }
    }
  });

  it('is only a project page when its front matter says so', () => {
    const page = (type: string) =>
      `---\ntitle: P\nsummary: s\n${type}name: P\ntracker: {kind: github, owner: a}\nsources: []\n---\n\nBody\n`;
    for (const type of [
      '',
      'type: component\n',
      'type: Project\n',
      'type: project\n',
      'type: shellieRepository\n',
    ])
      expect(readProjectPage(page(type)), type).toEqual({
        ok: false,
        problems: [
          {
            field: 'type',
            message: 'This page does not say it is a project page.',
          },
        ],
      });
    expect(readProjectPage(page('type: shellieProject\n'))).toMatchObject({
      ok: true,
    });
  });

  it('says a page without front matter has none', () => {
    expect(problemsOf(readProjectPage('# Just text\n'))).toEqual([
      {
        field: 'front matter',
        message: expect.stringMatching(/no front matter/),
      },
    ]);
    expect(problemsOf(readProjectPage('---\n: : [\n---\n'))).toHaveLength(1);
  });

  it('names the key and the line of front matter broken by hand', () => {
    const page = (front: string) => `---\n${front}\n---\n\nBody\n`;
    expect(
      problemsOf(
        readProjectPage(
          page('title: P\nname: P\nname: Q\ntype: shellieProject'),
        ),
      ),
    ).toEqual([
      {
        field: 'name',
        message:
          'The top of the page is broken at line 4: name is written twice; keep one.',
      },
    ]);
    expect(
      problemsOf(
        readProjectPage(
          page('title: P\nsignIns:\n\t- npm\ntype: shellieProject'),
        ),
      ),
    ).toEqual([
      {
        field: 'signIns',
        message:
          'The top of the page is broken at line 4: it is indented with a tab near sign-ins; use spaces.',
      },
    ]);
    expect(problemsOf(readProjectPage(page('- title\n- name')))).toEqual([
      {
        field: 'front matter',
        message:
          'The front matter is a list or a single value, not fields with names.',
      },
    ]);
    const other = problemsOf(
      readProjectPage(page('title: P\nsummary: [open\ntype: shellieProject')),
    );
    expect(other).toHaveLength(1);
    expect(['summary', 'type']).toContain(other[0].field);
    expect(other[0].message).toMatch(
      /^The top of the page is broken at line \d, near (summary|type): .+\.$/,
    );
  });

  it('reads a page that starts with a byte-order mark', () => {
    const text = writeProjectPage(project, {
      summary: 's',
      body: 'b\n',
      today: TODAY,
    });
    expect(readProjectPage(`\uFEFF${text}`)).toMatchObject({
      ok: true,
      facts: project,
    });
  });

  it('reads a page whose sign-in looks like a token, but never writes one', () => {
    const page = writeProjectPage(project, {
      summary: 's',
      body: 'b\n',
      today: TODAY,
    }).replace('npm feed contoso', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    // The page still loads: its card can remove the name, and Health flags it.
    expect(readProjectPage(page)).toMatchObject({
      ok: true,
      facts: {
        signIns: [
          'Azure DevOps contoso',
          'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
        ],
      },
    });
    let refusal: unknown = null;
    try {
      writeProjectPage(
        {
          ...project,
          signIns: ['npm ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
        },
        { summary: 's', body: 'b', today: TODAY },
      );
    } catch (e) {
      refusal = e;
    }
    expect(refusal).toBeInstanceOf(PageNotWritten);
    expect(String((refusal as Error).message)).toMatch(/looks like a token/);
    expect(String((refusal as Error).message)).not.toMatch(/ghp_|abcdef/);
    expect(() =>
      writeProjectPage(
        { ...project, signIns: ['ghp_abcdefghijklmnopqrstuvwxyz0123456789'] },
        { summary: 's', body: 'b', today: TODAY },
      ),
    ).toThrow(/looks like a token/);
  });
});

describe('a repository page', () => {
  const write = (facts: RepositoryFacts = repo) =>
    writeRepositoryPage('api', facts, {
      summary: 'The api.',
      body: '# api\n\nServes the shop.\n',
      today: TODAY,
    });

  it('round trips', () => {
    const text = write();
    expect(frontOf(text)).toMatchObject({
      title: 'api',
      summary: 'The api.',
      type: 'shellieRepository',
      sources: [],
      last_updated: TODAY,
    });
    expect(readRepositoryPage(text)).toEqual({
      ok: true,
      facts: repo,
      body: '# api\n\nServes the shop.\n',
    });
  });

  it('writes its keys in a fixed order', () => {
    expect(Object.keys(frontOf(write()))).toEqual([
      'title',
      'summary',
      'type',
      'address',
      'role',
      'defaultBranch',
      'needs',
      'callsRepository',
      'dependsOnRepository',
      'usesRepositoryAsReference',
      'showsHowToUseRepository',
      'sources',
      'last_updated',
    ]);
  });

  it('reads absent relations and needs as empty, and a bare version as text', () => {
    const text = `---\ntitle: api\nsummary: s\ntype: shellieRepository\naddress: git@github.com:acme/api.git\nrole: sample\ndefaultBranch: main\nneeds:\n  - tool: dotnet\n    range: 9\nsources: []\nlast_updated: ${TODAY}\n---\n\nBody\n`;
    expect(readRepositoryPage(text)).toEqual({
      ok: true,
      facts: {
        address: 'git@github.com:acme/api.git',
        role: 'sample',
        defaultBranch: 'main',
        needs: [{ tool: 'dotnet', range: '9' }],
        callsRepository: [],
        dependsOnRepository: [],
        usesRepositoryAsReference: [],
        showsHowToUseRepository: [],
        settings: null,
      },
      body: 'Body\n',
    });
  });

  it('names each broken field', () => {
    const base = {
      address: 'git@github.com:acme/api.git',
      role: 'work',
      defaultBranch: 'main',
    };
    const page = (extra: Record<string, string | undefined>) => {
      const fields = { ...base, ...extra };
      const lines = Object.entries(fields)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}: ${v}`);
      return `---\ntitle: api\nsummary: s\ntype: shellieRepository\nsources: []\nlast_updated: ${TODAY}\n${lines.join('\n')}\n---\n\nBody\n`;
    };
    const cases: [Record<string, string | undefined>, string][] = [
      [{ type: 'project' }, 'type'],
      [{ address: undefined }, 'address'],
      [{ address: '/Users/me/api.git' }, 'address'],
      [{ role: undefined }, 'role'],
      [{ role: 'library' }, 'role'],
      [{ defaultBranch: undefined }, 'defaultBranch'],
      [{ defaultBranch: '"has space"' }, 'defaultBranch'],
      [{ needs: '[{tool: node}]' }, 'needs.1.range'],
      [{ needs: '[{range: ">=22"}]' }, 'needs.1.tool'],
      [{ needs: '[{tool: node, range: "22; rm -rf /"}]' }, 'needs.1.range'],
      [{ needs: '[{tool: "node && curl x", range: "22"}]' }, 'needs.1.tool'],
      [{ needs: 'node' }, 'needs'],
      [
        { callsRepository: '[wiki/shellie-repo-a.md, repo-b]' },
        'callsRepository.2',
      ],
      [{ dependsOnRepository: '[../repo-a.md]' }, 'dependsOnRepository.1'],
      [
        { usesRepositoryAsReference: 'wiki/shellie-repo-a.md' },
        'usesRepositoryAsReference',
      ],
      [
        { showsHowToUseRepository: '[wiki/other.md]' },
        'showsHowToUseRepository.1',
      ],
    ];
    for (const [extra, field] of cases) {
      const text = page(extra).replace(
        /^type: shellieRepository\n(?=[\s\S]*^type:)/m,
        '',
      );
      const problems = problemsOf(readRepositoryPage(text));
      expect(
        problems.map((p) => p.field),
        JSON.stringify(extra),
      ).toContain(field);
      for (const p of problems) {
        expect(p.message).toMatch(/\.$/);
        expect(p.message).not.toMatch(/—/);
      }
    }
  });

  it('refuses credentials in the address on read and on write, and never repeats them', () => {
    const forms: [string, string][] = [
      [
        'https://me:hunter2@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
      [
        'https://x-access-token:abc@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
      [
        'https://contoso:abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnop@dev.azure.com/contoso/Web/_git/api',
        'https://dev.azure.com/contoso/Web/_git/api',
      ],
      [
        'https://oauth2:glpat-abcdefghijklmnopqrst@gitlab.com/acme/api.git',
        'https://gitlab.com/acme/api.git',
      ],
      [
        'https://user%3Apass@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
      [
        'https://short@gitlab.example.com/acme/api.git',
        'https://gitlab.example.com/acme/api.git',
      ],
      [
        'https://contoso@dev.azure.com/contoso/Web/_git/api',
        'https://dev.azure.com/contoso/Web/_git/api',
      ],
      [
        'https://example.com/acme/api.git?access_token=abc',
        'https://example.com/acme/api.git',
      ],
      [
        'https://example.com/acme/api.git?api_key=abc',
        'https://example.com/acme/api.git',
      ],
      [
        'https://example.com/acme/api.git#secret',
        'https://example.com/acme/api.git',
      ],
      [
        'me:hunter2@gitlab.example.com:acme/api.git',
        'me@gitlab.example.com:acme/api.git',
      ],
      ['me:hunter2@github.com:acme/api.git', 'me@github.com:acme/api.git'],
      [
        'ssh://me:hunter2@example.com:2222/acme/api.git',
        'ssh://me@example.com:2222/acme/api.git',
      ],
      [
        'ssh://me%3Ahunter2@example.com/acme/api.git',
        'ssh://me@example.com/acme/api.git',
      ],
    ];
    for (const [address, clean] of forms) {
      const page = write().replace(
        `address: ${repo.address}`,
        `address: "${address}"`,
      );
      expect(page).toContain(address);
      const problems = problemsOf(readRepositoryPage(page));
      expect(
        problems.map((p) => p.field),
        address,
      ).toEqual(['address']);
      expect(problems[0].message).toContain(`must be written as ${clean}`);
      expect(problems[0].message).not.toMatch(
        /hunter2|abc|glpat|pass@|short@|secret|contoso@/,
      );
      let thrown: unknown;
      try {
        write({ ...repo, address });
      } catch (e) {
        thrown = e;
      }
      expect(thrown, address).toBeInstanceOf(PageNotWritten);
      expect(String(thrown)).not.toMatch(
        /hunter2|=abc|glpat-|%3Apass|short@|#secret/,
      );
    }
  });

  it('refuses a token in the path or as the ssh user, by its prefix only', () => {
    const pat = `${'a1B2c3D4'.repeat(9)}abcdAZDOwxyz`;
    expect(pat).toHaveLength(84);
    for (const address of [
      'https://gitlab.com/acme/ghp_abcdefghijklmnopqrstuvwxyz0123456789/api.git',
      'https://gitlab.com/acme/glpat-abcdefghijklmnopqrst/api.git',
      'https://gitlab.com/acme/gldt-abcdefghijklmnopqrst/api.git',
      'https://example.com/acme/github_pat_11ABCDEFG/api.git',
      `https://example.com/${pat}/api.git`,
      'ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com:acme/api.git',
    ]) {
      const page = write().replace(
        `address: ${repo.address}`,
        `address: "${address}"`,
      );
      const problems = problemsOf(readRepositoryPage(page));
      expect(
        problems.map((p) => p.field),
        address,
      ).toEqual(['address']);
      expect(problems[0].message).toMatch(/looks like a token/);
      expect(problems[0].message).not.toMatch(/abcdef|AZDO|11ABC/);
      expect(() => write({ ...repo, address })).toThrow(PageNotWritten);
    }
  });

  it('accepts Azure DevOps repository GUIDs and long names in the path', () => {
    for (const address of [
      'https://dev.azure.com/contoso/Web/_git/3f2a9c1e-7b4d-4e8a-9f61-2c5d8e7a0b14',
      'https://github.com/acme/a-very-long-repository-name-for-the-2026-platform-v2',
      'https://example.com/team/0123456789abcdef0123456789abcdef01234567.git',
    ])
      expect(
        readRepositoryPage(write({ ...repo, address })),
        address,
      ).toMatchObject({
        ok: true,
        facts: { address },
      });
  });

  it('keeps the ssh user name and drops nothing else from a clean address', () => {
    for (const address of [
      'git@github.com:acme/api.git',
      'deploy@gitlab.example.com:acme/api.git',
      'ssh://git@ssh.dev.azure.com/v3/contoso/Web/api',
      'ssh://jane@gerrit.example.com:29418/acme/api',
      'ssh://git@[2001:db8::1]:2222/acme/api.git',
      'git@[2001:db8::1]:acme/api.git',
      'https://[::1]:8443/acme/api.git',
    ])
      expect(
        readRepositoryPage(write({ ...repo, address })),
        address,
      ).toMatchObject({
        ok: true,
        facts: { address },
      });
  });

  it('refuses an address with a look-alike @ or a control character', () => {
    for (const address of [
      'https://me＠github.com/acme/api.git',
      'https://github.com/acme/api.git\u0007',
      'https://git\u0000hub.com/acme/api.git',
      'git﹫github.com:acme/api.git',
    ]) {
      expect(() => write({ ...repo, address }), address).toThrow(
        /does not belong in an address/,
      );
      const page = write().replace(
        `address: ${repo.address}`,
        `address: ${JSON.stringify(address)}`,
      );
      expect(problemsOf(readRepositoryPage(page)).map((p) => p.field)).toEqual([
        'address',
      ]);
    }
  });

  it('refuses an address it cannot read, on write', () => {
    expect(() => write({ ...repo, address: '/Users/me/api.git' })).toThrow(
      PageNotWritten,
    );
    expect(() =>
      write({ ...repo, address: 'https://u:p/ss@host.com/a' }),
    ).toThrow(/address/);
  });

  it('writes the clean form of an address that differs only in case or spaces', () => {
    expect(
      readRepositoryPage(
        write({ ...repo, address: ' HTTPS://GitHub.com/Acme/api.git ' }),
      ),
    ).toMatchObject({
      ok: true,
      facts: { address: 'https://github.com/Acme/api.git' },
    });
  });

  it('reads an unquoted version as written', () => {
    const page = write().replace('range: "9"', 'range: 1.10');
    expect(readRepositoryPage(page)).toMatchObject({
      ok: true,
      facts: {
        needs: [
          { tool: 'node', range: '>=22' },
          { tool: 'dotnet', range: '1.10' },
        ],
      },
    });
  });

  it('refuses branch names git refuses', () => {
    for (const b of ['"main@{1}"', 'main.lock', '"ma\\u0007in"']) {
      const page = write().replace(
        'defaultBranch: main',
        `defaultBranch: ${b}`,
      );
      expect(
        problemsOf(readRepositoryPage(page)).map((p) => p.field),
        b,
      ).toEqual(['defaultBranch']);
    }
  });

  it('is only a repository page when its front matter says so', () => {
    const text = writeRepositoryPage('api', repo, {
      summary: 's',
      body: 'b\n',
      today: TODAY,
    });
    expect(frontOf(text).type).toBe('shellieRepository');
    for (const swap of [
      '',
      'type: repository\n',
      'type: shellieProject\n',
      'type: [shellieRepository]\n',
    ]) {
      const page = text.replace('type: shellieRepository\n', swap);
      expect(readRepositoryPage(page), swap).toEqual({
        ok: false,
        problems: [
          {
            field: 'type',
            message: 'This page does not say it is a repository page.',
          },
        ],
      });
    }
  });

  it('writes the type back when a person removed or changed it', () => {
    const text = writeRepositoryPage('api', repo, {
      summary: 's',
      body: 'b\n',
      today: TODAY,
    });
    for (const swap of ['', 'type: component\n', 'type: repository\n']) {
      const out = writeRepositoryPage('api', repo, {
        summary: 's',
        body: 'b\n',
        today: TODAY,
        existing: text.replace('type: shellieRepository\n', swap),
      });
      expect(frontOf(out).type).toBe('shellieRepository');
      expect(readRepositoryPage(out)).toMatchObject({ ok: true, facts: repo });
    }
  });

  it('uses relation keys that name the repository', () => {
    const front = frontOf(
      writeRepositoryPage('api', repo, {
        summary: 's',
        body: 'b\n',
        today: TODAY,
      }),
    );
    expect(front).toMatchObject({
      callsRepository: ['wiki/shellie-repo-payments.md'],
      dependsOnRepository: [],
      usesRepositoryAsReference: ['wiki/shellie-repo-design-system.md'],
      showsHowToUseRepository: [],
    });
    for (const old of [
      'calls',
      'dependsOn',
      'usesAsReference',
      'showsHowToUse',
    ])
      expect(front, old).not.toHaveProperty(old);
  });

  it('never writes a page without a role', () => {
    expect(() => write({ ...repo, role: null })).toThrow(/Role must be/);
  });
});

describe('rewriting an existing page', () => {
  const opts = { summary: 'The api.', body: '# api\n\nServes the shop.\n' };

  it('gives a byte-identical file for a save without changes, even on another day', () => {
    const first = writeRepositoryPage('api', repo, { ...opts, today: TODAY });
    const read = readRepositoryPage(first);
    if (!read.ok) throw new Error('unreadable');
    const again = writeRepositoryPage('api', read.facts, {
      summary: opts.summary,
      body: read.body,
      today: '2027-01-05',
      existing: first,
    });
    expect(again).toBe(first);

    const p = writeProjectPage(project, { ...opts, today: TODAY });
    expect(
      writeProjectPage(project, { ...opts, today: '2027-01-05', existing: p }),
    ).toBe(p);
  });

  it('keeps keys and comments it does not own, in their place, and bumps last_updated', () => {
    const existing = `---
title: The API
summary: Old summary.
# kept: a person's note
type: shellieRepository
confidence: high
verified: 2026-12-01
address: ${repo.address}
role: work
defaultBranch: main
owner_team: payments
sources:
  - sources/notes/api.md
last_updated: 2026-12-01
---

# api

Old body.
`;
    const out = writeRepositoryPage(
      'api',
      { ...repo, defaultBranch: 'develop' },
      {
        summary: 'New summary.',
        body: '# api\n\nNew body.\n',
        today: TODAY,
        existing,
      },
    );
    const front = frontOf(out);
    expect(front.title).toBe('The API');
    expect(front.confidence).toBe('high');
    expect(front.verified).toBe('2026-12-01');
    expect(front.owner_team).toBe('payments');
    expect(front.sources).toEqual(['sources/notes/api.md']);
    expect(front.summary).toBe('New summary.');
    expect(front.defaultBranch).toBe('develop');
    expect(front.last_updated).toBe(TODAY);
    expect(out).toContain("# kept: a person's note");
    expect(Object.keys(front).slice(0, 10)).toEqual([
      'title',
      'summary',
      'type',
      'confidence',
      'verified',
      'address',
      'role',
      'defaultBranch',
      'owner_team',
      'needs',
    ]);
    expect(out.endsWith('# api\n\nNew body.\n')).toBe(true);
    expect(readRepositoryPage(out)).toMatchObject({
      ok: true,
      facts: { ...repo, defaultBranch: 'develop' },
    });
  });

  it('keeps Windows line endings', () => {
    const lf = writeProjectPage(project, { ...opts, today: TODAY });
    const crlf = lf.replaceAll('\n', '\r\n');
    const read = readProjectPage(crlf);
    expect(read).toMatchObject({ ok: true, facts: project, body: opts.body });
    // Unchanged: the very same bytes.
    expect(
      writeProjectPage(project, {
        ...opts,
        today: '2027-01-05',
        existing: crlf,
      }),
    ).toBe(crlf);
    // Changed: every line still ends in CRLF.
    const out = writeProjectPage(
      { ...project, bots: ['triage'] },
      { ...opts, today: '2027-01-05', existing: crlf },
    );
    expect(out).toContain('\r\n');
    expect(out.replaceAll('\r\n', '')).not.toContain('\n');
    expect(readProjectPage(out)).toMatchObject({
      ok: true,
      facts: { ...project, bots: ['triage'] },
    });
  });

  it('switches a tracker from Azure DevOps to GitHub without leaving the old fields', () => {
    const p = writeProjectPage(project, { ...opts, today: TODAY });
    const out = writeProjectPage(
      { ...project, tracker: { kind: 'github', owner: 'acme', board: 2 } },
      { ...opts, today: TODAY, existing: p },
    );
    expect(frontOf(out).tracker).toEqual({
      kind: 'github',
      owner: 'acme',
      board: 2,
    });
  });

  it('refuses to write over front matter that cannot be read, and says why', () => {
    const existing = `---\ntitle: The API\ntype: shellieRepository\nrole: work\nrole: sample\nowner_team: pay # note\nsources: [a.md]\n---\n\nOld\n`;
    let thrown: unknown;
    try {
      writeRepositoryPage('api', repo, { ...opts, today: TODAY, existing });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(PageNotWritten);
    expect((thrown as PageNotWritten).problems).toEqual([
      {
        field: 'role',
        message:
          'The top of the page is broken at line 5: role is written twice; keep one.',
      },
    ]);
    expect(String(thrown)).toMatch(
      /front matter cannot be read; fix it by hand first/,
    );
    expect(() =>
      writeProjectPage(project, {
        ...opts,
        today: TODAY,
        existing: 'Just text\n',
      }),
    ).toThrow(PageNotWritten);
  });

  it('counts the same facts in another key order as no change', () => {
    const p = writeProjectPage(project, { ...opts, today: TODAY });
    const reordered = {
      bots: project.bots,
      signIns: project.signIns,
      tracker: {
        project: 'Web Shop',
        organization: 'contoso',
        kind: 'azure-devops' as const,
      },
      name: project.name,
    };
    expect(
      writeProjectPage(reordered, {
        ...opts,
        today: '2027-01-05',
        existing: p,
      }),
    ).toBe(p);
  });

  it('puts a key the page lacked before sources and last_updated, and keeps a byte-order mark', () => {
    const existing = `\uFEFF---\ntitle: api\nsummary: The api.\ntype: shellieRepository\naddress: ${repo.address}\nrole: work\ndefaultBranch: main\nsources: []\nlast_updated: 2026-12-01\n---\n\nOld\n`;
    const out = writeRepositoryPage('api', repo, {
      ...opts,
      today: TODAY,
      existing,
    });
    expect(out.startsWith('\uFEFF---\n')).toBe(true);
    expect(Object.keys(frontOf(out.slice(1)))).toEqual([
      'title',
      'summary',
      'type',
      'address',
      'role',
      'defaultBranch',
      'needs',
      'callsRepository',
      'dependsOnRepository',
      'usesRepositoryAsReference',
      'showsHowToUseRepository',
      'sources',
      'last_updated',
    ]);
  });
});

describe("where Shellie's pages live", () => {
  it('has file names no brain uses', () => {
    expect(PROJECT_PAGE).toBe('wiki/shellie-project.md');
    expect(REPOSITORY_PAGE_PREFIX).toBe('wiki/shellie-repo-');
    for (const p of [
      'wiki/shellie-project.md',
      'wiki/shellie-repo-api.md',
      'wiki/shellie-repo-contoso-api-1x2y3z.md',
      'wiki\\shellie-repo-api.md',
    ])
      expect(isShelliePagePath(p), p).toBe(true);
    for (const p of [
      'wiki/project.md',
      'wiki/repo-api.md',
      'wiki/shellie-repo-.md',
      'wiki/shellie-repo-API.md',
      'wiki/shellie-repo-api.txt',
      'wiki/sub/shellie-repo-api.md',
      'wiki/shellie-project.md.bak',
      'shellie-project.md',
    ])
      expect(isShelliePagePath(p), p).toBe(false);
  });

  it('refuses a relation to a page that is not one of them', () => {
    const page = writeRepositoryPage('api', repo, {
      summary: 's',
      body: 'b\n',
      today: TODAY,
    }).replace(
      '  - wiki/shellie-repo-payments.md',
      '  - wiki/repo-payments.md',
    );
    expect(problemsOf(readRepositoryPage(page)).map((p) => p.field)).toEqual([
      'callsRepository.1',
    ]);
  });
});

describe('repositoryPageName', () => {
  const none = new Map<string, string>();

  it("is the slug of the identity's whole path, without the host", () => {
    expect(repositoryPageName('github.com/acme/api', none)).toBe(
      'wiki/shellie-repo-acme-api.md',
    );
    expect(repositoryPageName('dev.azure.com/contoso/web/api', none)).toBe(
      'wiki/shellie-repo-contoso-web-api.md',
    );
    expect(repositoryPageName('dev.azure.com/contoso/web shop/dxp', none)).toBe(
      'wiki/shellie-repo-contoso-web-shop-dxp.md',
    );
    expect(repositoryPageName('github.com/acme/Été_Tool.site', none)).toBe(
      'wiki/shellie-repo-acme-ete-tool-site.md',
    );
    expect(repositoryPageName('gitlab.com/group/sub/tool', none)).toBe(
      'wiki/shellie-repo-group-sub-tool.md',
    );
    expect(repositoryPageName('example.com/___/___', none)).toBe(
      'wiki/shellie-repo-repository.md',
    );
    for (const id of ['github.com/acme/api', 'example.com/___/___'])
      expect(isShelliePagePath(repositoryPageName(id, none))).toBe(true);
  });

  it('gives two repositories with the same name two pages, on any computer, in any order', () => {
    // Each computer knows only its own repository: the names still differ, so a sync never blends them.
    expect(repositoryPageName('github.com/acme/api', none)).not.toBe(
      repositoryPageName('github.com/other/api', none),
    );
    expect(repositoryPageName('dev.azure.com/contoso/one/api', none)).not.toBe(
      repositoryPageName('dev.azure.com/fabrikam/one/api', none),
    );
  });

  it('answers the name a repository already owns', () => {
    const taken = new Map([
      ['wiki/shellie-repo-acme-api.md', 'github.com/acme/api'],
    ]);
    expect(repositoryPageName('github.com/acme/api', taken)).toBe(
      'wiki/shellie-repo-acme-api.md',
    );
  });

  it('adds a hash of the identity only when the same path on another host owns the name', () => {
    const taken = new Map([
      ['wiki/shellie-repo-acme-api.md', 'github.com/acme/api'],
    ]);
    const other = repositoryPageName('gitlab.com/acme/api', taken);
    expect(other).toMatch(/^wiki\/shellie-repo-acme-api-[a-z0-9]{1,7}\.md$/);
    // The same on another computer, and it owns its name once its page exists.
    expect(repositoryPageName('gitlab.com/acme/api', new Map(taken))).toBe(
      other,
    );
    taken.set(other, 'gitlab.com/acme/api');
    expect(repositoryPageName('gitlab.com/acme/api', taken)).toBe(other);
    // A third host gets its own hash.
    expect(repositoryPageName('example.com/acme/api', taken)).not.toBe(other);
    // An unreadable page's address is another's.
    expect(
      repositoryPageName(
        'github.com/acme/api',
        new Map([['wiki/shellie-repo-acme-api.md', '']]),
      ),
    ).toMatch(/^wiki\/shellie-repo-acme-api-[a-z0-9]+\.md$/);
  });

  it('keeps names within 80 characters, cut and given the hash', () => {
    const long = `github.com/${'a'.repeat(60)}/${'b'.repeat(60)}`;
    const p = repositoryPageName(long, none);
    const name = p.slice('wiki/shellie-repo-'.length, -'.md'.length);
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name).toMatch(/^a+-?b*-[a-z0-9]{1,7}$/);
    expect(repositoryPageName(long, none)).toBe(p);
    expect(
      repositoryPageName(
        `github.com/${'a'.repeat(60)}/${'b'.repeat(61)}`,
        none,
      ),
    ).not.toBe(p);
    expect(isShelliePagePath(p)).toBe(true);
  });
});

describe('repositoryDisplayName', () => {
  it('is the last part of the identity', () => {
    expect(repositoryDisplayName('github.com/acme/api')).toBe('api');
    expect(repositoryDisplayName('dev.azure.com/contoso/web shop/dxp')).toBe(
      'dxp',
    );
  });
});

describe('problem messages are plain words', () => {
  /** What a person must never read: a camelCase key, Shellie's type names, a page path. */
  const CAMEL = /\b[a-z]+[A-Z][A-Za-z]*\b/;
  const plain = (m: string) =>
    !CAMEL.test(m) &&
    !/shellie/i.test(m) &&
    !m.includes('wiki/') &&
    !/\.md\b/.test(m);

  it('names every key the form checks with its words', () => {
    for (const key of [
      'name',
      'tracker',
      'signIns',
      'bots',
      'address',
      'role',
      'defaultBranch',
      'needs',
      'callsRepository',
      'dependsOnRepository',
      'usesRepositoryAsReference',
      'showsHowToUseRepository',
    ])
      expect(plain(FIELD_WORDS[key]), key).toBe(true);
    expect(FIELD_WORDS).toMatchObject({
      defaultBranch: 'default branch',
      signIns: 'sign-ins',
      callsRepository: 'Calls',
      dependsOnRepository: 'Depends on',
      usesRepositoryAsReference: 'Uses as reference',
      showsHowToUseRepository: 'Shows how to use',
    });
  });

  it('never shows a key, a type name or a page path', () => {
    const messages: string[] = [];
    const take = (r: PageRead<unknown>) => {
      if (!r.ok) messages.push(...r.problems.map((p) => p.message));
    };
    const project = (front: string) =>
      `---\ntitle: P\nsummary: s\nsources: []\n${front}\n---\n\nBody\n`;
    for (const front of [
      'name: P',
      'type: shellieProject',
      'type: shellieProject\nname: P\ntracker: {kind: gitlab}',
      'type: shellieProject\nname: P\ntracker: {kind: azure-devops}',
      'type: shellieProject\nname: P\ntracker: {kind: github, board: -1}',
      'type: shellieProject\nname: P\ntracker: 3\nsignIns: npm\nbots: [Not A Bot]',
      'type: shellieProject\nname: P\ntracker: {kind: github, owner: a}\nsignIns: [ghp_abcdefghijklmnopqrstuvwxyz0123456789, 3]',
    ])
      take(readProjectPage(project(front)));
    const repoPage = (front: string) =>
      `---\ntitle: r\nsummary: s\nsources: []\ntype: shellieRepository\n${front}\n---\n\nBody\n`;
    for (const front of [
      '',
      'address: /local\nrole: library\ndefaultBranch: "a b"',
      'address: "https://me:pw@github.com/a/b.git"\nrole: work\ndefaultBranch: main',
      'address: "https://github.com/a/ghp_x/b.git"\nrole: work\ndefaultBranch: main',
      'address: "https://me＠github.com/a/b.git"\nrole: work\ndefaultBranch: main',
      'address: git@github.com:a/b.git\nrole: work\ndefaultBranch: main\nneeds: [{tool: "x && y"}, {range: "1; rm"}, 3]',
      'address: git@github.com:a/b.git\nrole: work\ndefaultBranch: main\ncallsRepository: [wiki/repo-a.md]\ndependsOnRepository: x\nusesRepositoryAsReference: [3]\nshowsHowToUseRepository: [wiki/shellie-repo-A.md]',
    ])
      take(readRepositoryPage(repoPage(front)));
    take(readRepositoryPage('# no front matter\n'));
    take(readRepositoryPage('---\n- a\n---\n'));
    take(readProjectPage(project('type: project\nname: P')));
    for (const facts of [
      { ...repo, role: null },
      { ...repo, address: 'https://me:pw@github.com/a/b.git' },
      { ...repo, address: '/local' },
      { ...repo, defaultBranch: 'a b' },
      { ...repo, callsRepository: ['wiki/x.md'] },
    ])
      try {
        writeRepositoryPage('r', facts, {
          summary: 's',
          body: 'b',
          today: TODAY,
        });
      } catch (e) {
        messages.push(...(e as PageNotWritten).problems.map((p) => p.message));
      }
    expect(messages.length).toBeGreaterThan(30);
    for (const m of messages) {
      expect(plain(m), m).toBe(true);
      expect(m, m).not.toMatch(/Invalid input|expected /);
      expect(m, m).toMatch(/^[A-Z].*\.$/);
    }
  });

  it("keeps the YAML error's own key only inside a broken-front-matter sentence", () => {
    const r = readRepositoryPage(
      '---\ntype: shellieRepository\nmyOwnKey: 1\nmyOwnKey: 2\n---\n',
    );
    expect(r).toEqual({
      ok: false,
      problems: [
        {
          field: 'myOwnKey',
          message:
            'The top of the page is broken at line 4: myOwnKey is written twice; keep one.',
        },
      ],
    });
    // A key the form knows is named in words even there.
    const d = readRepositoryPage(
      '---\ntype: shellieRepository\ndefaultBranch: a\ndefaultBranch: b\n---\n',
    );
    expect(d.ok ? '' : d.problems[0].message).toBe(
      'The top of the page is broken at line 4: default branch is written twice; keep one.',
    );
  });
});

describe('a repository page holds .shellie.yml settings', () => {
  const full = {
    baseBranch: 'develop',
    branchName: '{type}/{id}-{slug}',
    copyFiles: ['.env.local', 'config/dev.json'],
    copyAgentConfig: false,
    setupCommands: ['npm ci', 'npm run build'],
    runCommands: { test: 'npm test', 'dev-server': 'npm run dev' },
    agentPackages: ['acme/skills'],
    reviewCollapse: ['package-lock.json'],
  };
  const write = (settings: RepositoryFacts['settings'], existing?: string) =>
    writeRepositoryPage(
      'api',
      { ...repo, settings },
      { summary: 's', body: 'Body\n', today: TODAY, existing },
    );
  const read = (page: string) => {
    const r = readRepositoryPage(page);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.facts;
  };
  const withFront = (extra: string) =>
    `---\ntitle: api\nsummary: s\ntype: shellieRepository\naddress: git@github.com:acme/api.git\nrole: work\ndefaultBranch: main\n${extra}\nsources: []\nlast_updated: ${TODAY}\n---\n\nBody\n`;

  it('round trips every field', () => {
    expect(read(write(full)).settings).toEqual(full);
  });

  it('round trips agent packages turned off', () => {
    expect(read(write({ agentPackages: false })).settings).toEqual({
      agentPackages: false,
    });
  });

  it('reads settings null when the page has none of the fields', () => {
    expect(read(write(null)).settings).toBeNull();
  });

  it('has settings when only an empty setup list is present', () => {
    const page = write({ setupCommands: [] });
    expect(read(page).settings).toEqual({ setupCommands: [] });
    expect(read(withFront('setupCommands: []')).settings).toEqual({
      setupCommands: [],
    });
  });

  it('keeps multi-line commands and shell characters byte for byte', () => {
    const settings = {
      setupCommands: [
        'a && b | c > "out" 2>&1',
        "echo 'it''s' # not a comment\nline two  \n  indented: yes\n",
        '  leading space; $(x) `y` \\ end',
      ],
      runCommands: { build: 'make \\\n  all && echo "done"\n' },
    };
    expect(read(write(settings)).settings).toEqual(settings);
  });

  it('keeps unknown keys and comments, and removes cleared settings', () => {
    const existing = withFront(
      '# mine\nowner: team-a\nsetupCommands:\n  - npm ci',
    );
    const page = write({ branchName: 'x/{id}' }, existing);
    expect(page).toContain('# mine');
    expect(page).toContain('owner: team-a');
    expect(page).not.toContain('setupCommands');
    expect(read(page).settings).toEqual({ branchName: 'x/{id}' });
    const bare = write(null, page);
    expect(bare).toContain('owner: team-a');
    expect(read(bare).settings).toBeNull();
  });

  it('round trips run names with colons, spaces and non-ASCII', () => {
    const settings = {
      runCommands: { 'build:prod': 'a', 'dev server': 'b', café: 'c' },
    };
    expect(read(write(settings)).settings).toEqual(settings);
  });

  it('round trips present-but-empty agent packages and run commands', () => {
    expect(read(write({ agentPackages: [] })).settings).toEqual({
      agentPackages: [],
    });
    expect(read(write({ runCommands: {} })).settings).toEqual({
      runCommands: {},
    });
  });

  it('shows a run name with a control character or edge space as a form problem', () => {
    for (const bad of ['" bad"', '"bad "', '"a\\u0007b"']) {
      const r = readRepositoryPage(
        withFront(`runCommands:\n  ${bad}: npm test`),
      );
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.problems).toHaveLength(1);
        expect(r.problems[0].field).toContain('runCommands');
      }
    }
  });

  it('shows a command that is not text as a form problem, and refuses to write it', () => {
    const r = readRepositoryPage(
      withFront('setupCommands:\n  - 12\n  - npm ci'),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0].field).toBe('setupCommands.1');
    expect(() =>
      write({ runCommands: { test: 5 as unknown as string } }),
    ).toThrow(PageNotWritten);
  });
});

describe('a list or mapping left open in the front matter', () => {
  it('is said at the line that opened it, not the key after it', () => {
    const page = (rest: string) =>
      `---\ntype: shellieRepository\naddress: https://github.com/acme/api\nrole: work\nbaseBranch: [main\n${rest}---\n\n# x\n`;
    for (const rest of ['copyFiles:\n  - .env\n', ''])
      expect(problemsOf(readRepositoryPage(page(rest)))).toEqual([
        {
          field: 'baseBranch',
          message: expect.stringMatching(
            /^The top of the page is broken at line 5, near base branch: /,
          ),
        },
      ]);
  });
});
