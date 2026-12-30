import { z } from 'zod';
import type { AzureProblem } from '../../../../shared/brainAzure';
import { AzError, azLogsToken, azShow, LOGS_API, type AzRun } from '../az';

/** Reading a log of Application Insights: Shellie's own questions, sent by Shellie itself with a pass that `az` gives. */

const TIMEOUT_MS = 40_000;

const WHY: Record<AzureProblem, string> = {
  missing: 'Azure CLI is not installed on this computer.',
  'signed-out': 'This computer is not signed in to Azure.',
  forbidden: 'This sign-in may not read this log.',
  'not-found': 'This log is not there any more.',
  failed: 'The log could not be read.',
};

/** Why a log gave no answer. Its words hold no name, id or answer of Azure. */
export class LogFailed extends Error {
  constructor(
    readonly problem: AzureProblem,
    message = WHY[problem],
  ) {
    super(message);
  }
}

const AnswerSchema = z.object({
  tables: z
    .array(
      z.object({
        columns: z.array(z.object({ name: z.string() })),
        rows: z.array(z.array(z.unknown())),
      }),
    )
    .min(1),
  /** There with an answer of 200 too: only a part was read. */
  error: z.unknown().optional(),
});
export type LogAnswer = z.infer<typeof AnswerSchema>;

export type LogReader = (query: string) => Promise<LogAnswer>;
export type LogDeps = { run: AzRun; fetcher: typeof fetch };

/**
 * Opens one log. The pass is given once and stays in here: it is never logged, kept or handed on.
 */
export async function openLog(
  d: LogDeps,
  subscriptionId: string,
  logId: string,
  signal?: AbortSignal,
): Promise<LogReader> {
  const wrap = (e: unknown): never => {
    if (e instanceof LogFailed || signal?.aborted) throw e;
    throw new LogFailed(e instanceof AzError ? e.problem : 'failed');
  };
  let appId: string;
  let token: string;
  try {
    const shown = (await azShow(d.run, logId, signal)) as {
      properties?: { AppId?: unknown };
    };
    const id = shown.properties?.AppId;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))
      throw new LogFailed('failed', 'This log has no id to read it by.');
    appId = id;
    token = await azLogsToken(d.run, subscriptionId, signal);
  } catch (e) {
    return wrap(e);
  }
  return async (query) => {
    try {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const res = await d.fetcher(`${LOGS_API}/v1/apps/${appId}/query`, {
        method: 'POST',
        // The pass is for this address: another one that it points to does not get it.
        redirect: 'error',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ query }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (res.status === 401 || res.status === 403)
        throw new LogFailed('forbidden');
      if (!res.ok)
        throw new LogFailed('failed', `The log answered ${res.status}.`);
      return AnswerSchema.parse(await res.json());
    } catch (e) {
      return wrap(e);
    }
  };
}

/** How far back what exists is looked for, and how many days the figures are of. */
export const DAYS = 30;
export const RECENT_DAYS = 7;
/** Which service called which is looked for in less: it compares every call with every request. */
const PAIR_DAYS = 2;
export const MOST = { services: 200, routes: 3000, calls: 2000, pairs: 500 };

/** What nobody but a check asked for does not count, nor what does not say which service it is of. */
const NAMED_ONLY =
  'where isnotempty(cloud_RoleName) and isempty(operation_SyntheticSource)';
const FROM = `where timestamp > ago(${DAYS}d) | ${NAMED_ONLY}`;
const LATELY = `timestamp > ago(${RECENT_DAYS}d)`;
const FIGURES = [
  'times = sum(itemCount)',
  `lately = sumif(itemCount, ${LATELY})`,
  `failed = sumif(itemCount, ${LATELY} and tostring(success) =~ "false")`,
  `ms = percentile(iff(${LATELY}, duration, real(null)), 50)`,
  `days = make_set(toint((now() - timestamp) / 1d), ${DAYS + 1})`,
  'seen = max(timestamp)',
].join(', ');
/** Only the name of the computer that was called: never the path, what stands behind it, or who signed in. */
const HOST = String.raw`host = extract(@"^([^/|,:?\s]+)", 1, replace_regex(replace_regex(tolower(target), @"^[a-z]+:(//)?([a-z])", @"\2"), @"^[^/|,?\s]*@", ""))`;
/** What is of one person or order goes out in Azure already; `cleanRoute` does the rest. */
const NAME = String.raw`extend name = replace_regex(name, @"[?#;].*$", "") | extend name = replace_regex(name, @"[^/\s]*(@|%40)[^/\s]*", ":id") | extend name = replace_regex(name, @"[0-9]{3,}", ":id")`;

