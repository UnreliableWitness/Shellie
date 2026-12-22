/**
 * How git signs in to a shared brain's repo on a host of the person's own (GitHub, …). Git as it is on the machine
 * comes first; a machine signed in with another account (two GitHub accounts, the credential helper holding the
 * wrong one) is answered "not found", so each account the GitHub CLI knows is tried next, and a typed token last.
 * A token reaches git as an `http.<url>.extraHeader` through its environment, never its command line.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { errorMessage } from '../../../shared/errors';
import type { Brain, BrainRepoSignIn } from '../../../shared/brain';
import {
  parseRepoUrl,
  sharedOnGithub,
  type RepoAddress,
} from '../../../shared/brainShare';
import { GITHUB_HOST } from '../../../shared/githubApp';
import { isGitAuthFailure } from '../../../shared/gitAuth';
import type { Platform } from '../../platform/Platform';
import { runProbe, type ProbeRunner } from '../../services/agentDetector';
import {
  TokenUnavailableError,
  type TokenCrypto,
} from '../../services/ConnectionStore';
import { GitError, type GitClient } from '../../services/GitClient';
import { extraHeaderEnv, type GitAuth } from '../../services/gitAuth';
import { GIT_MISSING } from '../../services/gitBinary';
import { samePath } from '../../paths';
import { JsonFileStore } from '../../usage/JsonFileStore';

/**
 * For git run while finding or using a sign-in: nothing may ask the person. Without GCM_INTERACTIVE, Git Credential
 * Manager (Git for Windows) opens its GitHub sign-in window on every call an account cannot open, again and again,
 * before the GitHub CLI's accounts or a typed token are tried.
 */
export const NO_PROMPT = {
  GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
  GCM_INTERACTIVE: 'never',
};
const GH_TIMEOUT_MS = 15_000;
const GH_TOKEN_TTL_MS = 10 * 60_000;

/** The GitHub CLI's accounts on this machine, and the token of one. */
type GhCli = {
  accounts(host: string): Promise<string[]>;
  token(host: string, user: string): Promise<string | null>;
};

/** Typed tokens, encrypted, per brain. */
type RepoTokens = {
  get(brainId: string): Promise<string | null>;
  set(brainId: string, token: string): Promise<void>;
  delete(brainId: string): Promise<void>;
};

/** The machine's GitHub sign-in made inside Shellie (`GithubSignInStore`); `user()` null: nobody is signed in. */
type ShellieGithub = {
  user(): string | null;
  token(): Promise<string | null>;
};

export type RepoSignInDeps = {
  gh: GhCli;
  tokens: RepoTokens;
  /** Absent: Shellie's own sign-in is not offered (no GitHub app in this build). */
  github?: ShellieGithub;
};

/** The header's scope: every repo of that owner on that host. Null for ssh: a token is for https. */
const scopeOf = (repo: RepoAddress): string | null =>
  /^https:\/\//i.test(repo.remoteUrl)
    ? `https://${repo.host}/${repo.owner}/`
    : null;

/** Whether Shellie's own GitHub sign-in is for this repo: github.com, over https. */
export const shellieSignInApplies = (repo: RepoAddress): boolean =>
  repo.host.toLowerCase() === GITHUB_HOST && scopeOf(repo) !== null;

/** Git's environment for a token on an https repo (GitHub and GitLab take any user name with a token as password). */
export function tokenEnv(
  repo: RepoAddress,
  token: string,
): Record<string, string> {
  const scope = scopeOf(repo);
  return scope
    ? {
        ...extraHeaderEnv(scope, token, process.env, 'x-access-token'),
        GCM_INTERACTIVE: 'never',
      }
    : {};
}

/** Git answered that it may not, or cannot, see the repo: a private repo is "not found" to the wrong account. */
const isAccessFailure = (e: unknown): boolean => {
  const stderr = e instanceof GitError ? e.stderr : '';
  return (
    isGitAuthFailure(stderr) ||
    /repository not found|permission denied|could not read from remote|returned error: 404|unable to get password/i.test(
      stderr,
    )
  );
};

