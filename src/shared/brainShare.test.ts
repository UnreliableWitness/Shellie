import { describe, expect, it } from 'vitest';
import { BrainSchema, BrainSharingSchema } from './brain';
import {
  alreadyHaveBrain,
  alreadyShared,
  homeLabel,
  isFolderHome,
  isJoinLink,
  isKeeper,
  joinLink,
  parseJoinLink,
  parseRepoJoin,
  parseRepoUrl,
  repoHomeOf,
  repoJoinLink,
  teamsSyncText,
} from './brainShare';

describe('join link', () => {
  it('round-trips an organization url with spaces and ampersands', () => {
    const o = {
      organizationUrl: 'https://dev.azure.com/my org&co',
      project: 'A & B project',
      repositoryId: 'abc-123',
    };
    const link = joinLink(o);
    expect(link.startsWith('shellie://join?')).toBe(true);
    expect(parseJoinLink(link)).toEqual(o);
  });
  it('rejects anything else', () => {
    expect(parseJoinLink('https://x')).toBeNull();
    expect(parseJoinLink('shellie://join?org=http://evil')).toBeNull();
    expect(
      parseJoinLink('shellie://join?org=http%3A%2F%2Fevil&project=p&repo=r'),
    ).toBeNull();
    expect(parseJoinLink('not a url')).toBeNull();
  });
  it('accepts only an Azure DevOps organization', () => {
    const link = (organizationUrl: string) =>
      parseJoinLink(
        joinLink({ organizationUrl, project: 'p', repositoryId: 'r' }),
      );
    expect(link('https://evil.example/x')).toBeNull();
    expect(link('https://dev.azure.com.evil.example/x')).toBeNull();
    expect(link('https://dev.azure.com/')).toBeNull();
    expect(link('https://user:pw@dev.azure.com/x')).toBeNull();
    expect(link('https://dev.azure.com/contoso')).not.toBeNull();
    expect(link('https://contoso.visualstudio.com')).not.toBeNull();
  });
});

