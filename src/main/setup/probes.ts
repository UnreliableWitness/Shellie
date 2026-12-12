import path from 'node:path';
import type { AgentId } from '../../shared/agents';
import type { SetupCheck } from '../../shared/setup';
import type { Platform } from '../platform/Platform';
import type { ProbeRunner } from '../services/agentDetector';

export type ProbeDeps = {
  platform: Platform;
  run: ProbeRunner;
  findGit: () => string | null;
  readFile: (p: string) => Promise<string | null>;
  home: string;
};

type Result = Omit<SetupCheck, 'needed'>;
type Command = Parameters<ProbeRunner>[0];

const PROBE_TIMEOUT_MS = 5000;
// eslint-disable-next-line no-control-regex -- matches the escape character on purpose
const ANSI = /\x1b\[[0-9;]*m/g;

/** The run's code and output; null when it could not be run or timed out (-1), which is never "missing". */
async function attempt(
  d: ProbeDeps,
  cmd: Command,
): Promise<{ code: number; stdout: string } | null> {
  try {
    const r = await d.run(cmd, PROBE_TIMEOUT_MS);
    return r.code === -1 ? null : r;
  } catch {
    return null;
  }
}

export async function probeGit(d: ProbeDeps): Promise<Result> {
  const unknown: Result = { id: 'git', state: 'unknown', detail: null };
  // On a Mac the git on PATH is a stub that offers to install the tools, so ask without running it.
  const tools = d.platform.gitToolsProbe?.();
  if (tools) {
    const r = await attempt(d, tools);
    if (!r) return unknown;
    if (r.code !== 0) return { id: 'git', state: 'missing', detail: null };
  }
  const git = d.findGit();
  if (!git) return { id: 'git', state: 'missing', detail: null };
  const r = await attempt(d, { command: git, args: ['--version'] });
  const version = r?.code === 0 ? r.stdout.match(/\d+(\.\d+)+\S*/)?.[0] : null;
  return version ? { id: 'git', state: 'ok', detail: version } : unknown;
}

export async function probeGitIdentity(
  d: ProbeDeps,
  git: string,
): Promise<Result> {
  const get = (key: string) =>
    attempt(d, { command: git, args: ['config', '--global', '--get', key] });
  const [name, email] = await Promise.all([
    get('user.name'),
    get('user.email'),
  ]);
  // `git config --get` exits 1 for a key that is not set.
  if (!name || !email || name.code > 1 || email.code > 1) {
    return { id: 'git-identity', state: 'unknown', detail: null };
  }
  const n = name.code === 0 ? name.stdout.trim() : '';
  const e = email.code === 0 ? email.stdout.trim() : '';
  return n && e
    ? { id: 'git-identity', state: 'ok', detail: `${n} <${e}>` }
    : { id: 'git-identity', state: 'missing', detail: null };
}

const versionOf = (stdout: string): string | null =>
  stdout.match(/\d+(\.\d+)+\S*/)?.[0] ?? null;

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

export async function probeAgentSignIn(
  d: ProbeDeps,
  id: AgentId,
): Promise<SignIn> {
  if (id === 'claude') {
    const r = await attempt(
      d,
      d.platform.toolCommand('claude', ['auth', 'status']),
    );
    const o = r && parseObject(r.stdout);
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
