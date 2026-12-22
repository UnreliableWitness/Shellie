import { describe, expect, it, vi } from 'vitest';
import { TrackerError, TrackerRateLimited } from '../TrackerError';
import {
  BRAIN_TOPIC,
  brainRepos,
  CannotCreateRepo,
  createBrainRepo,
  repoText,
} from './brainRepo';
import { GitHubClient } from './GitHubClient';

const URL = 'https://github.com/Acme/harbor-brain.git';
const ORG = { owner: 'Acme', ownerKind: 'organization' } as const;
const PERSON = { owner: 'Dries', ownerKind: 'user' } as const;

/** A GitHub that makes the repo, unless `post` or `topics` says otherwise. */
function fakeClient(
  o: {
    login?: string;
    post?: () => unknown;
    topics?: () => unknown;
  } = {},
) {
  const rest = vi.fn(async (method: string, path: string) => {
    if (method === 'GET' && path === '/user')
      return { login: o.login ?? 'dries' };
    if (method === 'POST')
      return o.post ? o.post() : { private: true, clone_url: URL };
    if (method === 'PUT') return o.topics ? o.topics() : {};
    throw new Error(`unexpected ${method} ${path}`);
  });
  return {
    rest,
    client: { rest } as unknown as Parameters<typeof createBrainRepo>[0],
    posts: () => rest.mock.calls.filter(([method]) => method === 'POST'),
  };
}

const refuse = (error: Error) => () => {
  throw error;
};

const failure = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('it did not fail');
    },
    (e: unknown) => e as Error,
  );

const BODY = { name: 'harbor-brain', private: true, auto_init: false };

