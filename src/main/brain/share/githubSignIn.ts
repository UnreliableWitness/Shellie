/**
 * The machine's one GitHub sign-in made inside Shellie (the device flow), and what GitHub's API says the signed-in
 * account may do with a repo: git alone answers "not found" for a wrong account, an invitation not yet accepted
 * and a mistyped address alike.
 */
import { z } from 'zod';
import { errorMessage } from '../../../shared/errors';
import type { BrainRepoSignIn } from '../../../shared/brain';
import { repoFullName, type RepoAddress } from '../../../shared/brainShare';
import type {
  GithubSignInState,
  JoinGithub,
  RepoProblem,
} from '../../../shared/githubApp';
import type { TelemetryProps } from '../../../shared/telemetry';
import type { FlowEnd } from '../../github/deviceFlow';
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
  /** The token once decrypted, kept in memory: every network git command of a brain signed in this way asks it. */
  private plain: string | null = null;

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
    return (this.plain ??= await this.crypto.decrypt(
      Buffer.from(s.token, 'base64'),
    ));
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
    this.plain = token;
  }

  async clear(): Promise<void> {
    this.plain = null;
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
const API_TIMEOUT_MS = 15_000;
const RATE_LIMITED =
  'GitHub is not answering just now (too many requests). Try again in a few minutes.';

export function githubApi(fetchFn: typeof fetch = fetch): GithubApi {
  const call = (token: string, path: string, method = 'GET') =>
    fetchFn(`${API}${path}`, {
      method,
      // A GitHub that does not answer must not hold up a sync or a join page.
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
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
          const invited = await invitation(token, repoFullName(repo));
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

/** The store and the API, as joining and syncing use them. */
export type GithubAccess = {
  store: Pick<GithubSignInStore, 'user' | 'token' | 'clear'>;
  api: GithubApi;
};

/**
 * What a join preview says about Shellie's GitHub sign-in for a github.com repo, given what the sign-in search
 * found; null when another sign-in opens the repo (nothing to say). A `problem`, or no signed-in account while
 * nothing opens the repo, means the person cannot join yet. A read-only account is caught here: `git ls-remote`
 * opens for it, the first push would not.
 */
export async function joinGithubInfo(
  gh: GithubAccess,
  repo: Pick<RepoAddress, 'owner' | 'name'>,
  found:
    | { needsToken: true }
    | { needsToken?: false; signIn: BrainRepoSignIn | null },
): Promise<JoinGithub | null> {
  if (!found.needsToken && found.signIn?.kind !== 'shellie') return null;
  const name = repoFullName(repo);
  const user = gh.store.user();
  const token = user ? await gh.store.token().catch(() => null) : null;
  const p: RepoProblem =
    user && token ? await gh.api.diagnose(token, repo) : { kind: 'signedOut' };
  if (!found.needsToken)
    // Git opens it: only an account that cannot push is stopped; a check that could not run stops nothing.
    return p.kind === 'readOnly'
      ? { repo: name, user, problem: p }
      : { repo: name, user };
  if (p.kind === 'signedOut') {
    await gh.store.clear();
    return { repo: name, user: null };
  }
  return {
    repo: name,
    user,
    problem:
      p.kind === 'ok'
        ? {
            kind: 'failed',
            message: `GitHub says ${user} can open this repo, but git could not. Try again in a moment.`,
          }
        : p,
  };
}

/**
 * For a sync the server refused, or that could not reach its repo: whether the brain's sign-in is Shellie's own
 * and has ended (it is forgotten then). Null: another kind of sign-in, or GitHub could not be asked.
 * Without its sign-in such a brain syncs as git is on the machine, and another account there is answered
 * "repository not found", which is why "can't reach" is asked about too.
 */
export async function signInEnded(
  gh: GithubAccess,
  brain: { sharing?: { signIn?: BrainRepoSignIn | null } | null },
): Promise<boolean | null> {
  if (brain.sharing?.signIn?.kind !== 'shellie') return null;
  // Nobody signed in (forgotten earlier, or "Use another account"): ended, without asking GitHub.
  if (!gh.store.user()) return true;
  const token = await gh.store.token();
  if (token && (await gh.api.login(token)) !== null) return false;
  await gh.store.clear();
  return true;
}

type StartedFlow = {
  userCode: string;
  verificationUri: string;
  finished: Promise<FlowEnd>;
};

export type GithubSignInDeps = {
  flow: { start(scope: string): Promise<StartedFlow>; cancel(): void };
  store: GithubAccess['store'] & Pick<GithubSignInStore, 'set'>;
  api: GithubApi;
  openExternal: (url: string) => Promise<void>;
  broadcast: (state: GithubSignInState) => void;
  event: (name: string, props?: TelemetryProps) => void;
};

export type GithubSignIn = GithubAccess & {
  /** Asks GitHub a code, opens its page in the browser and follows the flow; states go out by `broadcast`. */
  start(): Promise<{ userCode: string; verificationUri: string }>;
  cancel(): void;
  /** The waiting flow's page once more (the person closed the tab). */
  openPage(): Promise<void>;
  /** Forgets the sign-in on this machine; GitHub keeps the grant until the person revokes it there. */
  signOut(): Promise<void>;
  acceptInvitation(invitationId: number): Promise<void>;
};

/** Only GitHub's own pages are opened: the address comes from a network answer. */
const isGithubPage = (url: string): boolean =>
  /^https:\/\/github\.com\//i.test(url);

/** The sign-in as the IPC handlers drive it. The token stays in main: states and events never carry it. */
export function createGithubSignIn(d: GithubSignInDeps): GithubSignIn {
  /**
   * The sign-in under way, from the click on: `page` is null while GitHub is still asked a code. An older one
   * finds itself replaced (`mine !== current`) and does nothing more.
   */
  let current: { page: string | null } | null = null;
  const end = (state: GithubSignInState, outcome: string) => {
    current = null;
    d.broadcast(state);
    d.event('brain.githubSignIn', { outcome });
  };
  const open = async (url: string) => {
    if (isGithubPage(url)) await d.openExternal(url).catch(() => undefined);
  };
  return {
    store: d.store,
    api: d.api,
    start: async () => {
      const mine = (current = { page: null as string | null });
      const s = await d.flow.start('repo');
      // Cancelled, or started again, while GitHub was asked: no page opens, and nothing is waited for.
      if (mine !== current) throw new Error('The sign-in was cancelled');
      mine.page = s.verificationUri;
      await open(s.verificationUri);
      d.broadcast({
        state: 'waiting',
        userCode: s.userCode,
        verificationUri: s.verificationUri,
      });
      void s.finished.then(async (e) => {
        if (mine !== current) return;
        if (!('token' in e)) {
          end(e, e.state);
          return;
        }
        try {
          const user = await d.api.login(e.token);
          if (!user) throw new Error('GitHub did not say who signed in');
          if (mine !== current) return;
          await d.store.set(user, e.token);
          end({ state: 'done', user }, 'done');
        } catch (err) {
          end({ state: 'failed', message: errorMessage(err) }, 'failed');
        }
      });
      return { userCode: s.userCode, verificationUri: s.verificationUri };
    },
    cancel: () => {
      if (!current) return;
      d.flow.cancel();
      end({ state: 'cancelled' }, 'cancelled');
    },
    openPage: async () => {
      if (current?.page) await open(current.page);
    },
    signOut: async () => {
      await d.store.clear();
    },
    acceptInvitation: async (invitationId) => {
      const token = await d.store.token();
      if (!token) throw new Error('Sign in to GitHub first');
      await d.api.accept(token, invitationId);
    },
  };
}
