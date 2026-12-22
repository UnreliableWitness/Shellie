import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PROJECT_PAGE,
  readProjectPage,
  readRepositoryPage,
  repositoryPageName,
  writeRepositoryPage,
  type ProjectFacts,
  type RepositoryFacts,
} from '../../../shared/projectPages';
import { GitClient } from '../../services/GitClient';
import { activityText } from '../../../shared/brainShare';
import { brainActivity } from '../activity';
import { PROJECT_PAGES_MESSAGE } from '../brainCommits';
import { scaffoldBrain } from '../scaffold';
import { INDEX_NOT_UPDATED, saveProjectPages } from './accept';
import { projectViewWithFolders, type ProposeDeps } from './propose';

const projectView = async (d: ProposeDeps) =>
  (await projectViewWithFolders(d)).view;
import { remoteIdentity } from '../../../shared/remoteIdentity';

const git = new GitClient();
const NOW = new Date('2026-12-20T12:00:00');
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-project-save-'));
  await scaffoldBrain(git, dir, 'Acme');
  await git.run(dir, ['config', 'user.name', 'Dana']);
  await git.run(dir, ['config', 'user.email', 'dana@example.com']);
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const read = (rel: string) => fs.readFile(path.join(dir, rel), 'utf8');
const write = async (rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await fs.writeFile(path.join(dir, rel), text);
};
const exists = (rel: string) =>
  fs.access(path.join(dir, rel)).then(
    () => true,
    () => false,
  );
const commitAll = async (message: string) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
const commits = async () =>
  (await git.run(dir, ['log', '--format=%s'])).trim().split('\n');
const headFiles = async () =>
  (await git.run(dir, ['show', '--name-only', '--format=', 'HEAD']))
    .split('\n')
    .filter(Boolean)
    .sort();
const status = async () =>
  (await git.run(dir, ['status', '--porcelain'])).trim();

const project: ProjectFacts = {
  name: 'Shop',
  tracker: { kind: 'github', owner: 'acme', board: 3 },
  signIns: ['GitHub acme'],
  bots: [],
};
const facts = (over: Partial<RepositoryFacts> = {}): RepositoryFacts => ({
  address: 'https://github.com/acme/api.git',
  role: 'work',
  defaultBranch: 'main',
  needs: [],
  callsRepository: [],
  dependsOnRepository: [],
  usesRepositoryAsReference: [],
  showsHowToUseRepository: [],
  settings: null,
  ...over,
});
/** The page of an address in a brain with no other repository pages. */
const pageOf = (address: string) =>
  repositoryPageName(remoteIdentity(address)!, new Map());
const API = pageOf('https://github.com/acme/api');
const WEB = pageOf('https://github.com/acme/web');

type Item = {
  name: string;
  facts: RepositoryFacts;
  base?: RepositoryFacts | null;
  path?: string;
  summary?: string;
  summaryBase?: string | null;
};
/** A save item as the view sends it: the path the view showed, the facts it showed as `base` (none: a proposal). */
const item = (i: Item) => ({
  summary: '',
  base: null,
  path: pageOf(i.facts.address),
  // By default the person left the summary as the view showed it: unchanged against a page that was there.
  summaryBase: i.base ? (i.summary ?? '') : null,
  ...i,
});
const save = (input: {
  project?: { facts: ProjectFacts; base: ProjectFacts | null };
  repositories: Item[] | unknown;
}) =>
  saveProjectPages(
    dir,
    git,
    'Acme',
    {
      ...input,
      repositories: Array.isArray(input.repositories)
        ? (input.repositories as Item[]).map(item)
        : input.repositories,
    },
    NOW,
  );
const staged = async () =>
  (await git.run(dir, ['diff', '--cached', '--name-only'])).trim();

