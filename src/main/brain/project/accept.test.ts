import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PROJECT_PAGE,
  readRepositoryPage,
  type ProjectFacts,
  type RepositoryFacts,
} from '../../../shared/projectPages';
import { GitClient } from '../../services/GitClient';
import { activityText } from '../../../shared/brainShare';
import { brainActivity } from '../activity';
import { PROJECT_PAGES_MESSAGE } from '../brainCommits';
import { scaffoldBrain } from '../scaffold';
import { saveProjectPages } from './accept';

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
  ...over,
});
const save = (input: unknown) => saveProjectPages(dir, git, 'Acme', input, NOW);

describe('saveProjectPages', () => {
  it('writes the pages and index.md in one commit, and History says the project was described', async () => {
    const before = (await commits()).length;
    const r = await save({
      project,
      repositories: [
        {
          name: 'web',
          summary: 'The shop’s site.',
          facts: facts({
            address: 'git@github.com:acme/web.git',
            callsRepository: ['wiki/shellie-repo-api.md'],
          }),
        },
        { name: 'api', summary: 'The API.', facts: facts() },
      ],
    });
    expect(r).toEqual({
      saved: [
        PROJECT_PAGE,
        'wiki/shellie-repo-api.md',
        'wiki/shellie-repo-web.md',
      ],
      created: 3,
      changed: 0,
      roles: { work: 2, reference: 0, sample: 0 },
    });
    expect(await commits()).toHaveLength(before + 1);
    expect((await commits())[0]).toBe(PROJECT_PAGES_MESSAGE);
    expect(await headFiles()).toEqual([
      'index.md',
      PROJECT_PAGE,
      'wiki/shellie-repo-api.md',
      'wiki/shellie-repo-web.md',
    ]);
    expect(await status()).toBe('');
    const web = readRepositoryPage(await read('wiki/shellie-repo-web.md'));
    expect(web.ok && web.facts.callsRepository).toEqual([
      'wiki/shellie-repo-api.md',
    ]);
    expect(await read('wiki/shellie-repo-api.md')).toContain('# api\n');
    const history = await brainActivity(git, dir, { installId: null });
    expect(history.map(activityText)).toContain('described the project');
  });

  it('keeps what a colleague added to a page since the view was made, and writes only Shellie’s keys', async () => {
    await save({
      repositories: [{ name: 'api', summary: 'The API.', facts: facts() }],
    });
    const page = await read('wiki/shellie-repo-api.md');
    await write(
      'wiki/shellie-repo-api.md',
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
          summary: 'The API.',
          facts: facts({ role: 'reference', defaultBranch: 'develop' }),
        },
      ],
    });
    expect(r).toMatchObject({
      saved: ['wiki/shellie-repo-api.md'],
      created: 0,
      changed: 1,
    });
    const after = await read('wiki/shellie-repo-api.md');
    expect(after).toContain('owner: Bram');
    expect(after).toContain('Ask Bram before changing the schema.');
    expect(after).toContain('role: reference');
    expect(after).toContain('defaultBranch: develop');
  });

  it('names a repository by its address on every computer: the same page for another form of it', async () => {
    await save({
      repositories: [{ name: 'api', summary: 'The API.', facts: facts() }],
    });
    const r = await save({
      repositories: [
        {
          name: 'API',
          summary: 'The API.',
          facts: facts({
            address: 'git@github.com:Acme/api.git',
            role: 'sample',
          }),
        },
      ],
    });
    expect(r.saved).toEqual(['wiki/shellie-repo-api.md']);
    expect(await read('wiki/shellie-repo-api.md')).toContain('role: sample');
  });

  it('makes no commit when nothing changed', async () => {
    const input = {
      repositories: [{ name: 'api', summary: 'The API.', facts: facts() }],
    };
    await save(input);
    const n = (await commits()).length;
    expect((await save(input)).saved).toEqual([]);
    expect(await commits()).toHaveLength(n);
  });

  describe('refuses, with nothing written', () => {
    const refused = async (input: unknown, message: string | RegExp) => {
      const n = (await commits()).length;
      await expect(save(input)).rejects.toThrow(message);
      expect(await commits()).toHaveLength(n);
      expect(await exists(PROJECT_PAGE)).toBe(false);
      expect(await exists('wiki/shellie-repo-api.md')).toBe(false);
      expect(await status()).toBe('');
    };

    it('a role not chosen', () =>
      refused(
        {
          project,
          repositories: [
            { name: 'api', summary: '', facts: facts({ role: null }) },
          ],
        },
        'Choose a role for api: work, reference or sample.',
      ));

    it('an address with credentials, without repeating them', async () => {
      const n = (await commits()).length;
      const e = await save({
        project,
        repositories: [
          {
            name: 'api',
            summary: '',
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
          project,
          repositories: [
            {
              name: 'api',
              summary: '',
              facts: facts({
                dependsOnRepository: ['wiki/shellie-repo-db.md'],
              }),
            },
          ],
        },
        'api names wiki/shellie-repo-db.md in dependsOnRepository, but the brain has no such page and it is not in this save.',
      ));

    it('the same repository twice', () =>
      refused(
        {
          repositories: [
            { name: 'api', summary: '', facts: facts() },
            {
              name: 'api2',
              summary: '',
              facts: facts({ address: 'git@github.com:acme/api' }),
            },
          ],
        },
        'api2 is in the save twice.',
      ));

    it('facts that do not fit the form, naming the page', () =>
      refused(
        {
          project,
          repositories: [
            {
              name: 'api',
              summary: '',
              facts: facts({ defaultBranch: 'no branch' }),
            },
          ],
        },
        /^wiki\/shellie-repo-api.md was not saved\. The repository page was not written because .*defaultBranch is not a branch name\./,
      ));

    it('input that is not a save', () =>
      refused({ repositories: 'all' }, 'The pages to save could not be read.'));

    it('a page with a change that is not committed', async () => {
      await save({
        repositories: [{ name: 'api', summary: 'The API.', facts: facts() }],
      });
      await write(
        'wiki/shellie-repo-api.md',
        `${await read('wiki/shellie-repo-api.md')}\nhalf typed\n`,
      );
      await expect(
        save({
          repositories: [
            {
              name: 'api',
              summary: 'The API.',
              facts: facts({ role: 'sample' }),
            },
          ],
        }),
      ).rejects.toThrow('has a change that is not committed');
      expect(await read('wiki/shellie-repo-api.md')).toContain('half typed');
    });
  });
});
