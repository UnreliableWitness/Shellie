import { siteName } from '../../shared/brainWiki';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Handlers } from '../../shared/ipc';
import { callSentAt } from '../ipc/sentAt';
import { RendererTelemetrySchema } from '../../shared/telemetry';
import { TokenUnavailableError } from '../services/ConnectionStore';
import type { Telemetry } from './AppInsightsClient';
import { perf, type PerfStats } from './perf';

/** `SHELLIE_TELEMETRY=0`, or the pre-rename `MIAC_TELEMETRY=0`, turns telemetry off for a launch. */
export const telemetryOptedOut = (env: NodeJS.ProcessEnv): boolean =>
  env.SHELLIE_TELEMETRY === '0' || env.MIAC_TELEMETRY === '0';

/** A random id for this installation, kept in userData; created on first use. Not tied to the user or machine. */
export async function installId(userData: string): Promise<string> {
  const file = path.join(userData, 'telemetry-id');
  try {
    const id = (await fs.readFile(file, 'utf8')).trim();
    if (/^[0-9a-f-]{36}$/i.test(id)) return id;
  } catch {
    // missing: create below
  }
  const id = randomUUID();
  try {
    await fs.mkdir(userData, { recursive: true });
    await fs.writeFile(file, id, 'utf8');
  } catch {
    // An unwritable userData gives a new id per launch; telemetry must not fail the boot.
  }
  return id;
}

/**
 * Azure DevOps operation name without organization, project or ids:
 * `https://dev.azure.com/org/proj/_apis/wit/workitems/42?x=1` becomes `GET _apis/wit/workitems/{id}`.
 */
export function adoOperation(
  url: string,
  method = 'GET',
): { name: string; target: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { name: `${method} ado`, target: 'unknown' };
  }
  const segments = u.pathname.split('/').filter(Boolean);
  const at = segments.indexOf('_apis');
  const kept = at >= 0 ? segments.slice(at) : ['(other)'];
  const route = kept
    .map((s, i) =>
      /^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)
        ? '{id}'
        : kept[i - 1] === 'projects'
          ? '{project}'
          : kept[i - 1] === 'repositories'
            ? '{repo}'
            : s,
    )
    .join('/');
  const host = u.hostname.endsWith('.visualstudio.com')
    ? 'visualstudio.com'
    : u.hostname;
  return { name: `${method.toUpperCase()} ${route}`, target: host };
}

/**
 * An operation named by its path, for a server whose address is not ours to send (the company cost
 * server): `POST https://costs.example/api/v1/records?x=1` becomes `POST /api/v1/records` on `target`.
 */
export const pathOperation =
  (target: string) =>
  (url: string, method = 'GET'): { name: string; target: string } => {
    let pathname = '(unknown)';
    try {
      pathname = new URL(url).pathname
        .split('/')
        .map((s) =>
          /^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ? '{id}' : s,
        )
        .join('/');
    } catch {
      // keep the placeholder
    }
    return { name: `${method.toUpperCase()} ${pathname}`, target };
  };

/**
 * Wraps fetch so every request is recorded as a dependency (name, duration, status; never the URL).
 * Named as an Azure DevOps request unless `operation` says otherwise.
 */
export function timedFetch(
  telemetry: Telemetry,
  inner: typeof fetch = fetch,
  operation: (
    url: string,
    method?: string,
  ) => {
    name: string;
    target: string;
  } = adoOperation,
): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const op = operation(url, init?.method ?? 'GET');
    const t0 = performance.now();
    try {
      const res = await inner(input, init);
      telemetry.dependency({
        ...op,
        durationMs: performance.now() - t0,
        resultCode: String(res.status),
        success: res.status < 400,
      });
      return res;
    } catch (e) {
      telemetry.dependency({
        ...op,
        durationMs: performance.now() - t0,
        resultCode:
          e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'error',
        success: false,
      });
      throw e;
    }
  }) as typeof fetch;
}

/**
 * An error whose message names what never leaves the machine (pages, kinds, a module file, a colleague): the person is
 * shown `message`, telemetry gets `publicMessage`, a fixed sentence, in the message and in the stack.
 */
