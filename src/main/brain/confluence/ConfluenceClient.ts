import { z } from 'zod';
import { sleep } from '../../async';
import type { ConfluenceSignIn } from './SiteStore';

type ErrorKind =
  | 'unauthorized'
  | 'not-found'
  | 'rate-limited'
  | 'unreachable'
  | 'http';

/** Why Confluence did not answer. The message never holds the sign-in. */
export class ConfluenceError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ConfluenceError';
  }
}

const TIMEOUT_MS = 30_000;
/** How long to wait when Confluence asks for patience without saying how much. */
const DEFAULT_WAIT_MS = 5000;
const MAX_WAIT_MS = 60_000;
const MAX_TRIES = 4;
const MAX_REDIRECTS = 5;
const PASSING = new Set([429, 502, 503, 504]);
/** How Confluence answers someone who may not see a thing. */
const HIDDEN = new Set([401, 403, 404]);

/**
 * What a page can hang under and the address of each kind. `other` is what Atlassian gives no restriction check for
 * (an embedded link), or a kind newer than this code.
 */
const PATHS = {
  page: 'pages',
  folder: 'folders',
  whiteboard: 'whiteboards',
  database: 'databases',
} as const;
export type ParentType = keyof typeof PATHS | 'other';

const ParentTypeSchema = z
  .string()
  .nullish()
  .transform((t): ParentType | null =>
    t ? (t in PATHS ? (t as ParentType) : 'other') : null,
  );
const ParentIdSchema = z
  .string()
  .nullish()
  .transform((id) => id ?? null);

const SpaceSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
});
export type Space = z.infer<typeof SpaceSchema>;

const ContainerSchema = z.object({
  id: z.string(),
  title: z.string(),
  parentId: ParentIdSchema,
  parentType: ParentTypeSchema,
});
export type Container = z.infer<typeof ContainerSchema>;

const PageSchema = ContainerSchema.extend({
  body: z.object({ storage: z.object({ value: z.string() }) }),
}).transform((p) => ({ ...p, body: p.body.storage.value }));
export type Page = z.infer<typeof PageSchema>;

const AttachmentSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    version: z.object({ number: z.number() }),
    downloadLink: z.string(),
  })
  .transform((a) => ({ ...a, version: a.version.number }));
export type Attachment = z.infer<typeof AttachmentSchema>;

const RestrictionSchema = z.object({
  state: z.enum(['OPEN', 'EDIT_RESTRICTED', 'VIEW_RESTRICTED']),
});

/** A sign-in page instead of an answer: nothing Shellie asks for is HTML. */
const isHtml = (res: Response) =>
  (res.headers.get('content-type') ?? '').startsWith('text/html');
const isRedirect = (status: number) => status >= 300 && status < 400;

/** One Confluence Cloud site, read with one person's sign-in. */
export class ConfluenceClient {
  private readonly authorization: string;

  constructor(
    private readonly signIn: ConfluenceSignIn,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly wait: (ms: number) => Promise<void> = sleep,
  ) {
    const { email, token } = signIn;
    this.authorization = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  }

  /**
   * Throws unless the sign-in is accepted. A wrong or expired token is not refused: Confluence answers as to an
   * anonymous visitor, with 404 or, on a site open to all, with only what everyone may see.
   */
  async check(tries = MAX_TRIES): Promise<void> {
    const orNull = async <T>(asked: Promise<T>): Promise<T | null> => {
      try {
        return await asked;
      } catch (e) {
        if (e instanceof ConfluenceError && HIDDEN.has(e.status ?? 0))
          return null;
        throw e;
      }
    };
    const me = await orNull(
      this.json(
        '/wiki/rest/api/user/current',
        z.object({ type: z.string() }),
        tries,
      ),
    );
    if (me && me.type !== 'anonymous') return;
    // A token with scopes may read spaces and not be told whose it is.
    const reads =
      !me &&
      (await orNull(
        this.json('/wiki/api/v2/spaces?limit=1', z.object({}), tries),
      ));
    if (!reads) throw this.refused();
  }

  spaces(): Promise<Space[]> {
    return this.list('/wiki/api/v2/spaces?limit=250', SpaceSchema);
  }

  /** Every current page of a space, with its text in storage format. */
  pages(spaceId: string): Promise<Page[]> {
    return this.list(
      `/wiki/api/v2/spaces/${encodeURIComponent(spaceId)}/pages?status=current&body-format=storage&limit=250`,
      PageSchema,
    );
  }

  /** Every current page of a space, without its text: what a person chooses from. */
  pageTitles(spaceId: string): Promise<Container[]> {
    return this.list(
      `/wiki/api/v2/spaces/${encodeURIComponent(spaceId)}/pages?status=current&limit=250`,
      ContainerSchema,
    );
  }

  /** The page's status ('current', 'trashed', 'archived') and space, or null when it cannot be found. */
  async pageState(
    id: string,
  ): Promise<{ status: string; spaceId: string } | null> {
    try {
      return await this.json(
        this.pathOf('page', id),
        z.object({ status: z.string(), spaceId: z.string() }),
      );
    } catch (e) {
      if (e instanceof ConfluenceError && e.kind === 'not-found') return null;
      throw e;
    }
  }

  container(
    type: Exclude<ParentType, 'other'>,
    id: string,
  ): Promise<Container> {
    return this.json(this.pathOf(type, id), ContainerSchema);
  }

  /** Whether only some people may view it, by a restriction of its own: an inherited one is not reported. */
  async restricted(type: ParentType, id: string): Promise<boolean> {
    if (type === 'other') return true;
    const { state } = await this.json(
      `${this.pathOf(type, id)}/restriction-state`,
      RestrictionSchema,
    );
    return state === 'VIEW_RESTRICTED';
  }

