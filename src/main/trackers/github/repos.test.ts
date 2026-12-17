import { describe, expect, it, vi } from 'vitest';
import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';
import { githubRepos } from './repos';

const BOARD = {
  number: 3,
  id: 'b',
  title: 'T',
  statusFieldId: null,
  iterationFieldId: null,
};

function setup(over: Partial<GitHubScope> = {}) {
  const client = { rest: vi.fn(), restAll: vi.fn(), graphql: vi.fn() };
  const scope: GitHubScope = {
    owner: 'Acme',
    ownerKind: 'organization',
    board: null,
    repos: async () => [],
    ...over,
  };
  return {
    client,
    repos: githubRepos(client as unknown as GitHubClient, scope),
  };
}

describe('githubRepos', () => {
  it('whoAmI gives the name, else the login', async () => {
    const { client, repos } = setup();
    client.rest.mockResolvedValueOnce({ login: 'dries', name: 'Dries H' });
    expect(await repos.whoAmI()).toEqual({
      user: 'Dries H',
      uniqueName: 'dries',
    });
    client.rest.mockResolvedValueOnce({ login: 'dries', name: null });
    expect(await repos.whoAmI()).toEqual({
      user: 'dries',
      uniqueName: 'dries',
    });
  });

  it('probe reads the user and the owner', async () => {
    const { client, repos } = setup();
    client.rest.mockResolvedValue({ login: 'dries' });
    expect(await repos.probe('')).toEqual({
      user: 'dries',
      uniqueName: 'dries',
    });
    expect(client.rest).toHaveBeenCalledWith('GET', '/users/Acme');
    expect(client.graphql).not.toHaveBeenCalled();
  });

  it('probe reads the board and reports a lost one as not-found', async () => {
    const { client, repos } = setup({ board: BOARD });
    client.rest.mockResolvedValue({ login: 'dries' });
    client.graphql.mockResolvedValue({
      organization: { projectV2: { id: 'b' } },
    });
    await expect(repos.probe('')).resolves.toBeDefined();
    client.graphql.mockResolvedValue({ organization: { projectV2: null } });
    const err = await repos.probe('').catch((e) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect(err.kind).toBe('not-found');
  });

  it('list maps an organization repositories', async () => {
    const { client, repos } = setup();
    client.restAll.mockResolvedValue([
      {
        name: 'app',
        clone_url: 'https://github.com/Acme/app.git',
        default_branch: 'main',
      },
    ]);
    expect(await repos.list('')).toEqual([
      {
        id: 'app',
        name: 'app',
        remoteUrl: 'https://github.com/Acme/app.git',
        defaultBranch: 'main',
      },
    ]);
    expect(client.restAll).toHaveBeenCalledWith('/orgs/Acme/repos?type=all');
  });

  it('list for the signed-in user includes private repositories', async () => {
    const { client, repos } = setup({ ownerKind: 'user', owner: 'Dries' });
    client.rest.mockResolvedValue({ login: 'dries' });
    client.restAll.mockResolvedValue([]);
    await repos.list('');
    expect(client.restAll).toHaveBeenCalledWith(
      '/user/repos?affiliation=owner',
    );
  });

  it('memberIds is empty', async () => {
    expect(await setup().repos.memberIds('')).toEqual([]);
  });
});
