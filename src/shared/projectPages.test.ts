import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  PageNotWritten,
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
  callsRepository: ['wiki/repo-payments.md'],
  dependsOnRepository: [],
  usesRepositoryAsReference: ['wiki/repo-design-system.md'],
  showsHowToUseRepository: [],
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
      type: 'project',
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
      ['type: project\ntracker: {kind: github, owner: a}', 'name'],
      ['type: project\nname: P', 'tracker'],
      ['type: project\nname: P\ntracker: {kind: gitlab}', 'tracker.kind'],
      [
        'type: project\nname: P\ntracker: {kind: azure-devops, project: x}',
        'tracker.organization',
      ],
      [
        'type: project\nname: P\ntracker: {kind: azure-devops, organization: x}',
        'tracker.project',
      ],
      ['type: project\nname: P\ntracker: {kind: github}', 'tracker.owner'],
      [
        'type: project\nname: P\ntracker: {kind: github, owner: a, board: two}',
        'tracker.board',
      ],
      [
        'type: project\nname: P\ntracker: {kind: github, owner: a, board: -1}',
        'tracker.board',
      ],
      [
        'type: project\nname: P\ntracker: {kind: github, owner: a}\nsignIns: npm',
        'signIns',
      ],
      [
        'type: project\nname: P\ntracker: {kind: github, owner: a}\nsignIns: [3]',
        'signIns.1',
      ],
      [
        'type: project\nname: P\ntracker: {kind: github, owner: a}\nbots: [Not A Bot]',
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
            p.field.split('.')[0].toLowerCase(),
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
      'type: repository\n',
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
    expect(readProjectPage(page('type: project\n'))).toMatchObject({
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
        readProjectPage(page('title: P\nname: P\nname: Q\ntype: project')),
      ),
    ).toEqual([
      { field: 'name', message: 'name is written twice; keep one (line 4).' },
    ]);
    expect(
      problemsOf(
        readProjectPage(page('title: P\nsignIns:\n\t- npm\ntype: project')),
      ),
    ).toEqual([
      {
        field: 'signIns',
        message: 'signIns is indented with a tab (line 4); use spaces.',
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
      readProjectPage(page('title: P\nsummary: [open\ntype: project')),
    );
    expect(other).toHaveLength(1);
    expect(['summary', 'type']).toContain(other[0].field);
    expect(other[0].message).toMatch(
      /^The front matter cannot be read at (summary|type) \(line \d\): .+\.$/,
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

  it('refuses a token in signIns, and never writes one', () => {
    const page = writeProjectPage(project, {
      summary: 's',
      body: 'b\n',
      today: TODAY,
    }).replace('npm feed contoso', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(problemsOf(readProjectPage(page)).map((p) => p.field)).toEqual([
      'signIns.2',
    ]);
    expect(() =>
      writeProjectPage(
        { ...project, signIns: ['ghp_abcdefghijklmnopqrstuvwxyz0123456789'] },
        { summary: 's', body: 'b', today: TODAY },
      ),
    ).toThrow(/signIns/);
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
      type: 'repository',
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
    const text = `---\ntitle: api\nsummary: s\ntype: repository\naddress: git@github.com:acme/api.git\nrole: sample\ndefaultBranch: main\nneeds:\n  - tool: dotnet\n    range: 9\nsources: []\nlast_updated: ${TODAY}\n---\n\nBody\n`;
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
      return `---\ntitle: api\nsummary: s\ntype: repository\nsources: []\nlast_updated: ${TODAY}\n${lines.join('\n')}\n---\n\nBody\n`;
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
      [{ callsRepository: '[wiki/repo-a.md, repo-b]' }, 'callsRepository.2'],
      [{ dependsOnRepository: '[../repo-a.md]' }, 'dependsOnRepository.1'],
      [
        { usesRepositoryAsReference: 'wiki/repo-a.md' },
        'usesRepositoryAsReference',
      ],
      [
        { showsHowToUseRepository: '[wiki/other.md]' },
        'showsHowToUseRepository.1',
      ],
    ];
    for (const [extra, field] of cases) {
      const text = page(extra).replace(
        /^type: repository\n(?=[\s\S]*^type:)/m,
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

  it('refuses credentials in the address on read, and writes only the clean address', () => {
    const forms: [string, string][] = [
      [
        'https://me:hunter2@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
      [
        'https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/acme/api.git',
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
        'https://gldt-abcdefghijklmnopqrst@gitlab.com/acme/api.git',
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
        'https://example.com/acme/api.git?access_token=abc',
        'https://example.com/acme/api.git',
      ],
      [
        'https://example.com/acme/api.git?api_key=abc',
        'https://example.com/acme/api.git',
      ],
      [
        'https://example.com/acme/api.git?foo=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
        'https://example.com/acme/api.git',
      ],
      [
        'https://example.com/acme/api.git#secret',
        'https://example.com/acme/api.git',
      ],
      [
        'me:hunter2@gitlab.example.com:acme/api.git',
        'gitlab.example.com:acme/api.git',
      ],
      ['me:hunter2@github.com:acme/api.git', 'github.com:acme/api.git'],
      [
        'ssh://me:hunter2@example.com:2222/acme/api.git',
        'ssh://example.com:2222/acme/api.git',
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
      expect(problems[0].message).toContain(clean);
      const written = write({ ...repo, address });
      expect(written, address).not.toContain('hunter2');
      expect(written).not.toMatch(
        /ghp_|glpat-|gldt-|token|key=|pass|short@|#secret|oauth2/,
      );
      expect(readRepositoryPage(written)).toMatchObject({
        ok: true,
        facts: { address: clean },
      });
    }
  });

  it('refuses a token in the path, and never names it', () => {
    for (const address of [
      'https://gitlab.com/acme/ghp_abcdefghijklmnopqrstuvwxyz0123456789/api.git',
      'https://example.com/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8/api.git',
    ]) {
      const page = write().replace(
        `address: ${repo.address}`,
        `address: "${address}"`,
      );
      const problems = problemsOf(readRepositoryPage(page));
      expect(problems.map((p) => p.field)).toEqual(['address']);
      expect(problems[0].message).not.toContain('abcdef');
      expect(problems[0].message).not.toContain('a1b2c3');
      expect(() => write({ ...repo, address })).toThrow(PageNotWritten);
      try {
        write({ ...repo, address });
      } catch (e) {
        expect(String(e)).not.toMatch(/abcdef|a1b2c3/);
      }
    }
  });

  it('keeps git@ on ssh forms and drops any other user name', () => {
    const cases: [string, string][] = [
      ['git@github.com:acme/api.git', 'git@github.com:acme/api.git'],
      [
        'ssh://git@ssh.dev.azure.com/v3/contoso/Web/api',
        'ssh://git@ssh.dev.azure.com/v3/contoso/Web/api',
      ],
      [
        'https://contoso@dev.azure.com/contoso/Web/_git/api',
        'https://dev.azure.com/contoso/Web/_git/api',
      ],
      [
        'https://git@github.com/acme/api.git',
        'https://github.com/acme/api.git',
      ],
    ];
    for (const [address, clean] of cases)
      expect(readRepositoryPage(write({ ...repo, address }))).toMatchObject({
        ok: true,
        facts: { address: clean },
      });
    // A page that stores the user name is told the clean form.
    const page = write().replace(
      `address: ${repo.address}`,
      'address: https://contoso@dev.azure.com/contoso/Web/_git/api',
    );
    expect(problemsOf(readRepositoryPage(page))).toEqual([
      {
        field: 'address',
        message:
          'address must be written as https://dev.azure.com/contoso/Web/_git/api, without a user name, password, query or fragment.',
      },
    ]);
  });

  it('refuses an address it cannot read, on write', () => {
    expect(() => write({ ...repo, address: '/Users/me/api.git' })).toThrow(
      PageNotWritten,
    );
    expect(() =>
      write({ ...repo, address: 'https://u:p/ss@host.com/a' }),
    ).toThrow(/address/);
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
    expect(frontOf(text).type).toBe('repository');
    for (const swap of ['', 'type: project\n', 'type: [repository]\n']) {
      const page = text.replace('type: repository\n', swap);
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
    for (const swap of ['', 'type: component\n']) {
      const out = writeRepositoryPage('api', repo, {
        summary: 's',
        body: 'b\n',
        today: TODAY,
        existing: text.replace('type: repository\n', swap),
      });
      expect(frontOf(out).type).toBe('repository');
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
      callsRepository: ['wiki/repo-payments.md'],
      dependsOnRepository: [],
      usesRepositoryAsReference: ['wiki/repo-design-system.md'],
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
    expect(() => write({ ...repo, role: null })).toThrow(/role/);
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
type: repository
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
    const existing = `---\ntitle: The API\ntype: repository\nrole: work\nrole: sample\nowner_team: pay # note\nsources: [a.md]\n---\n\nOld\n`;
    let thrown: unknown;
    try {
      writeRepositoryPage('api', repo, { ...opts, today: TODAY, existing });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(PageNotWritten);
    expect((thrown as PageNotWritten).problems).toEqual([
      { field: 'role', message: 'role is written twice; keep one (line 5).' },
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
    const existing = `\uFEFF---\ntitle: api\nsummary: The api.\ntype: repository\naddress: ${repo.address}\nrole: work\ndefaultBranch: main\nsources: []\nlast_updated: 2026-12-01\n---\n\nOld\n`;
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
