import { describe, expect, it, vi } from 'vitest';
import { TrackerError, TrackerRateLimited } from '../TrackerError';
import { DOWNLOAD_MAX_BYTES, GitHubClient } from './GitHubClient';

type Reply = {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  raw?: BodyInit;
};

function reply({ status = 200, body, headers = {}, raw }: Reply): Response {
  if (raw !== undefined) return new Response(raw, { status, headers });
  const text = body === undefined ? '' : JSON.stringify(body);
  return new Response(status === 204 ? null : text, { status, headers });
}

function make(...replies: (Reply | Error)[]) {
  const queue = [...replies];
  const fetchImpl = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) => {
      const next = queue.shift();
      if (!next) throw new Error('no reply queued');
      if (next instanceof Error) throw next;
      return reply(next);
    },
  );
  const client = new GitHubClient(
    async () => 'tok',
    fetchImpl as unknown as typeof fetch,
    () => Date.UTC(2026, 11, 17, 10, 0, 0),
  );
  return { client, fetchImpl };
}

async function fails(p: Promise<unknown>): Promise<TrackerError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(TrackerError);
    return e as TrackerError;
  }
  throw new Error('expected a rejection');
}

describe('GitHubClient', () => {
  it('sends the headers and the token, and returns the parsed body', async () => {
    const { client, fetchImpl } = make({ body: { login: 'me' } });
    expect(await client.rest('GET', '/user')).toEqual({ login: 'me' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.github.com/user');
    expect(init?.method).toBe('GET');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer tok',
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Shellie',
    });
  });

  it('sends a JSON body', async () => {
    const { client, fetchImpl } = make({ body: { id: 1 } });
    await client.rest('POST', '/repos/a/b/issues', { title: 'x' });
    expect(fetchImpl.mock.calls[0][1]?.body).toBe('{"title":"x"}');
  });

  it('resolves undefined for a 204 or an empty body', async () => {
    const { client } = make({ status: 204 }, { status: 200 });
    expect(await client.rest('DELETE', '/x')).toBeUndefined();
    expect(await client.rest('GET', '/y')).toBeUndefined();
  });

  it('maps a network failure to unreachable', async () => {
    const { client } = make(new TypeError('fetch failed'));
    expect((await fails(client.rest('GET', '/user'))).kind).toBe('unreachable');
  });

  it('maps a timeout to unreachable', async () => {
    const { client } = make(new DOMException('timed out', 'TimeoutError'));
    expect((await fails(client.rest('GET', '/user'))).kind).toBe('unreachable');
  });

  it('maps 401 to unauthorized', async () => {
    const { client } = make({
      status: 401,
      body: { message: 'Bad credentials' },
    });
    const e = await fails(client.rest('GET', '/user'));
    expect(e.kind).toBe('unauthorized');
    expect(e.message).toBe('GitHub rejected the token. Sign in again.');
    expect(e.status).toBe(401);
  });

  it('maps 403 with x-github-sso to unauthorized with the url', async () => {
    const { client } = make({
      status: 403,
      body: { message: 'Resource protected by organization SAML enforcement.' },
      headers: {
        'x-github-sso':
          'required; url=https://github.com/orgs/acme/sso?authorization_request=abc',
      },
    });
    const e = await fails(client.rest('GET', '/orgs/acme'));
    expect(e.kind).toBe('unauthorized');
    expect(e.hint).toBe('sso');
    expect(e.message).toBe(
      'Authorise this token for the organization: https://github.com/orgs/acme/sso?authorization_request=abc',
    );
  });

  it('points to the token settings when the sso header has no url', async () => {
    const { client } = make({
      status: 403,
      body: {},
      headers: { 'x-github-sso': 'required' },
    });
    const e = await fails(client.rest('GET', '/orgs/acme'));
    expect(e.kind).toBe('unauthorized');
    expect(e.message).toContain(
      "Authorise this token for the organization in GitHub's token settings.",
    );
  });

  it('maps a 403 with no requests left to a rate-limit http error', async () => {
    const reset = String(Math.floor(Date.UTC(2026, 11, 17, 10, 30, 0) / 1000));
    const { client } = make({
      status: 403,
      body: { message: 'API rate limit exceeded' },
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset },
    });
    const e = await fails(client.rest('GET', '/user'));
    expect(e.kind).toBe('http');
    expect(e).toBeInstanceOf(TrackerRateLimited);
    expect(e.message).toMatch(
      /^GitHub's request limit is reached\. Try again at .+\.$/,
    );
  });

  it('maps a 429 with retry-after to a rate-limit http error', async () => {
    const { client } = make({
      status: 429,
      body: {},
      headers: { 'retry-after': '120' },
    });
    const e = await fails(client.rest('GET', '/user'));
    expect(e.kind).toBe('http');
    expect(e).toBeInstanceOf(TrackerRateLimited);
    expect(e.message).toMatch(
      /^GitHub's request limit is reached\. Try again at .+\.$/,
    );
    expect(e.status).toBe(429);
  });

  it('maps another 403 to http with the message from GitHub', async () => {
    const { client } = make({
      status: 403,
      body: { message: 'Must have admin rights.' },
    });
    const e = await fails(client.rest('GET', '/x'));
    expect(e.kind).toBe('http');
    expect(e).not.toBeInstanceOf(TrackerRateLimited);
    expect(e.message).toBe('Must have admin rights.');
  });

  it('maps 404 to not-found', async () => {
    const { client } = make({ status: 404, body: { message: 'Not Found' } });
    expect((await fails(client.rest('GET', '/x'))).kind).toBe('not-found');
  });

  it.each([409, 422])(
    'maps %i to conflict with the message from GitHub',
    async (status) => {
      const { client } = make({
        status,
        body: { message: 'Validation Failed' },
      });
      const e = await fails(client.rest('POST', '/x', {}));
      expect(e.kind).toBe('conflict');
      expect(e.message).toBe('Validation Failed');
    },
  );

  it('adds the texts of errors[] to a 422 message', async () => {
    const { client } = make({
      status: 422,
      body: {
        message: 'Validation Failed',
        errors: [
          { message: 'A pull request already exists for acme:feature.' },
          { code: 'custom' },
        ],
      },
    });
    const e = await fails(client.rest('POST', '/x', {}));
    expect(e.message).toBe(
      'Validation Failed: A pull request already exists for acme:feature.',
    );
  });

  it('maps other failures to http', async () => {
    const { client } = make({ status: 500, body: { message: 'Server Error' } });
    const e = await fails(client.rest('GET', '/x'));
    expect(e.kind).toBe('http');
    expect(e.status).toBe(500);
  });

  it('rethrows the very error a failing token getter raised', async () => {
    const boom = new Error('keychain locked');
    const fetchImpl = vi.fn();
    const client = new GitHubClient(
      async () => {
        throw boom;
      },
      fetchImpl as unknown as typeof fetch,
    );
    await expect(client.rest('GET', '/user')).rejects.toBe(boom);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('throws unreachable when the body stream breaks', async () => {
    const stream = new ReadableStream({
      start(c) {
        c.error(new Error('connection dropped'));
      },
    });
    const { client } = make({ raw: stream });
    const e = await fails(client.rest('GET', '/user'));
    expect(e.kind).toBe('unreachable');
    expect(e.message).toBe(
      'Could not reach GitHub. Check your connection and try again.',
    );
  });

  it('keeps the meaning of a failed status when its body breaks', async () => {
    const stream = new ReadableStream({
      start(c) {
        c.error(new Error('connection dropped'));
      },
    });
    const { client } = make({ status: 401, raw: stream });
    expect((await fails(client.rest('GET', '/user'))).kind).toBe(
      'unauthorized',
    );
  });

  it('throws http when a 200 body is not JSON', async () => {
    const { client } = make({ raw: '<html>' });
    const e = await fails(client.rest('GET', '/user'));
    expect(e.kind).toBe('http');
    expect(e.message).toBe('GitHub sent an answer Shellie could not read.');
  });

  it('does not follow a next link that leaves api.github.com', async () => {
    const { client, fetchImpl } = make(
      {
        body: [1],
        headers: { link: '<https://evil.example/x?page=2>; rel="next"' },
      },
      { body: [2] },
    );
    expect(await client.restAll<number>('/x')).toEqual([1]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  describe('download', () => {
    it('follows a redirect without the token, without following it blind', async () => {
      const { client, fetchImpl } = make(
        {
          status: 302,
          headers: { location: 'https://logs.example/job/5?sig=x' },
        },
        { raw: 'line 1\nline 2' },
      );
      expect(await client.download('/repos/a/b/actions/jobs/5/logs')).toBe(
        'line 1\nline 2',
      );
      const [first, second] = fetchImpl.mock.calls;
      expect(first[1]?.redirect).toBe('manual');
      expect(first[1]?.headers).toMatchObject({ Authorization: 'Bearer tok' });
      expect(second[0]).toBe('https://logs.example/job/5?sig=x');
      expect(second[1]?.headers).not.toHaveProperty('Authorization');
    });

    it('keeps only the end of a large log, from a whole line, with a longer wait', async () => {
      const line = `${'x'.repeat(99)}\n`;
      const big = `first\n${line.repeat(DOWNLOAD_MAX_BYTES / 100 + 10)}last`;
      const { client, fetchImpl } = make(
        { status: 302, headers: { location: 'https://logs.example/5' } },
        { raw: big },
      );
      const got = await client.download('/x');
      expect(Buffer.byteLength(got)).toBeLessThanOrEqual(DOWNLOAD_MAX_BYTES);
      expect(got.startsWith('x'.repeat(99))).toBe(true);
      expect(got.endsWith('\nlast')).toBe(true);
      expect(got).not.toContain('first');
      expect(fetchImpl.mock.calls[1][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it('gives a text answered at once', async () => {
      const { client } = make({ raw: 'plain' });
      expect(await client.download('/x')).toBe('plain');
    });

    it('maps a failure as rest does, and refuses a redirect that is not https', async () => {
      expect(
        (await fails(make({ status: 404, body: {} }).client.download('/x')))
          .kind,
      ).toBe('not-found');
      expect(
        (
          await fails(
            make({
              status: 302,
              headers: { location: 'http://x.example/' },
            }).client.download('/x'),
          )
        ).kind,
      ).toBe('http');
      expect(
        (
          await fails(
            make(
              { status: 302, headers: { location: 'https://x.example/' } },
              { status: 410, raw: 'gone' },
            ).client.download('/x'),
          )
        ).status,
      ).toBe(410);
    });
  });

  it('does not add per_page when the path has one', async () => {
    const { client, fetchImpl } = make({ body: [] });
    await client.restAll('/x?per_page=30');
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://api.github.com/x?per_page=30',
    );
  });

  describe('restAll', () => {
    it('follows the next link across two pages', async () => {
      const { client, fetchImpl } = make(
        {
          body: [1, 2],
          headers: {
            link: '<https://api.github.com/user/repos?per_page=100&page=2>; rel="next", <https://api.github.com/user/repos?per_page=100&page=2>; rel="last"',
          },
        },
        { body: [3] },
      );
      expect(await client.restAll<number>('/user/repos')).toEqual([1, 2, 3]);
      expect(fetchImpl.mock.calls[0][0]).toBe(
        'https://api.github.com/user/repos?per_page=100',
      );
      expect(fetchImpl.mock.calls[1][0]).toBe(
        'https://api.github.com/user/repos?per_page=100&page=2',
      );
    });

    it('adds per_page with & when the path has a query', async () => {
      const { client, fetchImpl } = make({ body: [] });
      await client.restAll('/issues?state=open');
      expect(fetchImpl.mock.calls[0][0]).toBe(
        'https://api.github.com/issues?state=open&per_page=100',
      );
    });

    it('stops at max and does not fetch more pages', async () => {
      const next = { link: '<https://api.github.com/x?page=2>; rel="next"' };
      const { client, fetchImpl } = make(
        { body: [1, 2, 3], headers: next },
        { body: [4, 5, 6] },
      );
      expect(await client.restAll<number>('/x', 2)).toEqual([1, 2]);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });

  describe('graphql', () => {
    it('with partial returns data and errors together', async () => {
      const { client } = make({
        body: {
          data: { a: null, b: 1 },
          errors: [{ type: 'NOT_FOUND', message: 'no a' }],
        },
      });
      expect(await client.graphql('q', undefined, { partial: true })).toEqual({
        data: { a: null, b: 1 },
        errors: [{ type: 'NOT_FOUND', message: 'no a' }],
      });
    });

    it('with partial still throws when there is no data', async () => {
      const { client } = make({
        body: { errors: [{ type: 'NOT_FOUND', message: 'gone' }] },
      });
      expect(
        (await fails(client.graphql('q', undefined, { partial: true }))).kind,
      ).toBe('not-found');
    });

    it('posts the query and returns data', async () => {
      const { client, fetchImpl } = make({
        body: { data: { viewer: { login: 'me' } } },
      });
      expect(
        await client.graphql('query { viewer { login } }', { a: 1 }),
      ).toEqual({ viewer: { login: 'me' } });
      const [url, init] = fetchImpl.mock.calls[0];
      expect(url).toBe('https://api.github.com/graphql');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(init?.body as string)).toEqual({
        query: 'query { viewer { login } }',
        variables: { a: 1 },
      });
    });

    it('maps NOT_FOUND to not-found', async () => {
      const { client } = make({
        body: {
          data: null,
          errors: [{ type: 'NOT_FOUND', message: 'Could not resolve' }],
        },
      });
      expect((await fails(client.graphql('q'))).kind).toBe('not-found');
    });

    it('maps FORBIDDEN mentioning SAML to unauthorized', async () => {
      const { client } = make({
        body: {
          errors: [
            {
              type: 'FORBIDDEN',
              message: 'Resource protected by organization SAML enforcement.',
            },
          ],
        },
      });
      const e = await fails(client.graphql('q'));
      expect(e.kind).toBe('unauthorized');
      expect(e.hint).toBe('sso');
    });

    it('maps other FORBIDDEN to http', async () => {
      const { client } = make({
        body: { errors: [{ type: 'FORBIDDEN', message: 'Nope' }] },
      });
      const e = await fails(client.graphql('q'));
      expect(e.kind).toBe('http');
      expect(e.message).toBe('Nope');
    });

    it('maps INSUFFICIENT_SCOPES to unauthorized with the message from GitHub', async () => {
      const { client } = make({
        body: {
          errors: [
            {
              type: 'INSUFFICIENT_SCOPES',
              message: 'Your token has not been granted the required scopes.',
            },
          ],
        },
      });
      const e = await fails(client.graphql('q'));
      expect(e.kind).toBe('unauthorized');
      expect(e.hint).toBe('scopes');
      expect(e.message).toBe(
        'Your token has not been granted the required scopes.',
      );
    });

    it('names the scopes INSUFFICIENT_SCOPES asks for', async () => {
      const { client } = make({
        body: {
          errors: [
            {
              type: 'INSUFFICIENT_SCOPES',
              message:
                "Your token has not been granted the required scopes to execute this query. The 'projectsV2' field requires one of the following scopes: ['read:project'], but your token has only been granted the: ['repo'] scopes.",
            },
          ],
        },
      });
      const e = await fails(client.graphql('q'));
      expect(e.hint).toBe('scopes');
      expect(e.message).toBe(
        'The token is missing these scopes: read:project. Make a token with them, then update it.',
      );
    });

    it('maps other errors to http with the first message, even with partial data', async () => {
      const { client } = make({
        body: {
          data: { a: 1 },
          errors: [{ message: 'First' }, { message: 'Second' }],
        },
      });
      const e = await fails(client.graphql('q'));
      expect(e.kind).toBe('http');
      expect(e.message).toBe('First');
    });
  });

  describe('scopes', () => {
    it('is null before any call and when GitHub sends none', async () => {
      const { client } = make({ body: {} });
      expect(client.scopes()).toBeNull();
      await client.rest('GET', '/user');
      expect(client.scopes()).toBeNull();
    });

    it('reads x-oauth-scopes from the last answer', async () => {
      const { client } = make({
        body: {},
        headers: { 'x-oauth-scopes': 'repo, read:org, project' },
      });
      await client.rest('GET', '/user');
      expect(client.scopes()).toEqual(['repo', 'read:org', 'project']);
    });
  });
});
