import { TrackerError, TrackerRateLimited } from '../TrackerError';

const API = 'https://api.github.com';
const TIMEOUT_MS = 15_000;
/** A job's log can be large: it gets longer to arrive, and only its end is kept (where a failure is). */
const DOWNLOAD_TIMEOUT_MS = 120_000;
export const DOWNLOAD_MAX_BYTES = 4 * 1024 * 1024;

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface GraphqlError {
  type?: string;
  message?: string;
}

/** A small GitHub API client over fetch: REST, paging and GraphQL, errors as TrackerError. */
export class GitHubClient {
  private lastScopes: string[] | null = null;

  constructor(
    private readonly token: () => Promise<string>,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  /** Scopes of the token, from the last answer's `x-oauth-scopes`; null when GitHub sent none. */
  scopes(): string[] | null {
    return this.lastScopes;
  }

  async rest<T>(method: Method, path: string, body?: unknown): Promise<T> {
    const res = await this.send(`${API}${path}`, method, body);
    return (await this.parse(res)) as T;
  }

  async restAll<T>(path: string, max = 1000): Promise<T[]> {
    const out: T[] = [];
    const paged = path.includes('per_page=')
      ? path
      : `${path}${path.includes('?') ? '&' : '?'}per_page=100`;
    let url: string | null = `${API}${paged}`;
    while (url && out.length < max) {
      const res = await this.send(url, 'GET');
      const page = await this.parse(res);
      if (Array.isArray(page)) out.push(...(page as T[]));
      const next = nextLink(res.headers.get('link'));
      // The token goes only to GitHub's own API, whatever a Link header says.
      url = next?.startsWith(`${API}/`) ? next : null;
    }
    return out.slice(0, max);
  }

  /**
   * A file GitHub keeps elsewhere (a job's log): the API answers with a redirect to a short-lived address that
   * needs no token, which is fetched without one. The text as it is.
   */
  async download(path: string): Promise<string> {
    const res = await this.send(`${API}${path}`, 'GET', undefined, 'manual');
    if (res.status >= 300 && res.status < 400) {
      const at = res.headers.get('location');
      await res.body?.cancel().catch(() => undefined);
      if (!at?.startsWith('https://'))
        throw new TrackerError(
          'http',
          'GitHub sent an answer Shellie could not read.',
          res.status,
        );
      let file: Response;
      try {
        // The address carries its own access: the token stays with GitHub's API.
        file = await this.fetchImpl(at, {
          signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
          headers: { 'User-Agent': 'Shellie' },
        });
      } catch {
        throw unreachable();
      }
      if (!file.ok) throw this.httpError(file, undefined);
      return tail(file, DOWNLOAD_MAX_BYTES).catch(() => {
        throw unreachable();
      });
    }
    if (!res.ok) {
      await this.parse(res);
    }
    return res.text().catch(() => {
      throw unreachable();
    });
  }

  async graphql<T>(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<T>;
  /** With `partial`, an answer with data and errors beside it is returned whole, not thrown. */
  async graphql<T>(
    query: string,
    variables: Record<string, unknown> | undefined,
    opts: { partial: true },
  ): Promise<{ data: T; errors: GraphqlError[] }>;
  async graphql<T>(
    query: string,
    variables?: Record<string, unknown>,
    opts?: { partial: true },
  ): Promise<T | { data: T; errors: GraphqlError[] }> {
    const res = await this.send(`${API}/graphql`, 'POST', { query, variables });
    const json = (await this.parse(res)) as
      | { data?: T | null; errors?: GraphqlError[] }
      | undefined;
    const errors = json?.errors;
    if (opts?.partial && json?.data)
      return { data: json.data, errors: errors ?? [] };
    if (errors && errors.length > 0) throw graphqlError(errors[0]);
    return json?.data as T;
  }

  private async send(
    url: string,
    method: Method,
    body?: unknown,
    redirect: RequestRedirect = 'follow',
  ): Promise<Response> {
    const token = await this.token();
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        // A GitHub that does not answer must not hang a screen.
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'Shellie',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw unreachable();
    }
    const scopes = res.headers.get('x-oauth-scopes');
    this.lastScopes =
      scopes === null
        ? null
        : scopes
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    return res;
  }

  /** The parsed JSON body, or undefined when there is none; throws a TrackerError on a failed status. */
  private async parse(res: Response): Promise<unknown> {
    let text: string;
    try {
      text = await res.text();
    } catch {
      // A failed status keeps its meaning without a body.
      if (res.ok) throw unreachable();
      text = '';
    }
    let json: unknown;
    let unreadable = false;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        unreadable = true;
      }
    }
    if (!res.ok) throw this.httpError(res, json);
    if (unreadable)
      throw new TrackerError(
        'http',
        'GitHub sent an answer Shellie could not read.',
        res.status,
      );
    return json;
  }

  private httpError(res: Response, json: unknown): TrackerError {
    const { status } = res;
    const body = json as { message?: unknown; errors?: unknown } | undefined;
    const given = body?.message;
    let message =
      typeof given === 'string' && given
        ? given
        : `GitHub answered ${status}. Try again.`;
    if ((status === 409 || status === 422) && Array.isArray(body?.errors)) {
      const texts = (body.errors as unknown[])
        .map((e) => (e as { message?: unknown } | null)?.message)
        .filter((m): m is string => typeof m === 'string' && m !== '');
      if (texts.length > 0) message = `${message}: ${texts.join(' ')}`;
    }
    if (status === 401)
      return new TrackerError(
        'unauthorized',
        'GitHub rejected the token. Sign in again.',
        status,
      );
    if (status === 403 || status === 429) {
      const sso = res.headers.get('x-github-sso');
      if (sso !== null) {
        const url = /url=(\S+?)(?:[;,]|$)/.exec(sso)?.[1];
        return new TrackerError(
          'unauthorized',
          url
            ? `Authorise this token for the organization: ${url}`
            : "Authorise this token for the organization in GitHub's token settings.",
          status,
          'sso',
        );
      }
      const retryAfter = res.headers.get('retry-after');
      if (
        res.headers.get('x-ratelimit-remaining') === '0' ||
        retryAfter !== null ||
        status === 429
      ) {
        return new TrackerRateLimited(
          `GitHub's request limit is reached. Try again at ${this.resumeTime(res.headers)}.`,
          status,
        );
      }
      return new TrackerError('http', message, status);
    }
    if (status === 404) return new TrackerError('not-found', message, status);
    if (status === 409 || status === 422)
      return new TrackerError('conflict', message, status);
    return new TrackerError('http', message, status);
  }

  private resumeTime(headers: Headers): string {
    const retryAfter = Number(headers.get('retry-after'));
    const reset = Number(headers.get('x-ratelimit-reset'));
    let at = this.now() + 60_000;
    if (headers.get('retry-after') !== null && Number.isFinite(retryAfter)) {
      at = this.now() + retryAfter * 1000;
    } else if (
      headers.get('x-ratelimit-reset') !== null &&
      Number.isFinite(reset)
    ) {
      at = reset * 1000;
    }
    return new Date(at).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}

