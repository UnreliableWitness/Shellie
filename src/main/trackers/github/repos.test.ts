import { describe, expect, it, vi } from 'vitest';
import {
  TrackerError,
  TrackerRateLimited,
  TrackerTeamUnread,
} from '../TrackerError';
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

  it('list for another person gives what they show', async () => {
    const { client, repos } = setup({ ownerKind: 'user', owner: 'Dries' });
    client.rest.mockResolvedValue({ login: 'ann' });
    client.restAll.mockResolvedValue([]);
    await repos.list('');
    expect(client.restAll).toHaveBeenCalledWith('/users/Dries/repos');
  });

  it('memberIds is the collaborators of every project repository, once each', async () => {
    const { client, repos } = setup({ repos: async () => ['web', 'api'] });
    client.restAll
      .mockResolvedValueOnce([{ login: 'ann' }, { login: 'bo' }])
      .mockResolvedValueOnce([{ login: 'bo' }, { login: 'cy' }]);
    expect(await repos.memberIds('')).toEqual(['ann', 'bo', 'cy']);
    expect(client.restAll.mock.calls).toEqual([
      ['/repos/Acme/web/collaborators'],
      ['/repos/Acme/api/collaborators'],
    ]);
  });

  it('memberIds says why nobody counts as team when GitHub refuses the list', async () => {
    const { client, repos } = setup({ repos: async () => ['web'] });
    client.restAll.mockRejectedValueOnce(
      new TrackerError(
        'http',
        'Must have push access to view repository collaborators.',
        403,
      ),
    );
    await expect(repos.memberIds('')).rejects.toBeInstanceOf(TrackerTeamUnread);
    client.restAll.mockRejectedValueOnce(
      new TrackerError('http', 'Must have push access.', 403),
    );
    await expect(repos.memberIds('')).rejects.toThrow(
      'GitHub did not list the repository’s collaborators, so nobody counts as team.',
    );
    // Another failure, a request limit included, keeps its own meaning.
    const limited = new TrackerRateLimited(
      'GitHub’s request limit is reached.',
      403,
    );
    client.restAll.mockRejectedValueOnce(limited);
    await expect(repos.memberIds('')).rejects.toBe(limited);
  });

  it('myId is the signed-in login', async () => {
    const { client, repos } = setup();
    client.rest.mockResolvedValueOnce({ login: 'dries', name: 'Dries H' });
    expect(await repos.myId()).toBe('dries');
    expect(client.rest).toHaveBeenCalledWith('GET', '/user');
  });

  it('myTeams are my teams of the owner organization, any casing, by org/slug', async () => {
    const { client, repos } = setup();
    client.restAll.mockResolvedValueOnce([
      { name: 'Web team', slug: 'web-team', organization: { login: 'acme' } },
      { name: 'Other', slug: 'other', organization: { login: 'elsewhere' } },
    ]);
    expect(await repos.myTeams('web')).toEqual([
      { id: 'acme/web-team', name: 'Web team' },
    ]);
    expect(client.restAll).toHaveBeenCalledWith('/user/teams');
  });

  it('a user owner has no teams, and none are asked for', async () => {
    const { client, repos } = setup({ ownerKind: 'user' });
    expect(await repos.myTeams('web')).toEqual([]);
    expect(client.restAll).not.toHaveBeenCalled();
  });

  it.each([
    [{ private: false }, true],
    [{ private: true }, false],
    [{}, null],
  ])('isPublic reads the repository: %o is %s', async (answer, expected) => {
    const { client, repos } = setup();
    client.rest.mockResolvedValue(answer);
    expect(await repos.isPublic('web', 'web')).toBe(expected);
    expect(client.rest).toHaveBeenCalledWith('GET', '/repos/Acme/web');
  });

  it('isPublic throws when the repository cannot be read', async () => {
    const { client, repos } = setup();
    client.rest.mockRejectedValue(new TrackerError('http', 'boom', 500));
    await expect(repos.isPublic('web', 'web')).rejects.toThrow('boom');
  });
});
