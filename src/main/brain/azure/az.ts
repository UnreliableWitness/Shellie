import type { AzureProblem } from '../../../shared/brainAzure';
import type { Platform } from '../../platform/Platform';
import { runProbe } from '../../services/agentDetector';

export type AzRun = (
  args: string[],
  signal?: AbortSignal,
) => Promise<{ code: number; stdout: string; stderr: string }>;

const AZ_TIMEOUT_MS = 60_000;
/** A large resource group lists in more than Node's default 1 MB. */
const AZ_MAX_BUFFER = 64 * 1024 * 1024;

/** The only `az` verbs Shellie uses: every one reads, none changes anything. */
export const READ_ONLY_VERBS: readonly string[] = [
  'account list',
  'account show',
  // A pass of an hour for reading logs (`azLogsToken`). It is given to Shellie, and changes nothing.
  'account get-access-token',
  'group list',
  'resource list',
  'resource show',
  'role assignment list',
  'rest',
];

/**
 * The real runner: Platform.toolCommand('az', [...args, '-o', 'json']) spawned with no window, 60 s timeout and 64 MB
 * of output at most (either one answers code -1 with a stderr that says so). Arguments `safeArgs` refuses are never
 * spawned: they answer code -1 with `UNSAFE_ARGUMENT`.
 */
export function azRunner(
  platform: Pick<Platform, 'toolCommand'>,
  { timeoutMs = AZ_TIMEOUT_MS, maxBuffer = AZ_MAX_BUFFER } = {},
): AzRun {
  return async (args, signal) => {
    // Checked here too, so no caller reaches the command line without the guard. The long form of the `-o json`
    // appended below is checked with the arguments, so a flag left without its value is refused too.
    if (!safeArgs([...args, '--output', 'json']))
      return { code: -1, stdout: '', stderr: UNSAFE_ARGUMENT };
    try {
      const r = await runProbe(
        platform.toolCommand('az', [...args, '-o', 'json']),
        timeoutMs,
        { signal, maxBuffer },
      );
      if (r.code === -1)
        return {
          code: -1,
          stdout: '',
          stderr: `az did not answer within ${timeoutMs / 1000} s`,
        };
      return { code: r.code, stdout: r.stdout, stderr: r.stderr ?? '' };
    } catch (e) {
      if (signal?.aborted) throw e;
      if (
        (e as NodeJS.ErrnoException).code ===
        'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
      )
        return {
          code: -1,
          stdout: '',
          stderr: `az answered with more than ${maxBuffer / 1024 / 1024} MB`,
        };
      // The spawn itself failed (no `az` on the path): the message carries ENOENT.
      return { code: 127, stdout: '', stderr: String((e as Error).message) };
    }
  };
}

function problemOf(stderr: string): AzureProblem {
  if (/ENOENT|not recognized|command not found/i.test(stderr)) return 'missing';
  if (/az login|AADSTS/i.test(stderr)) return 'signed-out';
  if (/AuthorizationFailed|\b403\b/.test(stderr)) return 'forbidden';
  if (/ResourceNotFound|ResourceGroupNotFound|\b404\b/.test(stderr))
    return 'not-found';
  return 'failed';
}

/**
 * A failed `az` call. Its message is raw `az` output (it can hold subscription, group and resource names): never log
 * it, and never rethrow it across IPC as it is (an IPC error's message reaches telemetry); use `problem`.
 */
export class AzError extends Error {
  problem: AzureProblem;
  constructor(code: number, stderr: string) {
    super(stderr.trim() || `az exited with ${code}`);
    this.name = 'AzError';
    this.problem = problemOf(stderr);
  }
}

/** Said instead of the argument itself, which is never repeated. */
export const UNSAFE_ARGUMENT =
  'a name holds characters Shellie will not pass to az';
/**
 * Characters a shell would read as its own: on Windows `az` is `az.cmd`, and cmd.exe parses `& | < > ^ %` and quotes
 * in its arguments again. Spaces, parentheses, `/ ? = . : _ -` stay allowed (real resource ids have them).
 */