describe('saveProjectPages', () => {
  it('writes the pages and index.md in one commit, and History says the project was described', async () => {
    const before = (await commits()).length;
    const r = await save({
      project: { facts: project, base: null },
      repositories: [
        {
          name: 'web',
          summary: 'The shop’s site.',
          facts: facts({
            address: 'git@github.com:acme/web.git',
            callsRepository: [API],
          }),
        },
        { name: 'api', summary: 'The API.', facts: facts() },
      ],
    });
    expect(r).toEqual({
      saved: [PROJECT_PAGE, API, WEB],
      note: null,
      created: 3,
      changed: 0,
      roles: { work: 2, reference: 0, sample: 0 },
    });
    expect(await commits()).toHaveLength(before + 1);
    expect((await commits())[0]).toBe(PROJECT_PAGES_MESSAGE);
    expect(await headFiles()).toEqual(
      ['index.md', PROJECT_PAGE, API, WEB].sort(),
    );
    expect(await status()).toBe('');
    const web = readRepositoryPage(await read(WEB));
    expect(web.ok && web.facts.callsRepository).toEqual([API]);
    expect(await read(API)).toContain('# api\n');
    const history = await brainActivity(git, dir, { installId: null });
    expect(history.map(activityText)).toContain('described the project');
  });

  it('keeps what a colleague added to a page since the view was made, and writes only Shellie’s keys', async () => {
    await save({ repositories: [{ name: 'api', facts: facts() }] });
    const page = await read(API);
    await write(
      API,
      page
        .replace(
          'type: shellieRepository\n',
          'type: shellieRepository\nowner: Bram\n',
        )
        .concat('\nAsk Bram before changing the schema.\n'),
    );
    await commitAll('Edited outside a capture');
    const r = await save({
      repositories: [
        {
          name: 'api',
          base: facts(),
          facts: facts({ role: 'reference', defaultBranch: 'develop' }),
        },
      ],
    });
    expect(r).toMatchObject({ saved: [API], created: 0, changed: 1 });
    const after = await read(API);
    expect(after).toContain('owner: Bram');
    expect(after).toContain('Ask Bram before changing the schema.');
    expect(after).toContain('role: reference');
    expect(after).toContain('defaultBranch: develop');
  });

  describe('the summary, merged like a field', () => {
    const SUMMARY = /^summary: (.*)$/m;
    const summaryNow = async () => SUMMARY.exec(await read(API))?.[1];
    /** The page with summary "The API."; then a colleague changes it to "The shop API.". */
    const colleagueSummary = async () => {
      await save({
        repositories: [{ name: 'api', summary: 'The API.', facts: facts() }],
      });
      await save({
        repositories: [
          {
            name: 'api',
            base: facts(),
            facts: facts(),
            summary: 'The shop API.',
            summaryBase: 'The API.',
          },
        ],
      });
    };

    it('keeps a colleague’s summary when the person did not change it', async () => {
      await colleagueSummary();
      await save({
        repositories: [
          {
            name: 'api',
            base: facts(),
            facts: facts({ role: 'sample' }),
            summary: 'The API.',
            summaryBase: 'The API.',
          },
        ],
      });
      expect(await summaryNow()).toBe('The shop API.');
      expect(await read(API)).toContain('role: sample');
    });

    it('writes the person’s summary when only they changed it', async () => {
      await save({
        repositories: [{ name: 'api', summary: 'The API.', facts: facts() }],
      });
      await save({
        repositories: [
          {
            name: 'api',
            base: facts(),
            facts: facts(),
            summary: 'Orders and payments.',
            summaryBase: 'The API.',
          },
        ],
      });
      expect(await summaryNow()).toBe('Orders and payments.');
    });

    it('refuses when both changed it to different texts, naming the repository and description', async () => {
      await colleagueSummary();
      const n = (await commits()).length;
      await expect(
        save({
          repositories: [
            {
              name: 'api',
              base: facts(),
              facts: facts(),
              summary: 'Orders and payments.',
              summaryBase: 'The API.',
            },
          ],
        }),
      ).rejects.toThrow(
        '"What api is for" changed while you were editing. Choose Load their version, keep my changes.',
      );
      expect(await commits()).toHaveLength(n);
      expect(await summaryNow()).toBe('The shop API.');
    });
  });

  describe('a colleague’s change to a field since the view', () => {
    /** The page as the person's view showed it; then a colleague's commit changes it. */
    const colleagueChanges = async (change: Partial<RepositoryFacts>) => {
      await save({ repositories: [{ name: 'api', facts: facts() }] });
      const was = await read(API);
      const r = readRepositoryPage(was);
      if (!r.ok) throw new Error('unreadable');
      await saveProjectPages(
        dir,
        git,
        'Acme',
        {
          repositories: [
            item({
              name: 'api',
              base: facts(),
              facts: { ...facts(), ...change },
            }),
          ],
        },
        NOW,
      );
    };

    it('stays when the person changed another field', async () => {
      await colleagueChanges({ role: 'reference', callsRepository: [] });
      await save({
        repositories: [
          {
            name: 'api',
            base: facts(),
            facts: facts({ defaultBranch: 'develop' }),
          },
        ],
      });
      const r = readRepositoryPage(await read(API));
      expect(r.ok && r.facts).toMatchObject({
        role: 'reference',
        defaultBranch: 'develop',
      });
    });

    it('refuses the save when the person changed the same field to another value, nothing written', async () => {
      await colleagueChanges({ role: 'reference' });
      const n = (await commits()).length;
      const was = await read(API);
      await expect(
        save({
          repositories: [
            { name: 'api', base: facts(), facts: facts({ role: 'sample' }) },
          ],
        }),
      ).rejects.toThrow(
        "api's what we do with it changed while you were editing. Choose Load their version, keep my changes.",
      );
      expect(await commits()).toHaveLength(n);
      expect(await read(API)).toBe(was);
    });

    it('is no clash when both made the same change, and lists compare as sets', async () => {
      await save({
        repositories: [
          {
            name: 'web',
            facts: facts({ address: 'https://github.com/acme/web' }),
          },
          {
            name: 'db',
            facts: facts({ address: 'https://github.com/acme/db' }),
          },
        ],
      });
      const DB = pageOf('https://github.com/acme/db');
      await colleagueChanges({ role: 'sample', callsRepository: [WEB, DB] });
      await save({
        repositories: [
          {
            name: 'api',
            base: facts(),
            facts: facts({
              role: 'sample',
              callsRepository: [DB, WEB],
              defaultBranch: 'develop',
            }),
          },
        ],
      });
      const r = readRepositoryPage(await read(API));
      expect(r.ok && r.facts).toMatchObject({
        role: 'sample',
        defaultBranch: 'develop',
      });
    });

    it('refuses a proposal whose page a colleague saved meanwhile with other facts', async () => {
      await colleagueChanges({});
      await expect(
        save({
          repositories: [{ name: 'api', facts: facts({ role: 'reference' }) }],
        }),
      ).rejects.toThrow(
        "api's what we do with it changed while you were editing. Choose Load their version, keep my changes.",
      );
    });

    it('refuses a page that was removed meanwhile', async () => {
      await save({ repositories: [{ name: 'api', facts: facts() }] });
      await fs.rm(path.join(dir, API));
      await commitAll('Edited outside a capture');
      await expect(
        save({
          repositories: [
            { name: 'api', base: facts(), facts: facts({ role: 'sample' }) },
          ],
        }),
      ).rejects.toThrow(
        "api's page was removed while you were editing. Choose Load their version, keep my changes.",
      );
    });

    it('lists with the same item twice equal the list with it once', async () => {
      await save({
        repositories: [
          {
            name: 'web',
            facts: facts({ address: 'https://github.com/acme/web' }),
          },
        ],
      });
      await colleagueChanges({ callsRepository: [WEB] });
      await save({
        repositories: [
          {
            name: 'api',
            base: facts(),
            facts: facts({ callsRepository: [WEB, WEB], role: 'sample' }),
          },
        ],
      });
      const r = readRepositoryPage(await read(API));
      expect(r.ok && r.facts.role).toBe('sample');
    });

    it('counts roles as written, with a colleague’s role kept', async () => {
      await colleagueChanges({ role: 'reference' });
      const r = await save({
        repositories: [
          {
            name: 'api',
            base: facts(),
            facts: facts({ defaultBranch: 'develop' }),
          },
        ],
      });
      expect(r.roles).toEqual({ work: 0, reference: 1, sample: 0 });
    });

    it('works for the project page too: a value both changed is refused', async () => {
      await save({ project: { facts: project, base: null }, repositories: [] });
      await save({
        project: {
          facts: {
            ...project,
            tracker: { kind: 'github', owner: 'acme', board: 4 },
          },
          base: project,
        },
        repositories: [],
      });
      await expect(
        save({
          project: {
            facts: {
              ...project,
              tracker: { kind: 'github', owner: 'acme', board: 5 },
            },
            base: project,
          },
          repositories: [],
        }),
      ).rejects.toThrow(
        "The project's tracker changed while you were editing. Choose Load their version, keep my changes.",
      );
    });

    it('keeps the bots and sign-ins two people added, and what one removed stays removed', async () => {
      const both = {
        ...project,
        signIns: ['GitHub acme', 'npm'],
        bots: ['triage', 'keeper'],
      };
      await save({ project: { facts: both, base: null }, repositories: [] });
      // A colleague adds Scope guard and removes npm.
      await save({
        project: {
          facts: {
            ...both,
            signIns: ['GitHub acme'],
            bots: ['triage', 'keeper', 'scope-guard'],
          },
          base: both,
        },
        repositories: [],
      });
      // The person, from the view before that, adds a bot and a sign-in and removes the Brain keeper.
      await save({
        project: {
          facts: {
            ...both,
            signIns: ['GitHub acme', 'npm', 'Azure DevOps contoso'],
            bots: ['triage', 'ci-fixer'],
          },
          base: both,
        },
        repositories: [],
      });
      const page = await read(PROJECT_PAGE);
      const r = readProjectPage(page);
      expect(r.ok && r.facts.bots).toEqual([
        'triage',
        'scope-guard',
        'ci-fixer',
      ]);
      expect(r.ok && r.facts.signIns).toEqual([
        'GitHub acme',
        'Azure DevOps contoso',
      ]);
    });

    it('a sign-in both added once, case ignored as the card does, in the spelling that came first', async () => {
      await save({ project: { facts: project, base: null }, repositories: [] });
      await save({
        project: {
          facts: { ...project, signIns: [...project.signIns, 'npm Registry'] },
          base: project,
        },
        repositories: [],
      });
      await save({
        project: {
          facts: {
            ...project,
            signIns: [...project.signIns, 'NPM registry', 'Vault'],
            bots: [...project.bots, 'triage'],
          },
          base: project,
        },
        repositories: [],
      });
      const r = readProjectPage(await read(PROJECT_PAGE));
      expect(r.ok && r.facts.signIns).toEqual([
        ...project.signIns,
        'npm Registry',
        'Vault',
      ]);
    });

    it('a proposal saved after a colleague’s page arrived keeps both people’s sign-ins and bots', async () => {
      // A colleague's page arrives while the person looks at a proposal (no page when they looked).
      await save({
        project: {
          facts: { ...project, signIns: ['npm'], bots: ['keeper'] },
          base: null,
        },
        repositories: [],
      });
      await save({
        project: {
          facts: { ...project, signIns: ['Vault'], bots: ['triage'] },
          base: null,
        },
        repositories: [],
      });
      const r = readProjectPage(await read(PROJECT_PAGE));
      expect(r.ok && r.facts.signIns).toEqual(['npm', 'Vault']);
      expect(r.ok && r.facts.bots).toEqual(['keeper', 'triage']);
    });

    it('refuses a sign-in that looks like a token, with nothing written', async () => {
      await save({ project: { facts: project, base: null }, repositories: [] });
      const was = await read(PROJECT_PAGE);
      await expect(
        save({
          project: {
            facts: { ...project, signIns: ['ghp_' + 'a'.repeat(36)] },
            base: project,
          },
          repositories: [],
        }),
      ).rejects.toThrow(/The project was not saved: .*token/);
      expect(await read(PROJECT_PAGE)).toBe(was);
      // A token inside a name is refused too.
      for (const name of ['npm ghp_abc123', 'token: ghp_abc123'])
        await expect(
          save({
            project: {
              facts: { ...project, signIns: [name] },
              base: project,
            },
            repositories: [],
          }),
        ).rejects.toThrow(/The project was not saved: .*token/);
      expect(await read(PROJECT_PAGE)).toBe(was);
    });
  });

  it('names a repository by its address on every computer: the same page for another form of it', async () => {
    await save({ repositories: [{ name: 'api', facts: facts() }] });
    const r = await save({
      repositories: [
        {
          name: 'API',
          base: facts(),
          facts: facts({
            address: 'git@github.com:Acme/api.git',
            role: 'sample',
          }),
        },
      ],
    });
    expect(r.saved).toEqual([API]);
    expect(await read(API)).toContain('role: sample');
  });

  it('saves a page that is not at the name its address would get, at the path it has', async () => {
    const LEGACY = 'wiki/shellie-repo-legacy.md';
    await write(
      LEGACY,
      writeRepositoryPage('api', facts(), {
        summary: 'The API.',
        body: '# api\n',
        today: '2026-12-20',
      }),
    );
    await commitAll('Edited outside a capture');
    const r = await save({
      repositories: [
        {
          name: 'api',
          path: LEGACY,
          base: facts(),
          facts: facts({ role: 'sample' }),
        },
      ],
    });
    expect(r.saved).toEqual([LEGACY]);
    expect(await exists(API)).toBe(false);
    expect(await read(LEGACY)).toContain('role: sample');
  });

  describe('two repositories with one path on two hosts', () => {
    const GITHUB = 'https://github.com/acme/api.git';
    const GITLAB = 'https://gitlab.com/acme/api.git';
    // As the view names them together: GitHub's identity first takes the plain name, GitLab's gets the hashed one.
    const viewTaken = new Map([[API, remoteIdentity(GITHUB)!]]);
    const GITLAB_PATH = repositoryPageName(remoteIdentity(GITLAB)!, viewTaken);

    it('saves the second card alone at the path the view showed, with the other one left out', async () => {
      expect(GITLAB_PATH).not.toBe(API);
      const r = await save({
        repositories: [
          { name: 'api', path: GITLAB_PATH, facts: facts({ address: GITLAB }) },
        ],
      });
      expect(r.saved).toEqual([GITLAB_PATH]);
      expect(await exists(API)).toBe(false);
      // The other card saves later at its own name.
      const s2 = await save({
        repositories: [{ name: 'api', facts: facts({ address: GITHUB }) }],
      });
      expect(s2.saved).toEqual([API]);
    });

    it('saves either card at the plain name when it is free, as a view with one of them names it', async () => {
      const r = await save({
        repositories: [
          { name: 'api', path: API, facts: facts({ address: GITLAB }) },
        ],
      });
      expect(r.saved).toEqual([API]);
    });

    it('still refuses a path that now belongs to the other repository', async () => {
      await save({
        repositories: [{ name: 'api', facts: facts({ address: GITHUB }) }],
      });
      await expect(
        save({
          repositories: [
            { name: 'api', path: API, facts: facts({ address: GITLAB }) },
          ],
        }),
      ).rejects.toThrow(/Choose Load their version, keep my changes\.$/);
    });
  });

  it('says another page is for the repository when two pages hold it, and never to open it again', async () => {
    const OTHER = 'wiki/shellie-repo-api-copy.md';
    for (const rel of [API, OTHER])
      await write(
        rel,
        writeRepositoryPage('api', facts(), {
          summary: 'The API.',
          body: '# api\n',
          today: '2026-12-20',
        }),
      );
    await commitAll('Edited outside a capture');
    for (const rel of [API, OTHER])
      await expect(
        save({
          repositories: [
            {
              name: 'api',
              path: rel,
              base: facts(),
              facts: facts({ role: 'sample' }),
            },
          ],
        }),
      ).rejects.toThrow(
        /^Another page is for this repository\. Keep one of them first\.$/,
      );
  });

  describe('a page broken by hand at the name two repositories share (one path on two hosts)', () => {
    const GITHUB = 'https://github.com/acme/api.git';
    const GITLAB = 'https://gitlab.com/acme/api.git';
    const BROKEN =
      '---\ntype: shellieRepository\ntitle: api\naddress: not an address\n---\n\n# api\n';
    /** The view with both clones on this computer, as the Project view reads it. */
    const view = () =>
      projectView({
        dir,
        brain: { project: 'Shop', templatesVersion: 20 },
        connection: null,
        repos: [
          {
            id: 'gh',
            name: 'api',
            path: '/code/gh',
            baseBranch: 'main',
            discovered: false,
          },
          {
            id: 'gl',
            name: 'api',
            path: '/code/gl',
            baseBranch: 'main',
            discovered: false,
          },
        ],
        bots: [],
        remoteUrl: async (p) => (p === '/code/gh' ? GITHUB : GITLAB),
      });
    /** Saves the view's card for an address, as the card sends it. */
    const saveCard = async (address: string) => {
      const id = remoteIdentity(address)!;
      const card = (await view()).repositories.find(
        (r) =>
          (r.facts && remoteIdentity(r.facts.address) === id) ||
          (r.state === 'broken' && id === remoteIdentity(GITHUB)),
      )!;
      return save({
        repositories: [
          { name: 'api', path: card.path, facts: facts({ address }) },
        ],
      });
    };

    it('gives the broken page to one repository the same way every time; each card saves, in either order', async () => {
      for (const order of [
        [GITHUB, GITLAB],
        [GITLAB, GITHUB],
      ]) {
        await write(API, BROKEN);
        await commitAll('Edited outside a capture');
        const v = await view();
        // GitHub's identity has the plain name first: it claims the broken page; GitLab is proposed at its own name.
        expect(v.repositories.map((r) => [r.path, r.state])).toEqual(
          expect.arrayContaining([[API, 'broken']]),
        );
        expect(v.repositories).toHaveLength(2);
        for (const address of order) await saveCard(address);
        const after = await view();
        expect(after.repositories.map((r) => r.state)).toEqual([
          'there',
          'there',
        ]);
        expect(
          remoteIdentity(
            after.repositories.find((r) => r.path === API)!.facts!.address,
          ),
        ).toBe(remoteIdentity(GITHUB));
        // Clean for the next order.
        for (const r of after.repositories) await fs.rm(path.join(dir, r.path));
        await commitAll('Removed');
      }
    });

    it('a good page at the hashed name beside a broken page at the plain name: the good page always saves', async () => {
      const hashed = repositoryPageName(
        remoteIdentity(GITHUB)!,
        new Map([[API, '']]),
      );
      await write(API, BROKEN);
      await write(
        hashed,
        writeRepositoryPage('api', facts({ address: GITHUB }), {
          summary: 'The API.',
          body: '# api\n',
          today: '2026-12-20',
        }),
      );
      await commitAll('Edited outside a capture');
      let base = facts({ address: GITHUB });
      for (const role of ['sample', 'reference'] as const) {
        const next = facts({ address: GITHUB, role });
        const r = await save({
          repositories: [{ name: 'api', path: hashed, base, facts: next }],
        });
        expect(r.saved).toEqual([hashed]);
        base = next;
      }
    });
  });

  it('saves a page broken by hand at its own path when its address could not be read', async () => {
    await write(
      API,
      '---\ntype: shellieRepository\ntitle: api\naddress: not an address\n---\n\n# api\n\nMy notes.\n',
    );
    await commitAll('Edited outside a capture');
    const r = await save({
      repositories: [{ name: 'api', path: API, facts: facts() }],
    });
    expect(r.saved).toEqual([API]);
    expect(readRepositoryPage(await read(API)).ok).toBe(true);
    expect(await read(API)).toContain('My notes.');
  });

  it('says so when index.md has a change that is not committed, and saves', async () => {
    await write('index.md', `${await read('index.md')}\nmy note\n`);
    const r = await save({ repositories: [{ name: 'api', facts: facts() }] });
    expect(r.saved).toEqual([API]);
    expect(r.note).toBe(INDEX_NOT_UPDATED);
    expect(await read('index.md')).toContain('my note');
    expect(await headFiles()).toEqual([API]);
  });

  it('makes no commit when nothing changed', async () => {
    await save({
      repositories: [{ name: 'api', summary: 'The API.', facts: facts() }],
    });
    const n = (await commits()).length;
    const again = await save({
      repositories: [
        { name: 'api', summary: 'The API.', base: facts(), facts: facts() },
      ],
    });
    expect(again.saved).toEqual([]);
    expect(await commits()).toHaveLength(n);
  });

  describe('when the commit itself fails', () => {
    const failingHook = async (script: string) => {
      const hook = path.join(dir, '.git', 'hooks', 'pre-commit');
      await fs.mkdir(path.dirname(hook), { recursive: true });
      await fs.writeFile(hook, `#!/bin/sh\n${script}\nexit 1\n`, {
        mode: 0o755,
      });
    };

    it('leaves nothing written or staged', async () => {
      const indexWas = await read('index.md');
      await failingHook('');
      await expect(
        save({
          project: { facts: project, base: null },
          repositories: [{ name: 'api', facts: facts() }],
        }),
      ).rejects.toThrow();
      expect(await exists(PROJECT_PAGE)).toBe(false);
      expect(await exists(API)).toBe(false);
      expect(await read('index.md')).toBe(indexWas);
      expect(await staged()).toBe('');
      expect(await status()).toBe('');
    });

    it('says why the commit failed, and still unstages, when putting back throws too', async () => {
      // The hook leaves the wiki folder unwritable: the new page cannot be removed again.
      await failingHook('chmod a-w wiki');
      try {
        await expect(
          save({ repositories: [{ name: 'api', facts: facts() }] }),
        ).rejects.toThrow(/pre-commit|exit|hook|failed/i);
        expect(await staged()).toBe('');
      } finally {
        await fs.chmod(path.join(dir, 'wiki'), 0o755);
      }
    });
  });

  describe('refuses, with nothing written', () => {
    const refused = async (
      input: Parameters<typeof save>[0],
      message: string | RegExp,
    ) => {
      const n = (await commits()).length;
      await expect(save(input)).rejects.toThrow(message);
      expect(await commits()).toHaveLength(n);
      expect(await exists(PROJECT_PAGE)).toBe(false);
      expect(await exists(API)).toBe(false);
      expect(await status()).toBe('');
    };

    it('a role not chosen', () =>
      refused(
        {
          project: { facts: project, base: null },
          repositories: [{ name: 'api', facts: facts({ role: null }) }],
        },
        'Choose what we do with api: we work on it, we only look things up in it, or it is an example.',
      ));

    it('an address with credentials, without repeating them', async () => {
      const n = (await commits()).length;
      const e = await save({
        project: { facts: project, base: null },
        repositories: [
          {
            name: 'api',
            path: API,
            facts: facts({
              address: 'https://bob:hunter2@github.com/acme/api.git',
            }),
          },
        ],
      }).catch((x: unknown) => x as Error);
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).toMatch(
        /^The address of api must be written as https:\/\/github.com\/acme\/api.git/,
      );
      expect((e as Error).message).not.toContain('hunter2');
      expect(await commits()).toHaveLength(n);
      expect(await exists(PROJECT_PAGE)).toBe(false);
    });

    it('a relation to a page that is neither there nor in the save', () =>
      refused(
        {
          project: { facts: project, base: null },
          repositories: [
            {
              name: 'api',
              facts: facts({
                dependsOnRepository: ['wiki/shellie-repo-db.md'],
              }),
            },
          ],
        },
        'api\'s "cannot work without" names a part the brain has no page for. Add that part first, or take that line out.',
      ));

    it('a repository the view showed at another path: its relations would point elsewhere', () =>
      refused(
        {
          repositories: [
            { name: 'api', path: 'wiki/shellie-repo-api.md', facts: facts() },
          ],
        },
        "api's page is not where it was when you opened this: the brain or its address changed while you were editing. Choose Load their version, keep my changes.",
      ));

    it('the same repository twice', () =>
      refused(
        {
          repositories: [
            { name: 'api', facts: facts() },
            {
              name: 'api2',
              facts: facts({ address: 'git@github.com:acme/api' }),
            },
          ],
        },
        'api is in the save twice.',
      ));

    it('facts that do not fit the form, naming the page', () =>
      refused(
        {
          project: { facts: project, base: null },
          repositories: [
            { name: 'api', facts: facts({ defaultBranch: 'no branch' }) },
          ],
        },
        'api was not saved: Default branch is not a branch name.',
      ));

    it('an address with a password and no name: the sentence names neither the password nor the address as given', async () => {
      const e = await save({
        repositories: [
          {
            name: '',
            path: API,
            facts: facts({
              address: 'https://bob:hunter2@github.com/acme/api.git',
            }),
          },
        ],
      }).catch((x: unknown) => x as Error);
      expect((e as Error).message).toMatch(
        /^The address of this part must be written as https:\/\/github.com\/acme\/api.git/,
      );
      expect((e as Error).message).not.toContain('hunter2');
      expect((e as Error).message).not.toContain('bob');
    });

    it('no sentence names a key or a page file', async () => {
      for (const input of [
        { repositories: [{ name: 'api', facts: facts({ role: null }) }] },
        {
          repositories: [
            {
              name: 'api',
              facts: facts({ callsRepository: ['wiki/shellie-repo-x.md'] }),
            },
          ],
        },
        {
          repositories: [
            { name: 'api', facts: facts({ defaultBranch: '..' }) },
          ],
        },
        { repositories: [{ name: 'api', path: 'wiki/x.md', facts: facts() }] },
      ]) {
        const e = (await save(input).catch((x: unknown) => x)) as Error;
        expect(e.message).not.toMatch(
          /wiki\/|\.md|Repository\b|defaultBranch|callsRepository|shellie/,
        );
      }
    });

    it('input that is not a save', () =>
      refused({ repositories: 'all' }, 'The pages to save could not be read.'));

    it('a page with a change that is not committed', async () => {
      await save({
        repositories: [{ name: 'api', summary: 'The API.', facts: facts() }],
      });
      await write(API, `${await read(API)}\nhalf typed\n`);
      await expect(
        save({
          repositories: [
            {
              name: 'api',
              summary: 'The API.',
              base: facts(),
              facts: facts({ role: 'sample' }),
            },
          ],
        }),
      ).rejects.toThrow('has a change that is not committed');
      expect(await read(API)).toContain('half typed');
    });
  });
});

