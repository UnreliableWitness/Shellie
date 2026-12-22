import { describe, expect, it, vi } from 'vitest';
import { TrackerError, TrackerRateLimited } from '../TrackerError';
import { BRAIN_TOPIC, CannotCreateRepo, createBrainRepo } from './brainRepo';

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

  it('keeps the repo when the topic cannot be set', async () => {
    const { client } = fakeClient({
      topics: refuse(new TrackerError('http', 'Server Error', 500)),
    });
    await expect(createBrainRepo(client, ORG, 'harbor-brain')).resolves.toEqual(
      { name: 'harbor-brain', remoteUrl: URL },
    );
  });
});