  attachments(pageId: string): Promise<Attachment[]> {
    return this.list(
      `${this.pathOf('page', pageId)}/attachments?limit=250`,
      AttachmentSchema,
    );
  }

  async download(a: Attachment): Promise<Buffer> {
    const { apiBase } = this.signIn;
    let url = `${apiBase}/wiki${a.downloadLink}`;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // The file itself is on another host, which must not get the sign-in.
      const res = await this.send(url, url.startsWith(`${apiBase}/`));
      if (res.ok) {
        if (isHtml(res)) throw this.refused();
        return this.bytes(res);
      }
      const location = res.headers.get('location');
      if (!isRedirect(res.status) || !location) throw this.failure(res, url);
      const next = new URL(location, url);
      if (next.protocol !== 'https:') break;
      url = next.href;
    }
    throw new ConfluenceError(
      'http',
      'Confluence sent the download to an address that is not safe to follow',
    );
  }

  private pathOf(type: Exclude<ParentType, 'other'>, id: string): string {
    return `/wiki/api/v2/${PATHS[type]}/${encodeURIComponent(id)}`;
  }

  /** Every part of a list. Its `next` is a path on the site, also through the gateway. */
  private async list<T>(first: string, item: z.ZodType<T>): Promise<T[]> {
    const schema = z.object({
      results: z.array(item),
      _links: z.object({ next: z.string().optional() }).optional(),
    });
    const out: T[] = [];
    for (let path: string | undefined = first; path;) {
      if (!path.startsWith('/wiki/'))
        throw new ConfluenceError(
          'http',
          'Confluence continued a list at an address that is not on the site',
        );
      const part: z.infer<typeof schema> = await this.json(path, schema);
      for (const x of part.results) out.push(x);
      path = part._links?.next;
    }
    return out;
  }

  private async json<T>(
    path: string,
    schema: z.ZodType<T>,
    tries = MAX_TRIES,
  ): Promise<T> {
    const url = `${this.signIn.apiBase}${path}`;
    const res = await this.send(url, true, tries);
    if (!res.ok) throw this.failure(res, url);
    if (isHtml(res)) throw this.refused();
    let body: unknown;
    try {
      body = JSON.parse((await this.bytes(res)).toString('utf8'));
    } catch (e) {
      if (e instanceof ConfluenceError) throw e;
      body = undefined;
    }
    const parsed = schema.safeParse(body);
    if (parsed.success) return parsed.data;
    throw new ConfluenceError(
      'http',
      `Confluence gave an answer Shellie does not understand for ${new URL(url).pathname}`,
    );
  }

  /** One request, tried again when Confluence is busy or the connection drops. */
  private async send(
    url: string,
    signedIn: boolean,
    tries = MAX_TRIES,
  ): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: signedIn ? { authorization: this.authorization } : {},
        });
      } catch {
        if (attempt >= tries) throw this.unreachable();
        await this.wait(DEFAULT_WAIT_MS);
        continue;
      }
      if (!PASSING.has(res.status) || attempt >= tries) return res;
      const asked = Number(res.headers.get('retry-after') || Number.NaN);
      const ms = Number.isFinite(asked)
        ? Math.max(0, asked * 1000)
        : DEFAULT_WAIT_MS;
      if (ms > MAX_WAIT_MS) return res;
      await this.wait(ms);
    }
  }

  private async bytes(res: Response): Promise<Buffer> {
    try {
      return Buffer.from(await res.arrayBuffer());
    } catch {
      throw this.unreachable();
    }
  }

  private failure(res: Response, url: string): ConfluenceError {
    const { status } = res;
    if (status === 401 || isRedirect(status)) return this.refused();
    if (status === 429)
      return new ConfluenceError(
        'rate-limited',
        'Confluence is limiting requests; try again later',
        status,
      );
    return new ConfluenceError(
      status === 404 ? 'not-found' : 'http',
      `Confluence answered ${status} for ${new URL(url).pathname}`,
      status,
    );
  }

  private refused(): ConfluenceError {
    return new ConfluenceError(
      'unauthorized',
      `${this.host} did not accept the sign-in`,
      401,
    );
  }

  private unreachable(): ConfluenceError {
    return new ConfluenceError('unreachable', `Could not reach ${this.host}`);
  }

  private get host(): string {
    return new URL(this.signIn.siteUrl).host;
  }
}

/**
 * Tries a sign-in: on the site itself, then through Atlassian's gateway, the only way in for a token with scopes.
 * Returns what worked.
 */
export async function connectSite(
  input: { siteUrl: string; email: string; token: string },
  fetchImpl: typeof fetch = fetch,
): Promise<ConfluenceSignIn> {
  const attempt = async (apiBase: string): Promise<ConfluenceSignIn> => {
    const signIn = { ...input, apiBase };
    // Somebody is waiting for the answer: no second tries.
    await new ConfluenceClient(signIn, fetchImpl).check(1);
    return signIn;
  };
  try {
    return await attempt(input.siteUrl);
  } catch (e) {
    if (!(e instanceof ConfluenceError && e.kind === 'unauthorized')) throw e;
    const cloudId = await cloudIdOf(input.siteUrl, fetchImpl);
    if (!cloudId) throw e;
    return attempt(`https://api.atlassian.com/ex/confluence/${cloudId}`);
  }
}

/** The site's id at the gateway, which Atlassian gives without a sign-in; null when it does not. */
async function cloudIdOf(
  siteUrl: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  try {
    const res = await fetchImpl(`${siteUrl}/_edge/tenant_info`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const parsed = z
      .object({ cloudId: z.string().regex(/^[\w-]+$/) })
      .safeParse(await res.json());
    return parsed.success ? parsed.data.cloudId : null;
  } catch {
    return null;
  }
}