describe('saveProjectPages with the settings', () => {
  const settingsOf = async () => {
    const r = readRepositoryPage(await read(API));
    if (!r.ok) throw new Error('page not read');
    return r.facts.settings;
  };
  const start = {
    setupCommands: ['npm ci', 'make'],
    runCommands: { dev: 'npm run dev' },
    copyFiles: ['.env'],
  };
  beforeEach(async () => {
    await save({
      repositories: [{ name: 'api', facts: facts({ settings: start }) }],
    });
  });
  const saveSettings = (
    base: RepositoryFacts['settings'],
    next: RepositoryFacts['settings'],
  ) =>
    save({
      repositories: [
        {
          name: 'api',
          base: facts({ settings: base }),
          facts: facts({ settings: next }),
        },
      ],
    });

  it('two saves from one view merge per field', async () => {
    // Dana changes the setup; Ilse, from the same view, the copy list.
    await saveSettings(start, { ...start, setupCommands: ['pnpm i'] });
    await saveSettings(start, { ...start, copyFiles: ['.env', '.env.local'] });
    expect(await settingsOf()).toEqual({
      ...start,
      setupCommands: ['pnpm i'],
      copyFiles: ['.env', '.env.local'],
    });
  });

  it('run commands merge per run name', async () => {
    await saveSettings(start, {
      ...start,
      runCommands: { dev: 'npm run dev', test: 'npm test' },
    });
    await saveSettings(start, {
      ...start,
      runCommands: { dev: 'npm run dev', lint: 'npm run lint' },
    });
    expect((await settingsOf())?.runCommands).toEqual({
      dev: 'npm run dev',
      test: 'npm test',
      lint: 'npm run lint',
    });
    // One removes a run, the other changes another: both stand.
    const now = (await settingsOf())!;
    await saveSettings(now, {
      ...now,
      runCommands: { dev: 'npm run dev', test: 'npm test' },
    });
    await saveSettings(now, {
      ...now,
      runCommands: { ...now.runCommands, dev: 'vite' },
    });
    expect((await settingsOf())?.runCommands).toEqual({
      dev: 'vite',
      test: 'npm test',
    });
  });

  it('a real clash refuses with the sentence of any field', async () => {
    await saveSettings(start, { ...start, setupCommands: ['pnpm i'] });
    await expect(
      saveSettings(start, { ...start, setupCommands: ['yarn'] }),
    ).rejects.toThrow(
      "api's setup commands changed while you were editing. Choose Load their version, keep my changes.",
    );
    await saveSettings(start, {
      ...start,
      runCommands: { dev: 'vite' },
    });
    await expect(
      saveSettings(start, { ...start, runCommands: { dev: 'next dev' } }),
    ).rejects.toThrow("api's run commands changed while you were editing.");
    expect(await settingsOf()).toEqual({
      ...start,
      setupCommands: ['pnpm i'],
      runCommands: { dev: 'vite' },
    });
  });

  it('the order of commands counts: a reordered setup is a change', async () => {
    await saveSettings(start, { ...start, setupCommands: ['make', 'npm ci'] });
    expect((await settingsOf())?.setupCommands).toEqual(['make', 'npm ci']);
    await expect(
      saveSettings(start, { ...start, setupCommands: ['npm ci'] }),
    ).rejects.toThrow("api's setup commands changed while you were editing.");
  });

  it('a save that does not touch the settings keeps a colleague’s', async () => {
    await saveSettings(start, { ...start, agentPackages: false });
    // An older view of the card: changes the role, sends the settings it saw.
    await save({
      repositories: [
        {
          name: 'api',
          base: facts({ settings: start }),
          facts: facts({ settings: start, role: 'reference' }),
        },
      ],
    });
    expect(await settingsOf()).toEqual({ ...start, agentPackages: false });
  });

  it('clearing every field removes the settings', async () => {
    await saveSettings(start, null);
    expect(await settingsOf()).toBeNull();
  });
});

