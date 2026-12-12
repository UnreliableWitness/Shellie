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
  'group list',
  'resource list',
  'resource show',
  'role assignment list',
  'rest',
];

/**
 * The real runner: Platform.toolCommand('az', [...args, '-o', 'json']) spawned with no window, 60 s timeout and 64 MB
 * of output at most (either one answers code -1 with a stderr that says so).
 */
export function azRunner(
  platform: Platform,
  { timeoutMs = AZ_TIMEOUT_MS, maxBuffer = AZ_MAX_BUFFER } = {},
): AzRun {
  return async (args, signal) => {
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

export class AzError extends Error {
  problem: AzureProblem;
  constructor(code: number, stderr: string) {
    super(stderr.trim() || `az exited with ${code}`);
    this.name = 'AzError';
    this.problem = problemOf(stderr);
  }
}

async function json(
  run: AzRun,
  args: string[],
  signal?: AbortSignal,
): Promise<unknown> {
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
