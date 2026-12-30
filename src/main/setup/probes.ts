import path from 'node:path';
import type { AgentId } from '../../shared/agents';
import { withTimeout } from '../async';
import type { SetupCheck } from '../../shared/setup';
import type { Platform } from '../platform/Platform';
import type { ProbeRunner } from '../services/agentDetector';

export type ProbeDeps = {
  platform: Platform;
  run: ProbeRunner;
  findGit: () => string | null;
  readFile: (p: string) => Promise<string | null>;
  home: string;
  /** How long an agent's sign-in probe may take; AGENT_SIGN_IN_LIMIT_MS when absent (tests make it short). */
  signInLimitMs?: number;
  /** Resolves when the probe's first program starts (it may wait in a queue before): the sign-in limit counts from then. */
  started?: Promise<void>;
};

type Result = Omit<SetupCheck, 'needed'>;
type Command = Parameters<ProbeRunner>[0];

export const PROBE_TIMEOUT_MS = 5000;
// eslint-disable-next-line no-control-regex -- matches the escape character on purpose
const ANSI = /\x1b\[[0-9;]*m/g;

/** The run's code and output; null when it could not be run or timed out (-1), which is never "missing". */
export async function attempt(
  d: Pick<ProbeDeps, 'run'>,
  cmd: Command,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<{ code: number; stdout: string; stderr?: string } | null> {
  try {
    const r = await d.run(cmd, timeoutMs);
    return r.code === -1 ? null : r;
  } catch {
    return null;
  }
}

/** On a Mac without Apple's command line tools this is no git: running it opens a window that offers to install them. */
const APPLE_GIT = '/usr/bin/git';

export async function probeGit(
  d: Pick<ProbeDeps, 'platform' | 'run' | 'findGit'>,
): Promise<Result> {
  const unknown: Result = { id: 'git', state: 'unknown', detail: null };
  const git = d.findGit();
  if (!git) return { id: 'git', state: 'missing', detail: null };
  // Ask for the tools without running the stub; another git (Homebrew, Nix, MacPorts) works without them.
  const tools = git === APPLE_GIT ? d.platform.gitToolsProbe?.() : undefined;
  if (tools) {
    const r = await attempt(d, tools);
    if (!r) return unknown;
    if (r.code !== 0) return { id: 'git', state: 'missing', detail: null };
  }
  const r = await attempt(d, { command: git, args: ['--version'] });
  const version = r?.code === 0 ? r.stdout.match(/\d+(\.\d+)+\S*/)?.[0] : null;
  return version ? { id: 'git', state: 'ok', detail: version } : unknown;
}

export async function probeGitIdentity(
  d: ProbeDeps,
  git: string,
): Promise<Result> {
  // Not `--global`: that reads one file and skips its `include`s. From the home folder (`-C`, so no repository's
  // own config is read) git reads system and global config with their includes, as a commit outside a repo would.
  const get = (key: string) =>
    attempt(d, {
      command: git,
      args: ['-C', d.home, 'config', '--includes', '--get', key],
    });
  const [name, email] = await Promise.all([
    get('user.name'),
    get('user.email'),
  ]);
  const unknown: Result = {
    id: 'git-identity',
    state: 'unknown',
    detail: null,
  };
  // `git config --get` exits 1 for a key that is not set.
  if (!name || !email || name.code > 1 || email.code > 1) return unknown;
  const n = name.code === 0 ? name.stdout.trim() : '';
  const e = email.code === 0 ? email.stdout.trim() : '';
  if (n && e) return { id: 'git-identity', state: 'ok', detail: `${n} <${e}>` };
  // An `includeIf` (by folder, branch or remote) only applies inside a repository, so it cannot be judged here.
  const conditional = await attempt(d, {
    command: git,
    args: ['config', '--global', '--get-regexp', '^includeif\\.'],
  });
  return conditional?.code === 1
    ? { id: 'git-identity', state: 'missing', detail: null }
    : unknown;
}

const versionOf = (stdout: string): string | null =>
  stdout.match(/\d+(\.\d+)+\S*/)?.[0] ?? null;

/** The major version in the Node check's detail ("Node 22.1.0, npm 10.0.0"); null without one. */
export const nodeMajor = (detail: string | null): number | null => {
  const major = /^Node v?(\d+)\./.exec(detail ?? '')?.[1];
  return major === undefined ? null : Number(major);
};

/** The version in the Node check's detail ("Node 22.1.0, npm 10.0.0" gives 22.1.0); null without one. */
export const nodeVersion = (detail: string | null): string | null =>
  /^Node v?(\d+(?:\.\d+)+[^\s,]*)/.exec(detail ?? '')?.[1] ?? null;

export async function probeNode(d: ProbeDeps): Promise<Result> {
  const node = await attempt(d, d.platform.toolCommand('node', ['--version']));
  if (!node) return { id: 'node', state: 'unknown', detail: null };
  const nodeVersion = versionOf(node.stdout);
  if (!nodeVersion) {
    return node.code === 0
      ? { id: 'node', state: 'unknown', detail: null }
      : { id: 'node', state: 'missing', detail: null };
  }
  const npm = await attempt(d, d.platform.toolCommand('npm', ['--version']));
  const npmVersion = npm?.code === 0 ? versionOf(npm.stdout) : null;
  return {
    id: 'node',
    state: 'ok',
    detail: npmVersion
      ? `Node ${nodeVersion}, npm ${npmVersion}`
      : `Node ${nodeVersion}`,
  };
}

/** `az` starts a Python runtime: slower than the other probes, Windows most of all. */
export const AZ_TIMEOUT_MS = 15_000;

/**
 * The Azure CLI and its sign-in in one run of `az account show`: ok with the account, signed out when az asks for
 * `az login`, missing when the shell cannot find az; anything else could not be checked.
 */
export async function probeAz(d: ProbeDeps): Promise<Result> {
  const unknown: Result = { id: 'az', state: 'unknown', detail: null };
  let r: Awaited<ReturnType<ProbeRunner>>;
  try {
    r = await d.run(
      d.platform.toolCommand('az', ['account', 'show', '-o', 'json']),
      AZ_TIMEOUT_MS,
    );
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT'
      ? { id: 'az', state: 'missing', detail: null }
      : unknown;
  }
  if (r.code === -1) return unknown;
  if (r.code === 0) {
    const user = parseObject(r.stdout)?.user as { name?: unknown } | undefined;
    return {
      id: 'az',
      state: 'ok',
      detail: typeof user?.name === 'string' && user.name ? user.name : null,
    };
  }
  const said = `${r.stderr ?? ''}\n${r.stdout}`;
  if (/az login|AADSTS/i.test(said))
    return { id: 'az', state: 'signed-out', detail: null };
  // A login shell's 127, cmd's 9009, PowerShell's "is not recognized".
  if (
    r.code === 127 ||
    r.code === 9009 ||
    /not recognized|command not found|ENOENT/i.test(said)
  )
    return { id: 'az', state: 'missing', detail: null };
  return unknown;
}

type SignIn = {
  state: 'ok' | 'signed-out' | 'unknown';
  detail: string | null;
};
const UNKNOWN: SignIn = { state: 'unknown', detail: null };

function parseObject(text: string): Record<string, unknown> | null {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  if (from < 0 || to < from) return null;
  try {
    const v: unknown = JSON.parse(text.slice(from, to + 1));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * `claude auth status` as JSON. On a Mac it runs through a login shell, whose profile may print lines of its own
 * (some with braces) first, so the object is read from the last line starting with `{` that parses and has `loggedIn`.
 */
function parseAuthStatus(text: string): Record<string, unknown> | null {
  const end = text.lastIndexOf('}');
  const starts = [...text.matchAll(/^[ \t]*\{/gm)].map(
    (m) => m.index + m[0].length - 1,
  );
  for (const from of starts.reverse()) {
    if (from > end) continue;
    try {
      const v: unknown = JSON.parse(text.slice(from, end + 1));
      if (v && typeof v === 'object' && 'loggedIn' in v)
        return v as Record<string, unknown>;
    } catch {
      // Not this line: try an earlier one.
    }
  }
  return null;
}

/**
 * The most an agent's sign-in probe may take. A CLI that waits for input (or a profile that starts a shell) can keep
 * its output open after the runner's own time limit killed the process, and the whole check would wait forever.
 */
const AGENT_SIGN_IN_LIMIT_MS = 10_000;

/** An agent's sign-in; "could not be checked" (unknown) when it takes longer than the limit. */
export async function probeAgentSignIn(
  d: ProbeDeps,
  id: AgentId,
): Promise<SignIn> {
  const read = readAgentSignIn(d, id);
  // The limit is for the programs, not for the wait for a place to run them in.
  if (d.started)
    await Promise.race([
      d.started,
      read.then(
        () => undefined,
        () => undefined,
      ),
    ]);
  return withTimeout(
    read,
    d.signInLimitMs ?? AGENT_SIGN_IN_LIMIT_MS,
    () => UNKNOWN,
  );
}

async function readAgentSignIn(d: ProbeDeps, id: AgentId): Promise<SignIn> {
  if (id === 'claude') {
    const r = await attempt(
      d,
      d.platform.toolCommand('claude', ['auth', 'status']),
    );
    const o = r && parseAuthStatus(r.stdout);
    if (!o) return UNKNOWN;
    if (o.loggedIn === true) {
      return {
        state: 'ok',
        detail: typeof o.email === 'string' && o.email ? o.email : null,
      };
    }
    return o.loggedIn === false
      ? { state: 'signed-out', detail: null }
      : UNKNOWN;
  }
  if (id === 'opencode') {
    const r = await attempt(
      d,
      d.platform.toolCommand('opencode', ['auth', 'list']),
    );
    const n = r?.stdout.replace(ANSI, '').match(/(\d+)\s+credentials?/)?.[1];
    return n && Number(n) >= 1 ? { state: 'ok', detail: null } : UNKNOWN;
  }
  if (id === 'codex') {
    // It says so in words, on one stream or the other; its exit code is 1 without a sign-in.
    const r = await attempt(
      d,
      d.platform.toolCommand('codex', ['login', 'status']),
    );
    const said = `${r?.stdout ?? ''}\n${r?.stderr ?? ''}`;
    if (/not logged in/i.test(said))
      return { state: 'signed-out', detail: null };
    return r?.code === 0 && /logged in/i.test(said)
      ? { state: 'ok', detail: null }
      : UNKNOWN;
  }
  // Copilot hangs without a terminal, so its sign-in is only read from its config file.
  const raw = await d.readFile(path.join(d.home, '.copilot', 'config.json'));
  const o = raw === null ? null : parseObject(raw);
  if (!o) return UNKNOWN;
  const users = Array.isArray(o.logged_in_users) ? o.logged_in_users : [];
  const login = [...users, o.last_logged_in_user]
    .map((u) =>
      u && typeof u === 'object'
        ? (u as { login?: unknown }).login
        : typeof u === 'string'
          ? u
          : undefined,
    )
    .find((l): l is string => typeof l === 'string' && l.length > 0);
  return login ? { state: 'ok', detail: login } : UNKNOWN;
}