describe('createBrainRepo', () => {
  it('makes a private repo in an organization and marks it as a brain', async () => {
    const { client, rest } = fakeClient();
    await expect(createBrainRepo(client, ORG, 'harbor-brain')).resolves.toEqual(
      { name: 'harbor-brain', remoteUrl: URL },
    );
    expect(rest.mock.calls).toEqual([
      ['POST', '/orgs/Acme/repos', BODY],
      ['PUT', '/repos/Acme/harbor-brain/topics', { names: [BRAIN_TOPIC] }],
    ]);
    expect(BRAIN_TOPIC).toBe('shellie-brain');
  });

  it('makes it in your own account, whatever the casing', async () => {
    const { client, rest } = fakeClient({ login: 'dRIES' });
    await createBrainRepo(client, PERSON, 'harbor-brain');
    expect(rest).toHaveBeenCalledWith('POST', '/user/repos', BODY);
  });

  it('makes nothing in another person’s account', async () => {
    const { client, posts } = fakeClient({ login: 'ann' });
    const err = await failure(createBrainRepo(client, PERSON, 'harbor-brain'));
    expect(err).toBeInstanceOf(CannotCreateRepo);
    expect((err as CannotCreateRepo).reason).toBe('otherOwner');
    expect(posts()).toHaveLength(0);
  });

  it('says so when the name is taken', async () => {
    const { client } = fakeClient({
      post: refuse(
        new TrackerError(
          'conflict',
          'Repository creation failed.: name already exists on this account',
          422,
        ),
      ),
    });
    const err = await failure(createBrainRepo(client, ORG, 'harbor-brain'));
    expect(err).not.toBeInstanceOf(CannotCreateRepo);
    expect(err.message).toBe(
      'A repo named harbor-brain already exists in Acme. Choose another name.',
    );
  });

  it.each([
    'Repository creation failed.: Visibility can’t be private.',
    'Repository creation failed.: Private repositories are not allowed.',
  ])('never tries another visibility: %s', async (message) => {
    const { client, posts } = fakeClient({
      post: refuse(new TrackerError('conflict', message, 422)),
    });
    const err = await failure(createBrainRepo(client, ORG, 'harbor-brain'));
    expect(err).toBeInstanceOf(CannotCreateRepo);
    expect((err as CannotCreateRepo).reason).toBe('privateRefused');
    expect(posts()).toHaveLength(1);
  });

  it.each([
    new TrackerError('http', 'Resource not accessible', 403),
    new TrackerError('not-found', 'Not Found', 404),
  ])('says your account can’t create repos: $message', async (error) => {
    const { client, posts } = fakeClient({ post: refuse(error) });
    const err = await failure(createBrainRepo(client, ORG, 'harbor-brain'));
    expect(err).toBeInstanceOf(CannotCreateRepo);
    expect((err as CannotCreateRepo).reason).toBe('notAllowed');
    expect(err.message).toBe(
      "Your account can't create repos in Acme. Ask an owner, or use a repo someone made for you.",
    );
    expect(posts()).toHaveLength(1);
  });

  it.each([
    new TrackerError('unauthorized', 'GitHub rejected the token.', 401),
    new TrackerError('unauthorized', 'Authorise this token.', 403, 'sso'),
    new TrackerRateLimited('GitHub’s request limit is reached.', 403),
    new TrackerError('conflict', 'Repository creation failed.', 422),
    new TrackerError('http', 'Bad Request', 400),
  ])('passes another failure on as it is: $message', async (error) => {
    const { client } = fakeClient({ post: refuse(error) });
    await expect(createBrainRepo(client, ORG, 'harbor-brain')).rejects.toBe(
      error,
    );
  });

  it.each([
    new TrackerError('unreachable', 'Could not reach GitHub.'),
    new TrackerError('http', 'Server Error', 500),
    new TrackerError('http', 'GitHub answered 502. Try again.', 502),
    new TrackerError(
      'http',
      'GitHub sent an answer Shellie could not read.',
      201,
    ),
  ])(
    'does not ask again when the repo may be there: $status',
    async (error) => {
      const { client, posts } = fakeClient({ post: refuse(error) });
      const err = await failure(createBrainRepo(client, ORG, 'harbor-brain'));
      expect(err.message).toBe(
        'GitHub did not answer, and may have made Acme/harbor-brain. Look there before you share again.',
      );
      expect(posts()).toHaveLength(1);
    },
  );

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['no clone address', { private: true }],
  ])('says the repo may be there on an answer with %s', async (_, answer) => {
    const { client, rest } = fakeClient({ post: () => answer });
    const err = await failure(createBrainRepo(client, ORG, 'harbor-brain'));
    expect(err.message).toBe(
      'GitHub did not answer, and may have made Acme/harbor-brain. Look there before you share again.',
    );
    expect(rest.mock.calls).toEqual([['POST', '/orgs/Acme/repos', BODY]]);
  });

  it('stops at a repo that is not private, and names it for deleting', async () => {
    const { client, rest } = fakeClient({
      post: () => ({ private: false, clone_url: URL }),
    });
    await expect(createBrainRepo(client, ORG, 'harbor-brain')).rejects.toThrow(
      'GitHub did not make Acme/harbor-brain private. Delete it on GitHub before you share again.',
    );
    expect(rest).toHaveBeenCalledTimes(1);
  });

  it('keeps the repo when the topic cannot be set, and logs that without a name', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client } = fakeClient({
      topics: refuse(
        new TrackerError('http', 'Acme/harbor-brain: Server Error', 500),
      ),
    });
    await expect(createBrainRepo(client, ORG, 'harbor-brain')).resolves.toEqual(
      { name: 'harbor-brain', remoteUrl: URL },
    );
    const logged = warn.mock.calls.flat().join(' ');
    warn.mockRestore();
    expect(logged).toContain('http 500');
    expect(logged).not.toMatch(/acme|harbor/i);
  });
});