export class PrivateMessageError extends Error {
  constructor(
    message: string,
    readonly publicMessage: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/**
 * Times every IPC call into `stats` under its channel (metric `ipc.ms`), and the wait from the renderer's send to
 * the handler's start when the send time is known (`ipc.queue.ms`). Records a rejected call as an
 * exception tagged with its channel (never its arguments), then rethrows. A `PrivateMessageError` is recorded with its
 * public sentence only.
 */
export function trackHandlerFailures(
  handlers: Handlers,
  telemetry: Telemetry,
  stats: PerfStats = perf,
): Handlers {
  const out = {} as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const [channel, fn] of Object.entries(handlers) as [
    string,
    (...args: unknown[]) => Promise<unknown>,
  ][]) {
    out[channel] = async (...args) => {
      const t0 = performance.now();
      const sent = callSentAt();
      if (sent !== null)
        stats.record('ipc.queue.ms', channel, Math.max(0, Date.now() - sent));
      const end = stats.begin(channel);
      try {
        const result = await fn(...args);
        stats.record('ipc.ms', channel, performance.now() - t0);
        return result;
      } catch (e) {
        stats.record('ipc.ms', channel, performance.now() - t0, 'failed');
        if (e instanceof PrivateMessageError) {
          telemetry.exceptionParts(
            {
              errorType: e.name,
              message: e.publicMessage,
              stack: e.stack?.split(e.message).join(e.publicMessage),
            },
            { source: 'ipc', channel },
          );
          throw e;
        }
        telemetry.exception(
          e,
          e instanceof TokenUnavailableError && e.reason
            ? { source: 'ipc', channel, reason: e.reason }
            : { source: 'ipc', channel },
        );
        throw e;
      } finally {
        end();
      }
    };
  }
  return out as Handlers;
}

/** Validates one message from the renderer and forwards it. Anything malformed is ignored. */
export function forwardRendererTelemetry(
  payload: unknown,
  telemetry: Telemetry,
): void {
  const parsed = RendererTelemetrySchema.safeParse(payload);
  if (!parsed.success) return;
  const m = parsed.data;
  const props = { ...m.props, process: 'renderer' };
  if (m.type === 'event') telemetry.event(m.name, props, m.measurements);
  else if (m.type === 'pageView') telemetry.pageView(m.name, props);
  else
    telemetry.exceptionParts(
      { errorType: m.errorType, message: m.message, stack: m.stack },
      props,
    );
}

/** Keys whose value differs between two settings objects (values themselves are not sent). */
export function changedKeys<T extends object>(before: T, after: T): string[] {
  return (Object.keys(after) as (keyof T)[])
    .filter(
      (k) =>
        before[k] !== after[k] &&
        // Nested values (work hours) are rebuilt on every load, so compare them by content.
        JSON.stringify(before[k]) !== JSON.stringify(after[k]),
    )
    .map(String)
    .sort();
}

/** Every value that could identify a customer, a repo or a person, for `scrubber`. */
export function sensitiveValues(src: {
  repos: {
    name: string;
    path: string;
    id?: string;
    connectionId?: string | null;
  }[];
  tasks: {
    name: string;
    branch: string;
    slug: string;
    worktreePath: string;
    taskFolder?: string | null;
    /** `project` is the item's repository on GitHub. */
    workItem: { title: string; project?: string | null } | null;
    pullRequest?: { project: string; repo: string } | null;
    /** The task's own connection, else its home repo's: tells a GitHub task. */
    repoId?: string | null;
    connectionId?: string | null;
  }[];
  connections: {
    id?: string;
    provider?: string;
    name: string;
    organizationUrl: string;
    project: string;
    user: string | null;
    /** A GitHub connection's owner and board: the owner as typed, the board's title. */
    github?: {
      owner: string;
      board: { title: string } | null;
      repository?: string;
    };
  }[];
  /** Brains: their names and folders can name a customer. */
  brains?: {
    name: string;
    path: string;
    /** A Teams folder's path names the team and the company. */
    sharing?: { folder?: { path: string } } | null;
    /** A Confluence site and what is followed there name the company and its work. */
    confluence?: {
      siteUrl: string;
      spaceName: string;
      rootTitle: string | null;
    } | null;
  }[];
  username?: string;
  /** Values learned at run time, such as the project and repo of an Azure Repos remote. */
  extra?: Iterable<string>;
}): string[] {
  const out: string[] = [];
  for (const r of src.repos) out.push(r.name, r.path);
  for (const b of src.brains ?? []) {
    out.push(b.name, b.path);
    if (b.sharing?.folder) out.push(b.sharing.folder.path);
    if (b.confluence)
      out.push(
        siteName(b.confluence.siteUrl),
        b.confluence.spaceName,
        b.confluence.rootTitle ?? '',
      );
  }
  const github = new Set(
    src.connections.flatMap((c) =>
      c.provider === 'github' && c.id ? [c.id] : [],
    ),
  );
  const repoConnection = new Map(
    src.repos.map((r) => [r.id, r.connectionId ?? null]),
  );
  for (const t of src.tasks) {
    out.push(t.name, t.branch, t.slug, t.worktreePath);
    if (t.taskFolder) out.push(t.taskFolder);
    if (t.workItem) out.push(t.workItem.title);
    // A GitHub issue's repository may be one that is not added to Shellie.
    const conn =
      t.connectionId ?? (t.repoId ? repoConnection.get(t.repoId) : null);
    if (t.workItem?.project && conn && github.has(conn))
      out.push(t.workItem.project);
    if (t.pullRequest) out.push(t.pullRequest.project, t.pullRequest.repo);
  }
  for (const c of src.connections) {
    out.push(c.name, c.organizationUrl, c.project);
    const org = c.organizationUrl.replace(/\/+$/, '').split('/').pop();
    if (org) out.push(org);
    if (c.user) out.push(c.user);
    if (c.github)
      out.push(
        c.github.owner,
        c.github.board?.title ?? '',
        c.github.repository ?? '',
      );
  }
  if (src.username) out.push(src.username);
  out.push(...(src.extra ?? []));
  return out.filter((v) => v.trim().length > 0);
}

/** Sends a telemetry event (`send`); one that throws never fails the action it reports. */
export function safeEvent(send: () => void): void {
  try {
    send();
  } catch {
    // Telemetry never fails the action.
  }
}