// eslint-disable-next-line no-control-regex -- CR and LF on purpose
const SHELL_CHARS = /[&|<>^%"'`$!;\r\n]/;
const FLAG = /^--[a-z][a-z-]*$/;

/**
 * Whether every argument is safe to hand to `az`: no shell characters anywhere, a flag only where a flag goes, and no
 * value after a flag that starts with `-` (it would be read as another flag). Every flag Shellie passes takes a value.
 */
function safeArgs(args: readonly string[]): boolean {
  let value = false;
  for (const a of args) {
    if (SHELL_CHARS.test(a)) return false;
    if (value) {
      if (a.startsWith('-')) return false;
      value = false;
    } else if (a.startsWith('-')) {
      if (!FLAG.test(a)) return false;
      value = true;
    }
  }
  return true;
}

async function json(
  run: AzRun,
  args: string[],
  signal?: AbortSignal,
): Promise<unknown> {
  // Names and ids come from a brain's file and from Azure itself: none is trusted on a command line.
  if (!safeArgs(args)) throw new AzError(-1, UNSAFE_ARGUMENT);
  const r = await run(args, signal);
  if (r.code !== 0) throw new AzError(r.code, r.stderr);
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new AzError(r.code, 'az printed something that is not JSON');
  }
}

export type AzResource = {
  id: string;
  name: string;
  type: string;
  location: string;
  tags: Record<string, string>;
};

/** Null when signed out (az says so with "az login" or AADSTS); other problems throw. */
export async function azAccount(
  run: AzRun,
  signal?: AbortSignal,
): Promise<{ user: string; tenantId: string } | null> {
  try {
    const a = (await json(run, ['account', 'show'], signal)) as {
      tenantId?: string;
      user?: { name?: string };
    };
    return { user: a.user?.name ?? '', tenantId: a.tenantId ?? '' };
  } catch (e) {
    if (e instanceof AzError && e.problem === 'signed-out') return null;
    throw e;
  }
}

export async function azSubscriptions(
  run: AzRun,
): Promise<{ id: string; name: string }[]> {
  const list = (await json(run, ['account', 'list'])) as {
    id: string;
    name: string;
  }[];
  return list.map((s) => ({ id: s.id, name: s.name }));
}

export async function azGroups(
  run: AzRun,
  subscriptionId: string,
): Promise<string[]> {
  const list = (await json(run, [
    'group',
    'list',
    '--subscription',
    subscriptionId,
  ])) as { name: string }[];
  return list.map((g) => g.name);
}

export async function azResources(
  run: AzRun,
  subscriptionId: string,
  group: string,
  signal?: AbortSignal,
): Promise<AzResource[]> {
  const list = (await json(
    run,
    [
      'resource',
      'list',
      '--subscription',
      subscriptionId,
      '--resource-group',
      group,
    ],
    signal,
  )) as Partial<AzResource>[];
  return list.map((r) => ({
    id: r.id ?? '',
    name: r.name ?? '',
    type: r.type ?? '',
    location: r.location ?? '',
    tags: r.tags ?? {},
  }));
}

export function azShow(
  run: AzRun,
  id: string,
  signal?: AbortSignal,
): Promise<unknown> {
  return json(run, ['resource', 'show', '--ids', id], signal);
}

export function azGet(
  run: AzRun,
  path: string,
  apiVersion: string,
  signal?: AbortSignal,
): Promise<unknown> {
  return json(
    run,
    [
      'rest',
      '--method',
      'get',
      '--url',
      `https://management.azure.com${path}?api-version=${apiVersion}`,
    ],
    signal,
  );
}

export type RoleAssignment = {
  principalId: string;
  principalType: string;
  role: string;
  scope: string;
};

export async function azRoleAssignments(
  run: AzRun,
  scope: string,
  signal?: AbortSignal,
): Promise<RoleAssignment[]> {
  const list = (await json(
    run,
    ['role', 'assignment', 'list', '--scope', scope],
    signal,
  )) as {
    principalId: string;
    principalType: string;
    roleDefinitionName: string;
    scope: string;
  }[];
  return list.map((a) => ({
    principalId: a.principalId,
    principalType: a.principalType,
    role: a.roleDefinitionName,
    scope: a.scope,
  }));
}

export const LOGS_API = 'https://api.applicationinsights.io';
/**
 * A pass to read the logs of Application Insights. For `az` itself a query cannot be an argument: it is full of `|`,
 * which cmd.exe reads as its own. Keep it in memory: never log it, and never give it to an agent.
 */
export async function azLogsToken(
  run: AzRun,
  subscriptionId: string,
  signal?: AbortSignal,
): Promise<string> {
  const r = (await json(
    run,
    [
      'account',
      'get-access-token',
      '--resource',
      LOGS_API,
      '--subscription',
      subscriptionId,
    ],
    signal,
  )) as { accessToken?: unknown };
  if (typeof r.accessToken !== 'string' || !r.accessToken)
    throw new AzError(-1, 'az gave no pass');
  return r.accessToken;
}
