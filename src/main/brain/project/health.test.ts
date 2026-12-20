import { describe, expect, it } from 'vitest';
import type { OntologyCheck } from '../ontology/validate';
import { parsePage } from '../pages';
import {
  isProjectCheckCandidate,
  projectCheck,
  withProjectCheck,
  type ProjectCheckFacts,
} from './health';

const front = (lines: string) =>
  `---\ntitle: T\nsummary: S.\n${lines}sources: []\nlast_updated: 2026-12-20\n---\n\n# T\n`;
const PROJECT_AZURE =
  'type: shellieProject\nname: Shop\ntracker:\n  kind: azure-devops\n  organization: contoso\n  project: Shop\n';
const PROJECT_GITHUB =
  'type: shellieProject\nname: Shop\ntracker:\n  kind: github\n  owner: acme\n  board: 3\n';
const repo = (address: string, extra = '') =>
  `type: shellieRepository\naddress: ${address}\nrole: work\ndefaultBranch: main\n${extra}`;

const page = (path: string, text: string) => ({
  ...parsePage(path, text),
  text,
});

const azure: ProjectCheckFacts = {
  connection: {
    provider: 'azure-devops',
    organizationUrl: 'https://dev.azure.com/contoso',
    project: 'Shop',
  },
};
const github = (board: number | null): ProjectCheckFacts => ({
  connection: {
    provider: 'github',
    organizationUrl: 'https://github.com/acme',
    project: 'acme',
    github: {
      owner: 'acme',
      ownerKind: 'organization',
      board:
        board === null
          ? null
          : {
              number: board,
              id: 'B',
              title: 'Board',
              statusFieldId: null,
              iterationFieldId: null,
            },
    },
  },
});
const none: ProjectCheckFacts = { connection: null };