/** Which computer and database a call went to. */
const CALLED = `where isnotempty(target) and type !startswith "InProc" | extend ${HOST}, database = iff(type has "SQL", trim(@"\\s", extract(@"\\|([^|]+)$", 1, target)), "")`;

/**
 * The questions. `absent`, `other` and `what` are not the first words to think of: `missing`, `to` and `kind` are words
 * of the language itself, and make a question fail.
 */
export const QUESTIONS = {
  services: `union (requests | ${FROM} | project timestamp, itemCount, cloud_RoleName), (dependencies | ${FROM} | project timestamp, itemCount, cloud_RoleName) | summarize times = sum(itemCount), seen = max(timestamp) by app = cloud_RoleName | top ${MOST.services} by times`,
  routes: `requests | ${FROM} | ${NAME} | summarize ${FIGURES}, absent = sumif(itemCount, tostring(resultCode) == "404") by app = cloud_RoleName, name | top ${MOST.routes} by times`,
  calls: `dependencies | ${FROM} | ${CALLED} | summarize ${FIGURES} by app = cloud_RoleName, host, database, what = type | top ${MOST.calls} by times`,
  pairs: `dependencies | where timestamp > ago(${PAIR_DAYS}d) and isnotempty(cloud_RoleName) and isnotempty(id) | extend ${HOST} | project id, operation_Id, app = cloud_RoleName, host, itemCount, what = type | join kind=inner (requests | where timestamp > ago(${PAIR_DAYS}d) and isnotempty(cloud_RoleName) | project operation_ParentId, operation_Id, other = cloud_RoleName) on $left.id == $right.operation_ParentId, operation_Id | where app != other | summarize times = sum(itemCount), logged = count() by app, other, host, what | top ${MOST.pairs} by times`,
} as const;

const number = z
  .number()
  .nullish()
  .transform((n) => n ?? 0);
const text = z
  .string()
  .nullish()
  .transform((t) => t ?? '');
/** A `dynamic` value comes as text with JSON in it. */
const days = z
  .union([z.string(), z.array(z.number())])
  .nullish()
  .transform((v) => {
    const list: unknown = typeof v === 'string' && v ? JSON.parse(v) : v;
    return new Set(
      Array.isArray(list)
        ? list.filter((n): n is number => typeof n === 'number')
        : [],
    );
  });
const Figures = z.object({
  app: z.string().min(1),
  times: number,
  lately: number,
  failed: number,
  ms: z
    .number()
    .nullish()
    .transform((n) => n ?? null),
  days,
  seen: z.string(),
});
const ServiceRow = z.object({ app: z.string().min(1), seen: z.string() });
const RouteRow = Figures.extend({ name: text, absent: number });
const CallRow = Figures.extend({ host: text, database: text, what: text });
const PairRow = z.object({
  app: z.string().min(1),
  other: z.string().min(1),
  host: text,
  what: text,
  times: number,
  /** How many were really logged: with sampling one stands for many. */
  logged: number,
});
export type RouteRow = z.infer<typeof RouteRow>;
export type CallRow = z.infer<typeof CallRow>;
export type PairRow = z.infer<typeof PairRow>;

export type Answers = {
  services: z.infer<typeof ServiceRow>[];
  routes: RouteRow[];
  calls: CallRow[];
  pairs: PairRow[];
  cut: boolean;
};

