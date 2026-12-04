/**
 * The machine's one GitHub sign-in made inside Shellie (the device flow), and what GitHub's API says the signed-in
 * account may do with a repo: git alone answers "not found" for a wrong account, an invitation not yet accepted
 * and a mistyped address alike.
 */
import { z } from 'zod';
import { errorMessage } from '../../../shared/errors';
import type { RepoProblem } from '../../../shared/githubApp';
import {
  TokenUnavailableError,
  type TokenCrypto,
} from '../../services/ConnectionStore';
import { JsonFileStore } from '../../usage/JsonFileStore';

const FileSchema = z.object({
  version: z.literal(1),
  signIn: z.object({ user: z.string(), token: z.string() }).nullable(),
});

/** `github-sign-in.json`: the account's name in clear, its token encrypted with safeStorage. */
export class GithubSignInStore {
  private readonly store: JsonFileStore<z.infer<typeof FileSchema>>;

  constructor(
    filePath: string,
    private readonly crypto: TokenCrypto,
  ) {
    this.store = new JsonFileStore(filePath, FileSchema, () => ({
      version: 1,
      signIn: null,
    }));
  }

  load(): Promise<{ recovered: boolean; backup?: string }> {
    return this.store.load();
  }

  /** The signed-in account, or null. */
  user(): string | null {
    return this.store.value.signIn?.user ?? null;
  }

  async token(): Promise<string | null> {
    const s = this.store.value.signIn;
    if (!s) return null;
    return this.crypto.decrypt(Buffer.from(s.token, 'base64'));
  }

  async set(user: string, token: string): Promise<void> {
    if (!(await this.crypto.available()))
      throw new TokenUnavailableError(
        'Token encryption is not available on this machine; the GitHub sign-in was not saved',
      );
    const c = (await this.crypto.encrypt(token)).toString('base64');
    await this.store.update((f) => {
      f.signIn = { user, token: c };
    });
  }

  async clear(): Promise<void> {
    if (!this.store.value.signIn) return;
    await this.store.update((f) => {
      f.signIn = null;
    });
  }
}

export type GithubApi = {
  /** The account a token belongs to; null when GitHub no longer takes the token. */
  login(token: string): Promise<string | null>;
  diagnose(
    token: string,
    repo: { owner: string; name: string },
  ): Promise<RepoProblem>;
  accept(token: string, invitationId: number): Promise<void>;
};

const API = 'https://api.github.com';
const RATE_LIMITED =
  'GitHub is not answering just now (too many requests). Try again in a few minutes.';

export function githubApi(fetchFn: typeof fetch = fetch): GithubApi {
  const call = (token: string, path: string, method = 'GET') =>
    fetchFn(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Shellie',
      },
    });
  const json = async (res: Response): Promise<unknown> =>
    res.json().catch(() => null);

  /** A waiting invitation to the repo, if the account has one. */
  const invitation = async (
    token: string,
    fullName: string,
  ): Promise<{ invitationId: number; inviter: string } | null> => {
    const res = await call(token, '/user/repository_invitations?per_page=100');
    if (!res.ok) return null;
    const list = await json(res);
    if (!Array.isArray(list)) return null;
    for (const raw of list) {
      const i = raw as {
        id?: unknown;
        repository?: { full_name?: unknown };
        inviter?: { login?: unknown };
      };
      if (
        typeof i.id === 'number' &&
        typeof i.repository?.full_name === 'string' &&
        i.repository.full_name.toLowerCase() === fullName.toLowerCase()
      )
        return {
          invitationId: i.id,
          inviter:
            typeof i.inviter?.login === 'string' ? i.inviter.login : 'Someone',
        };
    }
    return null;
  };

  return {
    login: async (token) => {
      const res = await call(token, '/user');
      if (res.status === 401) return null;
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const body = (await json(res)) as { login?: unknown } | null;
      return typeof body?.login === 'string' ? body.login : null;
    },
    diagnose: async (token, repo) => {
      try {
        const res = await call(
          token,
          `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`,
        );
        if (res.status === 401) return { kind: 'signedOut' };
        if (res.ok) {
          const body = (await json(res)) as {
            permissions?: { push?: unknown };
          } | null;
          return body?.permissions?.push === true
            ? { kind: 'ok' }
            : { kind: 'readOnly' };
        }
        if (res.status === 403 || res.status === 429) {
          const sso = res.headers.get('x-github-sso');
          if (sso)
            return { kind: 'sso', url: /url=(\S+)/.exec(sso)?.[1] ?? null };
          if (
            res.status === 429 ||
            res.headers.get('x-ratelimit-remaining') === '0'
          )
            return { kind: 'failed', message: RATE_LIMITED };
          const body = (await json(res)) as { message?: unknown } | null;
          if (
            typeof body?.message === 'string' &&
            /OAuth App access restrictions/i.test(body.message)
          )
            return { kind: 'appRestricted' };
          return { kind: 'noAccess' };
        }
        if (res.status === 404) {
          const invited = await invitation(token, `${repo.owner}/${repo.name}`);
          return invited
            ? { kind: 'invited', ...invited }
            : { kind: 'noAccess' };
        }
        return { kind: 'failed', message: `GitHub answered ${res.status}` };
      } catch (e) {
        return {
          kind: 'failed',
          message: `Can't reach GitHub: ${errorMessage(e)}`,
        };
      }
    },
    accept: async (token, invitationId) => {
      const res = await call(
        token,
        `/user/repository_invitations/${invitationId}`,
        'PATCH',
      );
      if (!res.ok)
        throw new Error(
          `The invitation could not be accepted (GitHub answered ${res.status}). Accept it on github.com/notifications instead.`,
        );
    },
  };
}