describe('saveProjectPages with the agent’s suggestions', () => {
  const suggested = (repositories: string[]) => ({
    format: 1,
    at: '2026-12-01T10:00:00.000Z',
    repositories: repositories.map((repository) => ({
      repository,
      read: true,
      role: null,
      summary: { value: 'Suggested.', reason: 'Its README.' },
      needs: [],
      relations: [],
    })),
  });
  const API_ID = 'github.com/acme/api';
  const WEB_ID = 'github.com/acme/web';
  const FILE = 'brain/project-relations.json';
  const withFile = async (repositories: string[]) => {
    await write(FILE, JSON.stringify(suggested(repositories)));
    await commitAll('Brain: project relations suggested');
  };
  const saveApi = (used: string[], at = '2026-12-01T10:00:00.000Z') =>
    saveProjectPages(
      dir,
      git,
      'Acme',
      {
        repositories: [
          item({ name: 'api', summary: 'Suggested.', facts: facts() }),
        ],
        suggestions: { at, used },
      },
      NOW,
    );

  it('takes the card’s suggestions out of the file in the save’s own commit; another card’s stay', async () => {
    await withFile([API_ID, WEB_ID]);
    await saveApi([API_ID]);
    expect((await commits())[0]).toBe(PROJECT_PAGES_MESSAGE);
    expect(await headFiles()).toEqual(['index.md', API, FILE].sort());
    const left = JSON.parse(await read(FILE)) as {
      repositories: { repository: string }[];
    };
    expect(left.repositories.map((r) => r.repository)).toEqual([WEB_ID]);
    expect(await status()).toBe('');
  });

  it('removes the file with the last suggestion, in the same commit', async () => {
    await withFile([API_ID]);
    await saveApi([API_ID]);
    expect(await exists(FILE)).toBe(false);
    expect(
      (
        await git.run(dir, ['show', '--name-status', '--format=', 'HEAD'])
      ).trim(),
    ).toContain(`D\t${FILE}`);
    expect(await status()).toBe('');
  });

  it('leaves a newer pass’s file alone', async () => {
    await withFile([API_ID]);
    await saveApi([API_ID], '2026-01-01T00:00:00.000Z');
    expect(await exists(FILE)).toBe(true);
    expect(await headFiles()).not.toContain(FILE);
  });

  it('a refused save leaves the file as it was', async () => {
    await withFile([API_ID]);
    const before = await read(FILE);
    await expect(
      saveProjectPages(
        dir,
        git,
        'Acme',
        {
          repositories: [item({ name: 'api', facts: facts({ role: null }) })],
          suggestions: { at: '2026-12-01T10:00:00.000Z', used: [API_ID] },
        },
        NOW,
      ),
    ).rejects.toThrow('Choose what we do with');
    expect(await read(FILE)).toBe(before);
    expect(await status()).toBe('');
  });
});