describe('brainRepos', () => {
  type Listed = {
    name: string;
    clone_url: string;
    topics?: string[];
    owner?: { login: string };
  };
  const listed = (name: string, topics?: string[]): Listed => ({
    name,
    clone_url: `https://github.com/Acme/${name}.git`,
    topics,
  });
  const lister = (login: string, repos: Listed[] = []) => {
    const restAll = vi.fn(async (_path: string, _max?: number) => repos);
    const client = {
      rest: async () => ({ login }),
      restAll,
    } as unknown as Parameters<typeof brainRepos>[0];
    return { client, path: () => restAll.mock.calls.map(([at]) => at) };
  };

  it('gives only the repos with the topic', async () => {
    const { client } = lister('ann', [
      listed('app', ['web']),
      listed('harbor-brain', ['team', BRAIN_TOPIC]),
      listed('old'),
    ]);
    expect(await brainRepos(client, ORG)).toEqual([
      { name: 'harbor-brain', remoteUrl: URL },
    ]);
  });

  it('asks where the owner’s repos are listed for this person', async () => {
    const org = lister('ann');
    await brainRepos(org.client, ORG);
    expect(org.path()).toEqual(['/orgs/Acme/repos?type=all']);
    const mine = lister('dries');
    await brainRepos(mine.client, PERSON);
    expect(mine.path()).toEqual(['/user/repos?affiliation=owner']);
  });

  it('finds a private brain in another person’s account among the repos shared with this person', async () => {
    const of = (login: string, name: string, topics = [BRAIN_TOPIC]) => ({
      name,
      clone_url: `https://github.com/${login}/${name}.git`,
      topics,
      private: true,
      owner: { login },
    });
    const { client, path } = lister('ann', [
      of('bo', 'harbor-brain'),
      of('dRIES', 'harbor-brain'),
      of('dRIES', 'app', []),
    ]);
    expect(await brainRepos(client, PERSON)).toEqual([
      {
        name: 'harbor-brain',
        remoteUrl: 'https://github.com/dRIES/harbor-brain.git',
      },
    ]);
    expect(path()).toEqual(['/user/repos?affiliation=collaborator']);
  });

  it('finds a brain behind more than a thousand repos', async () => {
    const client = new GitHubClient(
      async () => 't',
      async (url) => {
        const page = Number(/[?&]page=(\d+)/.exec(String(url))?.[1] ?? 1);
        const body =
          page === 12
            ? [listed('harbor-brain', [BRAIN_TOPIC])]
            : Array.from({ length: 100 }, (_, i) => listed(`r${page}-${i}`));
        const next = `<https://api.github.com/orgs/Acme/repos?page=${page + 1}>; rel="next"`;
        return new Response(JSON.stringify(body), {
          headers: page === 12 ? {} : { link: next },
        });
      },
    );
    expect((await brainRepos(client, ORG)).map((r) => r.name)).toEqual([
      'harbor-brain',
    ]);
  });
});

describe('repoText', () => {
  const reader = (answer: () => unknown) => {
    const rest = vi.fn(async (_method: string, _path: string) => answer());
    return {
      rest,
      client: { rest } as unknown as Parameters<typeof repoText>[0],
    };
  };

  it('reads a file, whose base64 GitHub breaks into lines', async () => {
    const text = `{"name":"Café ${'x'.repeat(80)}"}`;
    const content = Buffer.from(text)
      .toString('base64')
      .replace(/(.{60})/g, '$1\n');
    expect(content).toContain('\n');
    const { client, rest } = reader(() => ({ encoding: 'base64', content }));
    expect(
      await repoText(client, 'Acme', 'harbor-brain', 'brain/a b.json'),
    ).toBe(text);
    expect(rest).toHaveBeenCalledWith(
      'GET',
      '/repos/Acme/harbor-brain/contents/brain/a%20b.json',
    );
  });

  it('gives null for no such file, and for a folder', async () => {
    const none = reader(
      refuse(new TrackerError('not-found', 'Not Found', 404)),
    );
    expect(await repoText(none.client, 'Acme', 'r', 'x')).toBeNull();
    const folder = reader(() => [{ name: 'a' }]);
    expect(await repoText(folder.client, 'Acme', 'r', 'x')).toBeNull();
  });

  it('passes any other failure on', async () => {
    const error = new TrackerError('http', 'Server Error', 500);
    await expect(
      repoText(reader(refuse(error)).client, 'Acme', 'r', 'x'),
    ).rejects.toBe(error);
  });
});