/** Why git could not reach a repo of the person's own, in words that say what to do. */
export function cantReach(repo: RepoAddress, e: unknown): string {
  const stderr = e instanceof GitError ? e.stderr.trim() : '';
  const where = `${repo.owner}/${repo.name} on ${repo.host}`;
  if (stderr === GIT_MISSING) return GIT_MISSING;
  if (isAccessFailure(e))
    return `Git on this machine can't open ${where}. Check the address and that you have access, and sign git in to ${repo.host} (for GitHub: "gh auth login", or Git Credential Manager).`;
  return `Can't reach ${where}: ${stderr || errorMessage(e)}`;
}

export type FoundSignIn = {
  /** Null: git as it is on the machine. */
  signIn: BrainRepoSignIn | null;
  env: Record<string, string>;
  /** `git ls-remote --heads`: empty for a repo with nothing in it. */
  heads: string;
};

/** Nothing here opens the repo; `tried` names what was tried, for the person to read. */
type NeedsToken = { needsToken: true; tried: string[] };

/** The repo's heads as `env` signs git in; nothing asks the person. */
const headsOf = (
  git: GitClient,
  cwd: string,
  repo: RepoAddress,
  env: Record<string, string>,
) =>
  git.run(cwd, ['ls-remote', '--heads', '--', repo.remoteUrl], {
    timeoutMs: git.fetchTimeoutMs,
    env: { ...NO_PROMPT, ...env },
  });

/**
 * Whether `env` lets git add to the repo: an account that may only read opens it for `ls-remote` all the same. Asked
 * with a dry run, which sends nothing; the server refuses a reader before that. A check that could not run says yes.
 */
async function mayPush(
  git: GitClient,
  repo: RepoAddress,
  env: Record<string, string>,
): Promise<boolean> {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-write-'));
  try {
    await git.run(scratch, ['init', '--quiet']);
    await git.run(
      scratch,
      [
        'push',
        '--dry-run',
        '--no-verify',
        '--',
        repo.remoteUrl,
        ':refs/heads/shellie-write-check',
      ],
      { timeoutMs: git.fetchTimeoutMs, env: { ...NO_PROMPT, ...env } },
    );
    return true;
  } catch (e) {
    return !isAccessFailure(e);
  } finally {
    await fs
      .rm(scratch, { recursive: true, force: true, maxRetries: 5 })
      .catch(() => undefined);
  }
}

/** Opens an https repo with that token alone; null when it may not. Any other failure throws, in words. */
export async function openWithToken(
  git: GitClient,
  cwd: string,
  repo: RepoAddress,
  token: string,
): Promise<Pick<FoundSignIn, 'env' | 'heads'> | null> {
  const env = tokenEnv(repo, token);
  try {
    return { env, heads: await headsOf(git, cwd, repo, env) };
  } catch (e) {
    if (isAccessFailure(e)) return null;
    throw new Error(cantReach(repo, e));
  }
}

/**
 * Finds a sign-in that opens the repo: the typed `token` alone when one is given; else git as it is, then each
 * GitHub CLI account of the host, then (github.com) the sign-in made inside Shellie. `needsToken`: an https repo nothing here can open, so the person types a token.
 * With `write`, one that may only read is passed over (a typed token is taken as it is).
 * A failure that is not about access (offline, a wrong host) throws at once, as does a repo over ssh nothing opens.
 */