function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (m) return m[1];
  }
  return null;
}

function graphqlError(e: GraphqlError): TrackerError {
  const message = e.message || 'GitHub could not answer that request.';
  if (e.type === 'NOT_FOUND') return new TrackerError('not-found', message);
  if (e.type === 'INSUFFICIENT_SCOPES') {
    // "... requires one of the following scopes: ['read:project'], but your token has only been granted ..."
    const wanted = /following scopes: \[([^\]]*)\]/.exec(message)?.[1];
    const scopes = wanted?.match(/[\w:]+/g) ?? [];
    return new TrackerError(
      'unauthorized',
      scopes.length > 0
        ? `The token is missing these scopes: ${scopes.join(', ')}. Make a token with them, then update it.`
        : message,
      undefined,
      'scopes',
    );
  }
  if (e.type === 'FORBIDDEN' && /saml/i.test(message))
    return new TrackerError('unauthorized', message, undefined, 'sso');
  return new TrackerError('http', message);
}

function unreachable(): TrackerError {
  return new TrackerError(
    'unreachable',
    'Could not reach GitHub. Check your connection and try again.',
  );
}

/**
 * The last `max` bytes of a body, from the start of a line: read as it comes, so a large log is never held whole.
 */
async function tail(res: Response, max: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    while (chunks.length > 1 && size - chunks[0].byteLength >= max) {
      size -= chunks[0].byteLength;
      chunks.shift();
      cut = true;
    }
  }
  let bytes = Buffer.concat(chunks);
  if (bytes.byteLength > max) {
    bytes = bytes.subarray(bytes.byteLength - max);
    cut = true;
  }
  const text = bytes.toString('utf8');
  if (!cut) return text;
  // The first line was cut through: it starts after the first line break.
  const nl = text.indexOf('\n');
  return nl === -1 ? text : text.slice(nl + 1);
}
