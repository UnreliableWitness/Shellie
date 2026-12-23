import { describe, expect, it } from 'vitest';
import {
  ConfluenceClient,
  ConfluenceError,
  connectSite,
} from './ConfluenceClient';
import { GATEWAY, SITE, fakeConfluence, json } from './fakeConfluence';

const EMAIL = 'anna@acme.example';
const TOKEN = 'ATATT-secret-1234';
const BASIC = Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64');

function make(over = {}, apiBase = SITE) {
  const fake = fakeConfluence(over);
  const waits: number[] = [];
  const client = new ConfluenceClient(
    { siteUrl: SITE, email: EMAIL, token: TOKEN, apiBase },
    fake.fetch,
    async (ms) => void waits.push(ms),
  );
  return { ...fake, client, waits };
}
const three = ['10', '11', '12'].map((id) => ({
  id,
  title: `P${id}`,
  body: `<p>${id}</p>`,
}));
const kindOf = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ConfluenceError);
  return (e as ConfluenceError).kind;
};

describe('ConfluenceClient', () => {
  it.each([SITE, GATEWAY])('reads every part of a list on %s', async (base) => {
    const { client, requests } = make({ pages: three, pageSize: 1 }, base);
    const pages = await client.pages('1');
    expect(pages.map((p) => p.id)).toEqual(['10', '11', '12']);
    expect(pages[1]).toEqual({
      id: '11',
      title: 'P11',
      parentId: null,
      parentType: null,
      body: '<p>11</p>',
    });
    expect(requests).toHaveLength(3);
    for (const r of requests) {
      expect(r.url.startsWith(`${base}/wiki/api/v2/spaces/1/pages?`)).toBe(
        true,
      );
      expect(r.headers.get('authorization')).toBe(`Basic ${BASIC}`);
    }
  });

  it('asks for current pages with their text', async () => {
    const { client, requests } = make();
    await client.pages('1');
    const q = new URL(requests[0].url).searchParams;
    expect(q.get('status')).toBe('current');
    expect(q.get('body-format')).toBe('storage');
    expect(q.get('limit')).toBe('250');
  });

  it('does not follow a list to another host', async () => {
    const { client, requests } = make({
      before: () =>
        json({ results: [], _links: { next: 'https://evil.com/wiki/x' } }),
    });
    await expect(client.spaces()).rejects.toThrow(ConfluenceError);
    expect(requests).toHaveLength(1);
  });

  it('fails on an answer it does not understand', async () => {
    const { client } = make({ before: () => json({ results: [{ id: 5 }] }) });
    expect(await kindOf(client.pages('1'))).toBe('http');
  });

  it('knows which restrictions close a page for viewing', async () => {
    const { client } = make({
      restrictions: {
        '1': 'VIEW_RESTRICTED',
        '2': 'EDIT_RESTRICTED',
        '4': 'NEW_STATE',
      },
    });
    expect(await client.restricted('page', '1')).toBe(true);
    expect(await client.restricted('folder', '2')).toBe(false);
    expect(await client.restricted('page', '3')).toBe(false);
    await expect(client.restricted('page', '4')).rejects.toThrow(
      ConfluenceError,
    );
  });

  it('counts a kind of parent it cannot check as restricted', async () => {
    const { client, requests } = make({
      pages: [{ id: '10', title: 'A', parentId: '9', parentType: 'embed' }],
    });
    const [page] = await client.pages('1');
    expect(page.parentType).toBe('other');
    expect(await client.restricted('other', '9')).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('tells a page in the trash from one that cannot be found', async () => {
    const { client } = make({
      pages: [{ id: '10', title: 'A', status: 'trashed' }],
    });
    expect(await client.pageState('10')).toEqual({
      status: 'trashed',
      spaceId: '1',
    });
    expect(await client.pageState('99')).toBeNull();
  });

  it('reads a folder', async () => {
    const folder = {
      id: '20',
      title: 'Guides',
      parentId: '10',
      parentType: 'page',
    };
    const { client, requests } = make({ folders: [folder] });
    expect(await client.container('folder', '20')).toEqual(folder);
    expect(requests[0].url).toBe(`${SITE}/wiki/api/v2/folders/20`);
  });

  it.each([
    ['a refused sign-in', () => json({}, 401), 'unauthorized'],
    [
      'a sign-in page',
      () =>
        new Response('<html>', { headers: { 'content-type': 'text/html' } }),
      'unauthorized',
    ],
    [
      'a redirect to a sign-in page',
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://id.atlassian.com' },
        }),
      'unauthorized',
    ],
    ['a missing space', () => json({}, 404), 'not-found'],
    ['a server error', () => json({}, 500), 'http'],
  ] as const)('names %s', async (_, before, kind) => {
    const { client } = make({ before });
    expect(await kindOf(client.pages('1'))).toBe(kind);
  });

  it('never puts the sign-in in an error', async () => {
    const before = (): never => {
      throw new Error(`socket ${TOKEN} ${EMAIL} ${BASIC}`);
    };
    const { client } = make({ before });
    const e = (await client.pages('1').catch((x: unknown) => x)) as Error;
    expect((e as ConfluenceError).kind).toBe('unreachable');
    for (const secret of [TOKEN, EMAIL, BASIC])
      expect(`${e.message} ${e.stack} ${String(e.cause)}`).not.toContain(
        secret,
      );
  });

  it.each([429, 502, 503, 504])('tries again after a %i', async (status) => {
    let left = 2;
    const { client, waits } = make({
      pages: three,
      before: () =>
        left-- > 0
          ? json({}, status, left ? { 'retry-after': '2' } : {})
          : undefined,
    });
    expect(await client.pages('1')).toHaveLength(3);
    expect(waits).toEqual([2000, 5000]);
  });

  it('tries again after a dropped connection', async () => {
    let left = 2;
    const { client, waits } = make({
      pages: three,
      before: () => {
        if (left-- > 0) throw new Error('ECONNRESET');
      },
    });
    expect(await client.pages('1')).toHaveLength(3);
    expect(waits).toEqual([5000, 5000]);
  });

  it('gives up after the fourth 429', async () => {
    const { client, requests } = make({ before: () => json({}, 429) });
    expect(await kindOf(client.pages('1'))).toBe('rate-limited');
    expect(requests).toHaveLength(4);
  });

  it('does not wait more than a minute', async () => {
    const { client, waits } = make({
      before: () => json({}, 429, { 'retry-after': '61' }),
    });
    expect(await kindOf(client.pages('1'))).toBe('rate-limited');
    expect(waits).toEqual([]);
  });

  describe('download', () => {
    const attachments = [
      { id: 'att1', pageId: '10', title: 'a.png', data: Buffer.from('png') },
    ];
    it.each([SITE, GATEWAY])(
      'follows the redirect without the sign-in (%s)',
      async (base) => {
        const { client, requests } = make({ attachments }, base);
        const [a] = await client.attachments('10');
        expect(a).toMatchObject({ id: 'att1', title: 'a.png', version: 1 });
        expect((await client.download(a)).toString()).toBe('png');
        const [, first, second] = requests;
        expect(first.url.startsWith(`${base}/wiki/rest/api/`)).toBe(true);
        expect(first.headers.get('authorization')).toBe(`Basic ${BASIC}`);
        expect(second.url).toMatch(/^https:\/\/api\.media\.atlassian\.com\//);
        expect(second.headers.get('authorization')).toBeNull();
      },
    );

    it('does not take a sign-in page for a picture', async () => {
      const { client } = make({
        attachments,
        before: (url: URL) =>
          url.pathname.startsWith('/file/')
            ? new Response('<html>', {
                headers: { 'content-type': 'text/html; charset=utf-8' },
              })
            : undefined,
      });
      const [a] = await client.attachments('10');
      expect(await kindOf(client.download(a))).toBe('unauthorized');
    });

    it('refuses a redirect that is not https', async () => {
      const { client, requests } = make({
        attachments,
        before: (url: URL) =>
          url.pathname.endsWith('/download')
            ? new Response(null, {
                status: 302,
                headers: { location: 'http://media.example/x' },
              })
            : undefined,
      });
      const [a] = await client.attachments('10');
      await expect(client.download(a)).rejects.toThrow(ConfluenceError);
      expect(requests).toHaveLength(2);
    });
  });
});

describe('connectSite', () => {
  const input = { siteUrl: SITE, email: EMAIL, token: TOKEN };

  it('uses the site itself when that works', async () => {
    const { fetch, requests } = fakeConfluence();
    expect(await connectSite(input, fetch)).toEqual({
      ...input,
      apiBase: SITE,
    });
    expect(requests.map((r) => r.url)).toEqual([
      `${SITE}/wiki/rest/api/user/current`,
    ]);
  });

  it.each([401, 403])(
    'uses the gateway for a token the site refuses (%i)',
    async (status) => {
      const { fetch, requests } = fakeConfluence({
        before: (url) =>
          url.origin === SITE && url.pathname.startsWith('/wiki/')
            ? json({}, status)
            : undefined,
      });
      expect(await connectSite(input, fetch)).toEqual({
        ...input,
        apiBase: GATEWAY,
      });
      // looking up the cloud id needs no sign-in
      const lookup = requests.find((r) => r.url.includes('/_edge/'));
      expect(lookup?.headers.get('authorization')).toBeNull();
    },
  );

  it.each([false, true])(
    'refuses a token nobody has, though the site answers as to an anonymous visitor (open to all: %s)',
    async (open) => {
      const { fetch } = fakeConfluence({ token: 'another', open });
      expect(await kindOf(connectSite(input, fetch))).toBe('unauthorized');
    },
  );

  it('takes a token that may read spaces but not who it belongs to', async () => {
    const { fetch } = fakeConfluence({
      before: (url) =>
        url.origin === SITE && url.pathname.startsWith('/wiki/')
          ? json({}, 404)
          : url.pathname.endsWith('/user/current')
            ? json({}, 401)
            : undefined,
    });
    expect(await connectSite(input, fetch)).toMatchObject({ apiBase: GATEWAY });
  });

  it('says so when both refuse', async () => {
    const { fetch } = fakeConfluence({
      before: (url) =>
        url.pathname.includes('/wiki/') ? json({}, 401) : undefined,
    });
    expect(await kindOf(connectSite(input, fetch))).toBe('unauthorized');
  });

  it('refuses a cloud id that is not one', async () => {
    const { fetch, requests } = fakeConfluence({
      before: (url) =>
        url.pathname.includes('/wiki/')
          ? json({}, 401)
          : json({ cloudId: '../../evil' }),
    });
    await expect(connectSite(input, fetch)).rejects.toThrow(ConfluenceError);
    expect(requests.every((r) => r.url.startsWith(`${SITE}/`))).toBe(true);
  });

  it('does not try the gateway when the site cannot be reached', async () => {
    const { fetch, requests } = fakeConfluence({
      before: () => {
        throw new Error('offline');
      },
    });
    expect(await kindOf(connectSite(input, fetch))).toBe('unreachable');
    expect(requests).toHaveLength(1);
  });
});