export async function findSignIn(
  d: RepoSignInDeps | undefined,
  git: GitClient,
  cwd: string,
  repo: RepoAddress,
  token?: string,
  o: { write?: boolean } = {},
): Promise<(FoundSignIn & { needsToken?: false }) | NeedsToken> {
  const heads = (env: Record<string, string>) => headsOf(git, cwd, repo, env);
  const typed = token?.trim();
  const https = scopeOf(repo) !== null;
  if (typed && https) {
    const env = tokenEnv(repo, typed);
    try {
      return { signIn: { kind: 'token' }, env, heads: await heads(env) };
    } catch (e) {
      if (!isAccessFailure(e)) throw new Error(cantReach(repo, e));
      throw new Error(
        `That token can't open ${repo.owner}/${repo.name} on ${repo.host}. It needs read and write access to the repo's contents.`,
      );
    }
  }
  const takes = async (env: Record<string, string>) =>
    !o.write || (await mayPush(git, repo, env));
  let first: unknown = null;
  try {
    const found = { signIn: null, env: {}, heads: await heads({}) };
    if (await takes({})) return found;
  } catch (e) {
    if (!isAccessFailure(e) || !https || !d)
      throw new Error(cantReach(repo, e));
    first = e;
  }
  const tried = ['git as it is signed in on this machine'];
  if (!d) return { needsToken: true, tried };
  const accounts = await d.gh.accounts(repo.host).catch(() => []);
  if (!accounts.length)
    tried.push(`the GitHub CLI (no account for ${repo.host} found)`);
  // The sign-ins that carry a token, in the order they are tried.
  const candidates: {
    signIn: BrainRepoSignIn;
    label: string;
    token: () => Promise<string | null>;
  }[] = accounts.map((user) => ({
    signIn: { kind: 'gh', user },
    label: `the GitHub CLI account ${user}`,
    token: () => d.gh.token(repo.host, user),
  }));
  const shellieUser = shellieSignInApplies(repo) ? d.github?.user() : null;
  if (shellieUser && d.github)
    candidates.push({
      signIn: { kind: 'shellie', user: shellieUser },
      label: `Shellie's GitHub sign-in as ${shellieUser}`,
      token: d.github.token,
    });
  for (const c of candidates) {
    tried.push(c.label);
    const t = await c.token().catch(() => null);
    if (!t) continue;
    const env = tokenEnv(repo, t);
    try {
      const found = { signIn: c.signIn, env, heads: await heads(env) };
      if (await takes(env)) return found;
    } catch (e) {
      if (!isAccessFailure(e)) throw new Error(cantReach(repo, first ?? e));
    }
  }
  return { needsToken: true, tried };
}

/** Git's environment for a brain's recorded sign-in; empty when its token cannot be had (git then answers itself). */
async function signInEnv(
  d: RepoSignInDeps,
  brainId: string,
  signIn: BrainRepoSignIn | null | undefined,
  repo: RepoAddress,
): Promise<Record<string, string>> {
  if (!signIn) return {};
  const token =
    signIn.kind === 'gh'
      ? await d.gh.token(repo.host, signIn.user).catch(() => null)
      : signIn.kind === 'shellie'
        ? ((await d.github?.token().catch(() => null)) ?? null)
        : await d.tokens.get(brainId).catch(() => null);
  return token ? tokenEnv(repo, token) : {};
}

/**
 * Git's environment for a network command run in `cwd` when that is the folder of a brain shared in a repo of the
 * person's own with a recorded sign-in (empty for git as it is on the machine); null for every other folder (Azure
 * Repos signs in its own way).
 */
export async function repoBrainEnv(
  d: RepoSignInDeps,
  brains: Pick<Brain, 'id' | 'path' | 'sharing'>[],
  cwd: string,
): Promise<Record<string, string> | null> {
  const brain = brains.find((b) => samePath(b.path, cwd));
  const sharing = brain?.sharing;
  if (!brain || sharing?.home !== 'repo' || sharing.signIn === undefined)
    return null;
  const repo = parseRepoUrl(sharing.remoteUrl);
  return repo ? signInEnv(d, brain.id, sharing.signIn, repo) : null;
}

/**
 * How git signs in everywhere in the app: as a brain's record says, else with a connection's token (`connectionAuth`).
 * A brain on GitHub syncs in the background with its project's token. Once that has expired, Git Credential Manager
 * would open its sign-in window at every sync (Windows), so there it may not ask; without a token git is left as it is.
 */