describe('projectCheck', () => {
  it('finds nothing in a brain without a project page or repository pages', () => {
    const pages = [
      page('wiki/overview.md', front('')),
      page('wiki/repo-notes.md', front('role: anything\n')),
    ];
    expect(pages.filter(isProjectCheckCandidate)).toEqual([]);
    expect(projectCheck(pages, azure)).toEqual([]);
  });

  it('finds nothing for a project page and repository pages that fit', () => {
    const pages = [
      page('wiki/shellie-project.md', front(PROJECT_AZURE)),
      page(
        'wiki/shellie-repo-web.md',
        front(
          repo(
            'https://github.com/acme/web',
            'callsRepository: [wiki/shellie-repo-api.md]\n',
          ),
        ),
      ),
      page('wiki/shellie-repo-api.md', front(repo('git@github.com:acme/api'))),
    ];
    expect(projectCheck(pages, azure)).toEqual([]);
  });

  it('gives one issue per form problem, on the page, in its own sentence', () => {
    const pages = [
      page(
        'wiki/shellie-project.md',
        front('type: shellieProject\ntracker:\n  kind: github\n'),
      ),
      page(
        'wiki/shellie-repo-web.md',
        front(
          'type: shellieRepository\naddress: https://github.com/acme/web\nrole: boss\ndefaultBranch: main\n',
        ),
      ),
    ];
    expect(projectCheck(pages, none)).toEqual([
      {
        page: 'wiki/shellie-project.md',
        record: null,
        detail: 'Name is missing.',
      },
      {
        page: 'wiki/shellie-project.md',
        record: null,
        detail: 'Tracker owner is missing.',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail: 'Role must be work, reference or sample.',
      },
    ]);
  });

  it('flags a sign-in that looks like a token, never quoting it, and reads the page all the same', () => {
    const pages = [
      page(
        'wiki/shellie-project.md',
        front(
          `${PROJECT_AZURE}signIns:\n  - npm ghp_abcdefghijklmnopqrstuvwxyz0123456789\n`,
        ),
      ),
    ];
    const issues = projectCheck(pages, azure);
    expect(issues).toEqual([
      {
        page: 'wiki/shellie-project.md',
        record: null,
        detail:
          'A sign-in on this page looks like a token. Remove it on the project card, and treat the token as seen by everyone who has the brain.',
      },
    ]);
  });

  it('says which field broke when the front matter was broken by hand', () => {
    const issues = projectCheck(
      [
        page(
          'wiki/shellie-project.md',
          '---\ntype: shellieProject\nname: [Shop\n---\n\n# T\n',
        ),
      ],
      none,
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].page).toBe('wiki/shellie-project.md');
    expect(issues[0].detail).toBe(
      'The top of the page is broken at line 3, near name: Flow sequence in block collection must be sufficiently indented and end with a ].',
    );
  });

  it('flags a second project page', () => {
    const pages = [
      page('wiki/shellie-project.md', front(PROJECT_AZURE)),
      page('wiki/our-project.md', front(PROJECT_AZURE)),
    ];
    expect(projectCheck(pages, azure)).toEqual([
      {
        page: 'wiki/our-project.md',
        record: null,
        detail:
          'This is a second project page. A brain has one project page; keep one of them.',
      },
    ]);
  });

  it("flags a page that says it is Shellie's kind but is not at one of Shellie's names", () => {
    const pages = [
      page('wiki/our-project.md', front(PROJECT_AZURE)),
      page('wiki/repo-web.md', front(repo('https://github.com/acme/web'))),
    ];
    expect(projectCheck(pages, azure)).toEqual([
      {
        page: 'wiki/our-project.md',
        record: null,
        detail:
          "This page says it is the project page, but it does not have the project page's name, so Shellie does not read it.",
      },
      {
        page: 'wiki/repo-web.md',
        record: null,
        detail:
          "This page says it is a repository page, but it does not have a repository page's name, so Shellie does not read it.",
      },
    ]);
  });

  it("flags a page at one of Shellie's names that does not say it is that kind", () => {
    const pages = [
      page('wiki/shellie-project.md', front('type: decision\n')),
      page('wiki/shellie-repo-web.md', front('')),
      page('wiki/shellie-repo-api.md', front(PROJECT_AZURE)),
    ];
    expect(projectCheck(pages, azure)).toEqual([
      {
        page: 'wiki/shellie-project.md',
        record: null,
        detail:
          'This page has the name of the project page but does not say it is one, so Shellie does not read it.',
      },
      {
        page: 'wiki/shellie-repo-api.md',
        record: null,
        detail:
          'This page has the name of a repository page but says it is the project page.',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail:
          'This page has the name of a repository page but does not say it is one, so Shellie does not read it.',
      },
    ]);
  });

  it('flags a repository relation that names a page that is not a repository page', () => {
    const pages = [
      page(
        'wiki/shellie-repo-web.md',
        front(
          repo(
            'https://github.com/acme/web',
            'callsRepository: [wiki/shellie-repo-api.md]\ndependsOnRepository: [wiki/shellie-repo-gone.md]\n',
          ),
        ),
      ),
      page('wiki/shellie-repo-api.md', front('')),
    ];
    const issues = projectCheck(pages, none).filter(
      (i) => i.page === 'wiki/shellie-repo-web.md',
    );
    expect(issues).toEqual([
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail: '"Calls" names the page "T", which is not a repository page.',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail:
          '"Depends on" names the repository gone, which has no page in this brain.',
      },
    ]);
  });

  it('flags a project page whose tracker is not the brain’s connection (Azure DevOps)', () => {
    const pages = [page('wiki/shellie-project.md', front(PROJECT_AZURE))];
    expect(
      projectCheck(pages, {
        connection: {
          provider: 'azure-devops',
          organizationUrl: 'https://dev.azure.com/fabrikam/',
          project: 'Shop',
        },
      }),
    ).toEqual([
      {
        page: 'wiki/shellie-project.md',
        record: null,
        detail:
          'This page says the project is contoso/Shop on Azure DevOps, but this brain belongs to fabrikam/Shop on Azure DevOps.',
      },
    ]);
    // Names are compared as Azure DevOps does: without case.
    expect(
      projectCheck(pages, {
        connection: {
          provider: 'azure-devops',
          organizationUrl: 'https://CONTOSO.visualstudio.com',
          project: 'shop',
        },
      }),
    ).toEqual([]);
  });

  it('flags a project page whose tracker is not the brain’s connection (GitHub)', () => {
    const pages = [page('wiki/shellie-project.md', front(PROJECT_GITHUB))];
    expect(projectCheck(pages, github(3))).toEqual([]);
    expect(projectCheck(pages, github(4))).toEqual([
      {
        page: 'wiki/shellie-project.md',
        record: null,
        detail:
          'This page says the project is board 3 of acme on GitHub, but this brain belongs to board 4 of acme on GitHub.',
      },
    ]);
    expect(projectCheck(pages, azure)[0].detail).toBe(
      'This page says the project is board 3 of acme on GitHub, but this brain belongs to contoso/Shop on Azure DevOps.',
    );
    // A page without a board says less, not something else.
    const noBoard = [
      page(
        'wiki/shellie-project.md',
        front(PROJECT_GITHUB.replace('  board: 3\n', '')),
      ),
    ];
    expect(projectCheck(noBoard, github(3))).toEqual([]);
  });

  it("reads page paths written with backslashes as Shellie's names", () => {
    const forward = [
      page('wiki/shellie-project.md', front('type: decision\n')),
      page(
        'wiki/shellie-repo-web.md',
        front(
          'type: shellieRepository\naddress: https://github.com/acme/web\n',
        ),
      ),
    ];
    const back = forward.map((p) => ({
      ...p,
      path: p.path.replaceAll('/', '\\'),
    }));
    expect(back.every(isProjectCheckCandidate)).toBe(true);
    expect(projectCheck(back, none)).toEqual(projectCheck(forward, none));
    expect(projectCheck(back, none).length).toBeGreaterThan(0);
  });

  it('takes an Azure DevOps organization written as its address the same as its name', () => {
    const at = (organization: string) => [
      page(
        'wiki/shellie-project.md',
        front(
          `type: shellieProject\nname: Shop\ntracker:\n  kind: azure-devops\n  organization: ${organization}\n  project: Shop\n`,
        ),
      ),
    ];
    for (const organization of [
      'contoso',
      'Contoso',
      'https://dev.azure.com/contoso',
      'https://dev.azure.com/contoso/',
      'https://contoso.visualstudio.com',
    ])
      expect(projectCheck(at(organization), azure)).toEqual([]);
    expect(projectCheck(at('https://dev.azure.com/fabrikam'), azure)).toEqual([
      {
        page: 'wiki/shellie-project.md',
        record: null,
        detail:
          'This page says the project is fabrikam/Shop on Azure DevOps, but this brain belongs to contoso/Shop on Azure DevOps.',
      },
    ]);
  });

  it('flags the second of two repository pages for the same repository', () => {
    const pages = [
      page(
        'wiki/shellie-repo-web.md',
        front(repo('https://github.com/acme/web')),
      ),
      page(
        'wiki/shellie-repo-acme-web.md',
        front(repo('git@github.com:Acme/web.git')),
      ),
    ];
    // The other page by its title, never by its file.
    expect(projectCheck(pages, none)).toEqual([
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail:
          'This page is for the repository web, and so is the page "T". Keep one of them.',
      },
    ]);
  });
});

