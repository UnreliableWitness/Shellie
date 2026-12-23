/** A Confluence Cloud site for tests: a `fetch` that answers from a table and remembers what it was asked. */
export type FakePage = {
  id: string;
  title: string;
  parentId?: string | null;
  parentType?: string | null;
  body?: string;
  /** Pages with another status are not listed, as on the real site. */
  status?: string;
  /** Another space than the first: not listed there. */
  spaceId?: string;
};
export type FakeAttachment = {
  id: string;
  pageId: string;
  title: string;
  version?: number;
  /** null: the download fails. */
  data: Buffer | null;
};
export type FakeSite = {
  spaces: { id: string; key: string; name: string }[];
  pages: FakePage[];
  folders: {
    id: string;
    title: string;
    parentId: string | null;
    parentType: string | null;
  }[];
  /** Page or folder id to its restriction state; `OPEN` when absent. */
  restrictions: Record<string, string>;
  attachments: FakeAttachment[];
  pageSize: number;
  /** The one token the site knows; any other makes the caller anonymous, as on the real site. Null: all are known. */
  token: string | null;
  /** Anonymous callers may read. */
  open: boolean;
  /** Answers before the table does. */
  before?: (url: URL, init: RequestInit) => Response | undefined;
};

export const SITE = 'https://acme.atlassian.net';
export const CLOUD_ID = '11111111-2222-3333-4444-555555555555';
export const GATEWAY = `https://api.atlassian.com/ex/confluence/${CLOUD_ID}`;
const MEDIA = 'https://api.media.atlassian.com';

export const json = (body: unknown, status = 200, headers = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const missing = () => json({ errors: [{ status: 404 }] }, 404);

export function fakeConfluence(over: Partial<FakeSite> = {}) {
  const site: FakeSite = {
    spaces: [{ id: '1', key: 'HB', name: 'Handbook' }],
    pages: [],
    folders: [],
    restrictions: {},
    attachments: [],
    pageSize: 250,
    token: null,
    open: false,
    ...over,
  };
  const requests: { url: string; headers: Headers }[] = [];

  /** One part of a list, with the relative `next` link the real site gives (also through the gateway). */
  const list = (url: URL, all: unknown[]) => {
    const from = Number(url.searchParams.get('cursor') ?? 0);
    const to = from + site.pageSize;
    const next = new URLSearchParams(url.searchParams);
    next.set('cursor', String(to));
    const path = url.pathname.slice(url.pathname.indexOf('/wiki/'));
    return json({
      results: all.slice(from, to),
      _links: to < all.length ? { next: `${path}?${next}` } : {},
    });
  };

  const answer = (url: URL, headers: Headers): Response => {
    if (url.pathname === '/_edge/tenant_info')
      return json({ cloudId: CLOUD_ID });
    const media = /^\/file\/(\w+)$/.exec(url.pathname);
    if (url.origin === MEDIA && media) {
      const data = site.attachments.find((a) => a.id === media[1])?.data;
      return data ? new Response(new Uint8Array(data)) : json({}, 500);
    }
    const path = url.pathname.slice(url.pathname.indexOf('/wiki/') + 5);
    let m;
    const known =
      site.token === null ||
      Buffer.from(
        (headers.get('authorization') ?? '').replace('Basic ', ''),
        'base64',
      )
        .toString()
        .endsWith(`:${site.token}`);
    if (path === '/rest/api/user/current')
      return known
        ? json({ type: 'known' })
        : site.open
          ? json({ type: 'anonymous' })
          : json({ statusCode: 403 }, 403);
    // Not 401: the real site hides what an anonymous caller may not see.
    if (!known && !site.open) return missing();
    if (path === '/api/v2/spaces') return list(url, site.spaces);
    if ((m = /^\/api\/v2\/spaces\/(\d+)\/pages$/.exec(path))) {
      if (!site.spaces.some((s) => s.id === m![1])) return missing();
      return list(
        url,
        site.pages
          .filter(
            (p) =>
              (p.status ?? 'current') === 'current' &&
              (p.spaceId ?? '1') === m![1],
          )
          .map((p) => ({
            id: p.id,
            title: p.title,
            parentId: p.parentId ?? null,
            parentType: p.parentId ? (p.parentType ?? 'page') : null,
            body: {
              storage: { representation: 'storage', value: p.body ?? '' },
            },
          })),
      );
    }
    if ((m = /^\/api\/v2\/\w+\/(\d+)\/restriction-state$/.exec(path)))
      return json({ state: site.restrictions[m[1]] ?? 'OPEN' });
    if ((m = /^\/api\/v2\/pages\/(\d+)\/attachments$/.exec(path)))
      return list(
        url,
        site.attachments
          .filter((a) => a.pageId === m![1])
          .map((a) => ({
            id: a.id,
            title: a.title,
            version: { number: a.version ?? 1 },
            downloadLink: `/rest/api/content/${a.pageId}/child/attachment/${a.id}/download`,
          })),
      );
    if ((m = /\/child\/attachment\/(\w+)\/download$/.exec(path)))
      return new Response(null, {
        status: 302,
        headers: { location: `${MEDIA}/file/${m[1]}` },
      });
    if ((m = /^\/api\/v2\/pages\/(\d+)$/.exec(path))) {
      const p = site.pages.find((x) => x.id === m![1]);
      return p
        ? json({
            id: p.id,
            title: p.title,
            status: p.status ?? 'current',
            spaceId: p.spaceId ?? '1',
            parentId: p.parentId ?? null,
            parentType: p.parentId ? (p.parentType ?? 'page') : null,
          })
        : missing();
    }
    if (
      (m = /^\/api\/v2\/(?:folders|whiteboards|databases)\/(\d+)$/.exec(path))
    )
      return json2(site.folders.find((x) => x.id === m![1]));
    return missing();
  };
  const json2 = (body: unknown) => (body ? json(body) : missing());

  const fetch = (async (input: string | URL | Request, init = {}) => {
    const url = new URL(String(input));
    requests.push({ url: url.href, headers: new Headers(init.headers) });
    return site.before?.(url, init) ?? answer(url, new Headers(init.headers));
  }) as typeof globalThis.fetch;
  return { site, fetch, requests };
}