const rowsOf = <T>(answer: LogAnswer, schema: z.ZodType<T>): T[] => {
  const [table] = answer.tables;
  const names = table.columns.map((c) => c.name);
  return table.rows.map((row) =>
    schema.parse(Object.fromEntries(names.map((n, i) => [n, row[i]]))),
  );
};

/** Everything one log says of what runs. Any question that fails makes the whole fail: half an answer reads as gone. */
export async function askTraffic(read: LogReader): Promise<Answers> {
  const [s, r, c, p] = await Promise.all([
    read(QUESTIONS.services),
    read(QUESTIONS.routes),
    read(QUESTIONS.calls),
    read(QUESTIONS.pairs),
  ]);
  // An answer of only a part comes as an answer too, and what is missing in it would read as gone.
  if ([s, r, c, p].some((a) => a.error !== undefined && a.error !== null))
    throw new LogFailed('failed', 'The log answered only a part.');
  try {
    const services = rowsOf(s, ServiceRow);
    const routes = rowsOf(r, RouteRow);
    const calls = rowsOf(c, CallRow);
    const pairs = rowsOf(p, PairRow);
    return {
      services,
      routes,
      calls,
      pairs,
      cut:
        services.length >= MOST.services ||
        routes.length >= MOST.routes ||
        calls.length >= MOST.calls ||
        pairs.length >= MOST.pairs,
    };
  } catch {
    // Not zod's words: they hold what the log answered.
    throw new LogFailed('failed');
  }
}

const NOW_FIGURES =
  'times = sum(itemCount), failed = sumif(itemCount, tostring(success) =~ "false"), ms = percentile(duration, 50), seen = max(timestamp)';
/** The same questions of some minutes. */
export function nowQuestions(from: Date, to: Date) {
  const then = `where timestamp between (datetime(${from.toISOString()}) .. datetime(${to.toISOString()})) | ${NAMED_ONLY}`;
  return {
    routes: `requests | ${then} | ${NAME} | summarize ${NOW_FIGURES}, absent = sumif(itemCount, tostring(resultCode) == "404") by app = cloud_RoleName, name | top ${MOST.routes} by times`,
    calls: `dependencies | ${then} | ${CALLED} | summarize ${NOW_FIGURES} by app = cloud_RoleName, host, database, what = type | top ${MOST.calls} by times`,
  };
}
const NowFigures = Figures.omit({ lately: true, days: true });
const NowRoute = NowFigures.extend({ name: text, absent: number });
const NowCall = NowFigures.extend({ host: text, database: text, what: text });
/** What `measure` takes for asked often: whether these minutes had many says nothing of whether it may be named. */
const OFTEN = { times: 1000, days: new Set([0, 1, 2, 3, 4]) };

/**
 * What one log says of some minutes, in the shape of a whole read, for `measure`: only what the brain knows already may be
 * taken from what that makes of it. `lately` holds the count.
 */
export async function askNow(
  read: LogReader,
  from: Date,
  to: Date,
): Promise<Answers> {
  const q = nowQuestions(from, to);
  const [r, c] = await Promise.all([read(q.routes), read(q.calls)]);
  if ([r, c].some((a) => a.error !== undefined && a.error !== null))
    throw new LogFailed('failed', 'The log answered only a part.');
  try {
    const whole = <T extends { times: number; absent?: number }>(row: T) => ({
      ...row,
      ...OFTEN,
      lately: row.times,
      absent:
        row.absent !== undefined && row.absent >= row.times ? OFTEN.times : 0,
    });
    const routes = rowsOf(r, NowRoute).map(whole);
    const calls = rowsOf(c, NowCall).map(whole);
    const seen = new Map<string, string>();
    for (const x of [...routes, ...calls])
      if (x.seen > (seen.get(x.app) ?? '')) seen.set(x.app, x.seen);
    return {
      services: [...seen].map(([app, at]) => ({ app, seen: at })),
      routes,
      calls,
      pairs: [],
      // Who answers on an address is not looked for in so few minutes: what is known of it stays.
      cut: true,
    };
  } catch {
    throw new LogFailed('failed');
  }
}