describe('withProjectCheck', () => {
  const check = (issues: OntologyCheck['issues']): OntologyCheck => ({
    issues,
    counts: {},
    answers: {},
    kindIssues: {},
    used: [],
    nodes: {},
    edges: [],
  });

  const repoWeb = front(
    'type: shellieRepository\naddress: https://github.com/acme/web\nrole: boss\ndefaultBranch: main\ncallsRepository: [wiki/x.md]\n',
  );
  const generic = (at: string) => [
    {
      page: at,
      record: null,
      detail:
        'The field "role" is "boss", which is not one of work, reference, sample.',
      about: 'role',
    },
    {
      page: at,
      record: null,
      detail:
        'The relation "callsRepository" points at "wiki/x.md", which does not exist.',
      about: 'callsRepository',
    },
    {
      page: at,
      record: null,
      detail:
        'The relation "mentions" points at "wiki/y.md", which does not exist.',
      about: 'mentions',
    },
  ];

  it("puts the project check's issues in place of the generic ones on Shellie's fields, by what they are about", () => {
    const pages = [
      page('wiki/shellie-repo-web.md', repoWeb),
      page('wiki/other.md', front('owner: me\n')),
    ];
    const merged = withProjectCheck(
      check([
        ...generic('wiki/shellie-repo-web.md'),
        // Not about a field: kept, whatever its words.
        {
          page: 'wiki/shellie-repo-web.md',
          record: null,
          detail: 'The field "role" in words only.',
        },
        {
          page: 'wiki/other.md',
          record: null,
          detail: 'Something of its own.',
        },
      ]),
      pages,
      none,
    );
    expect(merged.issues.map((i) => i.detail)).toEqual([
      'The relation "mentions" points at "wiki/y.md", which does not exist.',
      'The field "role" in words only.',
      'Something of its own.',
      'Role must be work, reference or sample.',
      'Item 1 of Calls must point to a repository page of this brain.',
    ]);
  });

  it("keeps the generic issues on a page of Shellie's kind at a wrong name, beside the one finding about its name", () => {
    const pages = [page('wiki/repo-web.md', repoWeb)];
    const merged = withProjectCheck(
      check(generic('wiki/repo-web.md')),
      pages,
      none,
    );
    expect(merged.issues.map((i) => i.detail)).toEqual([
      ...generic('wiki/repo-web.md').map((i) => i.detail),
      "This page says it is a repository page, but it does not have a repository page's name, so Shellie does not read it.",
    ]);
  });

  it('returns the check itself when the brain has none of these pages', () => {
    const c = check([{ page: 'wiki/a.md', record: null, detail: 'x' }]);
    expect(withProjectCheck(c, [], azure)).toBe(c);
  });
});
