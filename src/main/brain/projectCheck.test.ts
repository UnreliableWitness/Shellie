import { describe, expect, it } from 'vitest';
import type { OntologyCheck } from './ontology/validate';
import { parsePage } from './pages';
import {
  isProjectCheckCandidate,
  projectCheck,
  withProjectCheck,
  type ProjectCheckFacts,
} from './projectCheck';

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
        detail: 'name is missing.',
      },
      {
        page: 'wiki/shellie-project.md',
        record: null,
        detail: 'tracker.owner is missing.',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail: 'role must be work, reference or sample.',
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
    expect(issues[0].detail).toMatch(/at name/);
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
          "This is a second project page. A brain has one, and this brain's is wiki/shellie-project.md.",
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
          'This page says it is the project page, but Shellie reads the project page only at wiki/shellie-project.md.',
      },
      {
        page: 'wiki/repo-web.md',
        record: null,
        detail:
          'This page says it is a repository page, but Shellie reads repository pages only at wiki/shellie-repo-<name>.md.',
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
        detail:
          'callsRepository names wiki/shellie-repo-api.md, which is not a repository page.',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail:
          'dependsOnRepository names wiki/shellie-repo-gone.md, but there is no such page.',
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
    expect(projectCheck(pages, none)).toEqual([
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail:
          'This repository page is for the same repository as wiki/shellie-repo-acme-web.md. Keep one of them.',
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

  it("puts the project check's issues in place of the generic ones on Shellie's fields", () => {
    const pages = [
      page(
        'wiki/shellie-repo-web.md',
        front(
          'type: shellieRepository\naddress: https://github.com/acme/web\nrole: boss\ndefaultBranch: main\ncallsRepository: [wiki/x.md]\n',
        ),
      ),
      page('wiki/other.md', front('owner: me\n')),
    ];
    const generic = [
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail:
          'The field "role" is "boss", which is not one of work, reference, sample.',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail:
          'The relation "callsRepository" points at "wiki/x.md", which does not exist.',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        record: null,
        detail:
          'The relation "mentions" points at "wiki/y.md", which does not exist.',
      },
      { page: 'wiki/other.md', record: null, detail: 'Something of its own.' },
    ];
    const merged = withProjectCheck(check(generic), pages, none);
    expect(merged.issues.map((i) => i.detail)).toEqual([
      'The relation "mentions" points at "wiki/y.md", which does not exist.',
      'Something of its own.',
      'role must be work, reference or sample.',
      'Item 1 of callsRepository must be a repository page like wiki/shellie-repo-name.md.',
    ]);
  });

  it('returns the check itself when the brain has none of these pages', () => {
    const c = check([{ page: 'wiki/a.md', record: null, detail: 'x' }]);
    expect(withProjectCheck(c, [], azure)).toBe(c);
  });
});
