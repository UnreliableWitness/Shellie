import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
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
  calls: ['wiki/repo-payments.md'],
  dependsOn: [],
  usesAsReference: ['wiki/repo-design-system.md'],
  showsHowToUse: [],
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
        expect(p.message.toLowerCase()).toContain(
          p.field.split('.')[0].toLowerCase(),
        );
      }
    }
  });

  it('says a page without front matter has none', () => {
    expect(problemsOf(readProjectPage('# Just text\n'))).toEqual([
      { field: 'front matter', message: expect.stringMatching(/front matter/) },
    ]);
    expect(problemsOf(readProjectPage('---\n: : [\n---\n'))).toHaveLength(1);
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
      'calls',
      'dependsOn',
      'usesAsReference',
      'showsHowToUse',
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
        calls: [],
        dependsOn: [],
        usesAsReference: [],
        showsHowToUse: [],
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
      [{ calls: '[wiki/repo-a.md, repo-b]' }, 'calls.2'],
      [{ dependsOn: '[../repo-a.md]' }, 'dependsOn.1'],
      [{ usesAsReference: 'wiki/repo-a.md' }, 'usesAsReference'],
      [{ showsHowToUse: '[wiki/other.md]' }, 'showsHowToUse.1'],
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

  it('refuses credentials in the address and never writes them', () => {
    const secrets = [
      'https://me:hunter2@github.com/acme/api.git',
      'https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/acme/api.git',
      'https://x-access-token:abc@github.com/acme/api.git',
      'https://contoso:abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnop@dev.azure.com/contoso/Web/_git/api',
      'https://oauth2:glpat-abcdefghijklmnopqrst@gitlab.com/acme/api.git',
      'https://example.com/acme/api.git?access_token=abc',
    ];
    for (const address of secrets) {
      const page = write().replace(
        `address: ${repo.address}`,
        `address: "${address}"`,
      );
      expect(page).toContain(address);
      expect(
        problemsOf(readRepositoryPage(page)).map((p) => p.field),
        address,
      ).toEqual(['address']);
      expect(() => write({ ...repo, address }), address).toThrow(/address/);
    }
  });

  it('accepts a plain user name in the address, as Azure DevOps gives it', () => {
    const address = 'https://contoso@dev.azure.com/contoso/Web/_git/api';
    expect(readRepositoryPage(write({ ...repo, address }))).toMatchObject({
      ok: true,
      facts: { address },
    });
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
      'sources',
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

  it('writes a fresh page over one whose front matter is not readable', () => {
    const out = writeProjectPage(project, {
      ...opts,
      today: TODAY,
      existing: '---\n: : [\n---\n\nOld\n',
    });
    expect(readProjectPage(out)).toMatchObject({ ok: true, facts: project });
  });
});