describe('BrainSchema.sharing', () => {
  it('is null on an old brain', () => {
    const b = BrainSchema.parse({
      id: 'b',
      name: 'B',
      connectionId: 'c',
      project: 'p',
      path: '/x',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(b.sharing).toBeNull();
  });
});

describe('isKeeper', () => {
  it('compares the keeper install id', () => {
    const origin = {
      format: 1 as const,
      organizationUrl: 'https://dev.azure.com/o',
      project: 'p',
      name: 'n',
      keeper: { installId: 'a', name: 'A' },
      sharedAt: '2026-01-01T00:00:00.000Z',
    };
    expect(isKeeper(origin, 'a')).toBe(true);
    expect(isKeeper(origin, 'b')).toBe(false);
  });
});

describe('a repo address', () => {
  it('reads https, ssh and scp-style addresses', () => {
    expect(parseRepoUrl(' https://github.com/acme/project-brain.git ')).toEqual(
      {
        remoteUrl: 'https://github.com/acme/project-brain.git',
        host: 'github.com',
        owner: 'acme',
        name: 'project-brain',
      },
    );
    expect(parseRepoUrl('git@github.com:acme/brain.git')).toMatchObject({
      host: 'github.com',
      owner: 'acme',
      name: 'brain',
    });
    expect(parseRepoUrl('ssh://git@gitlab.com/a/b/brain')).toMatchObject({
      host: 'gitlab.com',
      owner: 'a/b',
      name: 'brain',
    });
    expect(repoHomeOf(parseRepoUrl('https://github.com/acme/brain')!)).toEqual({
      organizationUrl: 'https://github.com/acme',
      project: 'brain',
    });
  });

  it('refuses anything else', () => {
    for (const bad of [
      '',
      'acme/brain',
      'http://github.com/acme/brain',
      'https://user:secret@github.com/acme/brain',
      'https://token@github.com/acme/brain',
      'https://github.com/acme',
      'https://github.com/acme/brain?x=1',
      '--upload-pack=evil',
      'ext::sh -c evil',
      'file:///tmp/repo',
      '/tmp/repo',
      'https://github.com/acme/brain and more',
    ])
      expect(parseRepoUrl(bad), bad).toBeNull();
  });

  it('round-trips through a join link, and is a join link only in its shellie form', () => {
    const url = 'https://github.com/acme/project-brain.git';
    const link = repoJoinLink(url);
    expect(parseRepoJoin(link)?.remoteUrl).toBe(url);
    expect(parseRepoJoin(url)?.remoteUrl).toBe(url);
    expect(parseRepoJoin('shellie://join?url=file%3A%2F%2F%2Ftmp')).toBeNull();
    expect(parseRepoJoin('shellie://other?url=x')).toBeNull();
    expect(isJoinLink(link)).toBe(true);
    expect(isJoinLink(url)).toBe(false);
    expect(parseJoinLink(link)).toBeNull();
    expect(
      isJoinLink(
        joinLink({
          organizationUrl: 'https://dev.azure.com/o',
          project: 'p',
          repositoryId: 'r',
        }),
      ),
    ).toBe(true);
  });
});

describe('a folder home', () => {
  const base = {
    home: 'folder' as const,
    remoteUrl: '',
    repositoryId: '',
    homeOrganizationUrl: 'https://dev.azure.com/acme',
    homeProject: 'Brains',
    joinedAt: '2026-12-18T09:00:00.000Z',
    lastPullAt: null,
    lastPushAt: null,
    status: 'ok' as const,
    heldFile: null,
  };
  it('parses with its folder facts and their defaults', () => {
    const s = BrainSharingSchema.parse({
      ...base,
      folder: { path: '/t/Shellie brain - X', id: 'b1', installDir: '/t/i' },
    });
    expect(s.folder).toEqual({
      path: '/t/Shellie brain - X',
      id: 'b1',
      installDir: '/t/i',
      waiting: [],
      dirtySince: null,
      dirtyFile: null,
      missing: 0,
      wholeError: null,
      left: 0,
    });
  });
  it.each(['noOneDrive', 'noFolder', 'newer'])('takes status %s', (status) => {
    expect(BrainSharingSchema.parse({ ...base, status }).status).toBe(status);
  });
  it('says what is wrong while it syncs, the worst first', () => {
    const says = (folder: object, over: object = {}) =>
      teamsSyncText(
        BrainSharingSchema.parse({
          ...base,
          ...over,
          folder: { path: '/t/x', id: 'b1', installDir: 'i', ...folder },
        }),
      );
    const warn = (text: string) => ({ text, warn: true });
    const all = { missing: 1, wholeError: 'ENOSPC: /t/x', left: 2 };
    expect(says(all)).toEqual(
      warn('Shared through Teams · some changes are waiting'),
    );
    expect(says({ ...all, missing: 0 })).toEqual(
      warn('Shared through Teams · a full copy could not be written'),
    );
    expect(says({ left: 2 })).toEqual(
      warn('Shared through Teams · 2 lost jobs were not run again'),
    );
    expect(says({ left: 1 })).toEqual(
      warn('Shared through Teams · 1 lost job was not run again'),
    );
    expect(says({})).toEqual({
      text: 'Shared through Teams · up to date',
      warn: false,
    });
    expect(says(all, { status: 'held' })).toBeNull();
  });
  it('is told apart from the git homes', () => {
    const folder = BrainSharingSchema.parse(base);
    const repo = BrainSharingSchema.parse({ ...base, home: 'repo' });
    expect(isFolderHome(folder)).toBe(true);
    expect(isFolderHome(repo)).toBe(false);
    expect(isFolderHome(null)).toBe(false);
    expect(homeLabel(folder)).toBe('Teams');
    expect(homeLabel(repo)).toBe('acme');
  });
});

describe('alreadyShared', () => {
  it('names the project, and the way to join instead', () => {
    expect(alreadyShared('Webshop')).toBe(
      'This channel already has a brain for Webshop, shared by your team. To use it, archive your own brain first (Settings › Webshop › Brains), then join.',
    );
  });
});

describe('alreadyHaveBrain', () => {
  it('names the project and where to archive', () => {
    expect(alreadyHaveBrain('Webshop')).toBe(
      "You already have a brain for Webshop. To use your team's, archive your own first (Settings › Webshop › Brains), then join.",
    );
  });
});
