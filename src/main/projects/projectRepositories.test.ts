import { describe, expect, it } from 'vitest';
import {
  type RepositoryRole,
  writeRepositoryPage,
} from '../../shared/projectPages';
import type { Connection, Repo } from '../../shared/types';
import type { ShelliePages } from '../brain/project/pages';
import { repositoriesListed, repositoriesOf } from './projectRepositories';

const page = (name: string, role: RepositoryRole) =>
  [
    `wiki/shellie-repo-${name}.md`,
    writeRepositoryPage(
      name,
      {
        address: `https://github.com/acme/${name}.git`,
        role,
        defaultBranch: 'main',
        needs: [],
        callsRepository: [],
        dependsOnRepository: [],
        usesRepositoryAsReference: [],
        showsHowToUseRepository: [],
        settings: null,
      },
      { summary: name, body: '', today: '2027-01-01' },
    ),
  ] as const;

const pages = (...list: (readonly [string, string])[]): ShelliePages => ({
  project: null,
  repositories: new Map(list),
});

const c = (repository?: string) =>
  ({
    id: 'c1',
    organizationUrl: 'https://github.com/acme',
    project: 'Shop',
    github: {
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      ...(repository && { repository }),
    },
  }) as Connection;

/** Linked here: web to this project, other to another one, and a folder whose remote cannot be read. */
const repos = [
  { id: 'r1', path: '/web', connectionId: 'c1' },
  { id: 'r2', path: '/other', connectionId: 'c2' },
  { id: 'r3', path: '/broken', connectionId: 'c1' },
] as Repo[];
const d = (read: () => Promise<ShelliePages | null>) => ({
  pages: read,
  repos: () => repos,
  remoteUrl: async (folder: string) => {
    if (folder === '/broken') throw new Error('broken');
    return `git@github.com:Acme${folder}.git`;
  },
});

describe('repositoriesOf', () => {
  it('is what the brain says is worked on, not what is there to read or copy', async () => {
    const read = async () =>
      pages(
        page('api', 'work'),
        page('docs', 'reference'),
        page('kit', 'sample'),
      );
    expect(await repositoriesOf(d(read), c())).toEqual(['github.com/acme/api']);
  });

  it('adds the repository the project began with, unless the brain only reads it', async () => {
    const read = async () =>
      pages(page('api', 'work'), page('docs', 'reference'));
    expect(await repositoriesOf(d(read), c('Web'))).toEqual([
      'github.com/acme/api',
      'github.com/acme/web',
    ]);
    expect(await repositoriesOf(d(read), c('docs'))).toEqual([
      'github.com/acme/api',
    ]);
  });

  it('is what is linked here without a brain, or with one that cannot be read', async () => {
    const unread: (() => Promise<ShelliePages | null>)[] = [
      async () => null,
      async () => ({ ...pages(), folderUnread: true }),
      // A brain that does not say anything of repositories yet.
      async () => pages(),
      async () => {
        throw new Error('gone');
      },
    ];
    for (const read of unread)
      expect(await repositoriesOf(d(read), c('api'))).toEqual([
        'github.com/acme/web',
        'github.com/acme/api',
      ]);
  });
});

describe('repositoriesListed', () => {
  it('is what the brain or the project itself names, never what is only linked here', async () => {
    const none = { pages: async () => null };
    expect(await repositoriesListed(none, c())).toEqual([]);
    expect(await repositoriesListed(none, c('web'))).toEqual([
      'github.com/acme/web',
    ]);
    const started = c('web');
    started.github!.startsWith = [
      { name: 'web', role: 'work' },
      { name: 'api', role: 'work' },
      { name: 'docs', role: 'reference' },
    ];
    expect(await repositoriesListed(none, started)).toEqual([
      'github.com/acme/web',
      'github.com/acme/api',
    ]);
    const read = async () =>
      pages(page('api', 'work'), page('web', 'reference'));
    expect(await repositoriesListed({ pages: read }, started)).toEqual([
      'github.com/acme/api',
    ]);
  });
});