export function createBrainGitAuth(
  d: RepoSignInDeps,
  brains: () => Pick<Brain, 'id' | 'path' | 'sharing'>[],
  connectionAuth: GitAuth,
): GitAuth {
  return async (o) => {
    const own = await repoBrainEnv(d, brains(), o.cwd);
    if (own) return { env: own, connectionId: null };
    const found = await connectionAuth(o);
    const sharing = brains().find((b) => samePath(b.path, o.cwd))?.sharing;
    if (!sharing || !sharedOnGithub(sharing) || !Object.keys(found.env).length)
      return found;
    return {
      ...found,
      env: { ...found.env, GCM_INTERACTIVE: NO_PROMPT.GCM_INTERACTIVE },
    };
  };
}

/**
 * The GitHub CLI, found on the person's PATH as the agents are. No `gh`, or one that answers nothing, is no account.
 * A token is kept in memory for ten minutes, so a sync does not start `gh` each time.
 */
export function ghCli(
  platform: Pick<Platform, 'probeCommand'>,
  run: ProbeRunner = runProbe,
  now: () => number = Date.now,
): GhCli {
  let found: Promise<string | null> | null = null;
  const tokens = new Map<string, { token: string; at: number }>();
  const gh = () =>
    (found ??= run(platform.probeCommand('gh'), GH_TIMEOUT_MS).then(
      (r) =>
        r.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(l)) ?? null,
      () => null,
    ));
  const call = async (args: string[]): Promise<string | null> => {
    const command = await gh();
    if (!command) return null;
    return run({ command, args }, GH_TIMEOUT_MS).then(
      (r) => r.stdout,
      () => null,
    );
  };
  return {
    accounts: async (host) => {
      // The exit code is non-zero when any one account's token went bad; the list is still printed.
      const out = await call(['auth', 'status', '--json', 'hosts']);
      if (!out) return [];
      try {
        const parsed = JSON.parse(out) as {
          hosts?: Record<string, { login?: unknown; active?: unknown }[]>;
        };
        const list = parsed.hosts?.[host] ?? [];
        return [...list]
          .sort((a, b) => Number(b.active === true) - Number(a.active === true))
          .map((a) => a.login)
          .filter((l): l is string => typeof l === 'string' && l.length > 0);
      } catch {
        return [];
      }
    },
    token: async (host, user) => {
      const key = `${host}\n${user}`;
      const kept = tokens.get(key);
      if (kept && now() - kept.at < GH_TOKEN_TTL_MS) return kept.token;
      const out = await call([
        'auth',
        'token',
        '--hostname',
        host,
        '--user',
        user,
      ]);
      const token = out?.trim().split(/\s+/)[0] ?? '';
      if (!token) return null;
      tokens.set(key, { token, at: now() });
      return token;
    },
  };
}

const FileSchema = z.object({
  version: z.literal(1),
  tokens: z.record(z.string(), z.string()),
});

/** Tokens typed for a brain's repo, encrypted with safeStorage like a connection's (`brain-repo-tokens.json`). */
export class RepoTokenStore implements RepoTokens {
  private readonly store: JsonFileStore<z.infer<typeof FileSchema>>;

  constructor(
    filePath: string,
    private readonly crypto: TokenCrypto,
  ) {
    this.store = new JsonFileStore(filePath, FileSchema, () => ({
      version: 1,
      tokens: {},
    }));
  }

  load(): Promise<{ recovered: boolean; backup?: string }> {
    return this.store.load();
  }

  async get(brainId: string): Promise<string | null> {
    const c = this.store.value.tokens[brainId];
    if (!c) return null;
    return this.crypto.decrypt(Buffer.from(c, 'base64'));
  }

  async set(brainId: string, token: string): Promise<void> {
    if (!(await this.crypto.available()))
      throw new TokenUnavailableError(
        'Token encryption is not available on this machine; the token was not saved',
      );
    const c = (await this.crypto.encrypt(token)).toString('base64');
    await this.store.update((f) => {
      f.tokens[brainId] = c;
    });
  }

  async delete(brainId: string): Promise<void> {
    if (!(brainId in this.store.value.tokens)) return;
    await this.store.update((f) => {
      delete f.tokens[brainId];
    });
  }
}
