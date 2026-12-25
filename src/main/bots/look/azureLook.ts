import { z } from 'zod';
import type { AzureEnvironment } from '../../../shared/brainAzure';
import {
  AzError,
  azLogsToken,
  azResources,
  azShow,
  LOGS_API,
  type AzRun,
} from '../../brain/azure/az';
import { cleanLine } from './cleanLine';

/**
 * What a bot may look at in Azure. It names a log, a question and a time; Shellie writes the query. Every question
 * reads, and nothing here can be made to do more: there is no way in for a query or an address of the bot's own.
 */
export const LOOK_QUESTIONS = ['errors', 'failed-requests', 'slow'] as const;
export type LookQuestion = (typeof LOOK_QUESTIONS)[number];

export const LOOK_LIMITS = { hours: 24 * 14, rows: 15, word: 60, frames: 8 };

export const LookAskSchema = z.strictObject({
  log: z.string().min(1).max(260),
  question: z.enum(LOOK_QUESTIONS),
  hours: z.number().int().min(1).max(LOOK_LIMITS.hours).default(24),
  /** Only rows with this in it. Letters, digits and what stands in names and routes: it goes into a query. */
  word: z
    .string()
    .regex(/^[\p{L}\p{N}_./ -]{1,60}$/u)
    .optional(),
});
export type LookAsk = z.infer<typeof LookAskSchema>;

/** An Application Insights of an environment. */
export type LookLog = { environment: string; name: string; id: string };

const isLog = (type: string) =>
  type.toLowerCase() === 'microsoft.insights/components';

export async function logsOf(
  run: AzRun,
  env: AzureEnvironment,
  signal?: AbortSignal,
): Promise<LookLog[]> {
  const lists = await Promise.all(
    env.resourceGroups.map((g) =>
      azResources(run, env.subscriptionId, g, signal),
    ),
  );
  return lists
    .flat()
    .filter((r) => isLog(r.type))
    .map((r) => ({ environment: env.name, name: r.name, id: r.id }));
}

/**
 * The query of an ask. Names like `last` and `kind` are words of the language itself, and make it fail. `word` has no quote or backslash in it (`LookAskSchema`), so it cannot end its text.
 */
export function queryOf({ question, hours, word }: LookAsk): string {
  const since = `where timestamp > ago(${hours}h)`;
  const having = (...columns: string[]) =>
    word
      ? [`where ${columns.map((c) => `${c} contains "${word}"`).join(' or ')}`]
      : [];
  const top = (by: string) => `top ${LOOK_LIMITS.rows} by ${by} desc`;
  switch (question) {
    case 'errors':
      return [
        'exceptions',
        since,
        ...having('type', 'outerMessage', 'problemId', 'operation_Name'),
        'summarize times = sum(itemCount), last_seen = max(timestamp), first_seen = min(timestamp), message = take_any(outerMessage), during = take_any(operation_Name), stack = tostring(take_any(details)[0].parsedStack) by type, problemId, app = cloud_RoleName',
        top('times'),
      ].join(' | ');
    case 'failed-requests':
      return [
        'requests',
        since,
        'where success == false',
        ...having('name'),
        'summarize times = sum(itemCount), last_seen = max(timestamp) by name, resultCode, app = cloud_RoleName',
        top('times'),
      ].join(' | ');
    case 'slow':
      return [
        'union (requests | extend what = "request"), (dependencies | extend what = strcat("call to ", type))',
        since,
        ...having('name'),
        'summarize times = sum(itemCount), usual_ms = round(percentile(duration, 50)), slow_ms = round(percentile(duration, 95)) by what, name, app = cloud_RoleName',
        top('slow_ms'),
      ].join(' | ');
  }
}

const FrameSchema = z.object({
  method: z.string().default(''),
  fileName: z.string().nullish(),
  line: z.number().nullish(),
});

/** Where it went wrong in the code, as names of methods with their file; never whole paths of a build computer. */
function framesOf(stack: string): string[] {
  let frames: unknown;
  try {
    frames = JSON.parse(stack);
  } catch {
    return [];
  }
  if (!Array.isArray(frames)) return [];
  return frames.slice(0, LOOK_LIMITS.frames).flatMap((f) => {
    const at = FrameSchema.safeParse(f);
    if (!at.success || !at.data.method) return [];
    const { method, fileName, line } = at.data;
    const file = fileName?.split(/[\\/]/).at(-1);
    return [
      cleanLine(
        `${method}${file ? ` (${file}${line ? `:${line}` : ''})` : ''}`,
        200,
      ),
    ];
  });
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
});

/** The rows of an answer in words, one a line, cleaned. */
export function answerWords(raw: unknown, ask: LookAsk): string {
  const [table] = AnswerSchema.parse(raw).tables;
  const names = table.columns.map((c) => c.name);
  const lines = table.rows.slice(0, LOOK_LIMITS.rows).map((row) => {
    const said = row.flatMap((v, i) => {
      if (v === null || v === undefined || v === '' || names[i] === 'stack')
        return [];
      const value =
        typeof v === 'number'
          ? String(v)
          : names[i].endsWith('_seen')
            ? String(v).slice(0, 16)
            : cleanLine(String(v));
      return [`${names[i]}: ${value}`];
    });
    const at = names.indexOf('stack');
    const frames = at < 0 ? [] : framesOf(String(row[at] ?? ''));
    return [`- ${said.join(' · ')}`, ...frames.map((f) => `  - at ${f}`)].join(
      '\n',
    );
  });
  const what = `${ask.question}, last ${ask.hours} hours${ask.word ? `, with "${ask.word}"` : ''}`;
  return lines.length > 0
    ? `${what}:\n${lines.join('\n')}`
    : `${what}: nothing was logged.`;
}

/** Why a look came to nothing, in words that hold no name, id or answer of Azure. */
export class LookFailed extends Error {}

const TIMEOUT_MS = 40_000;

/** Reads one answer. `fetcher` is asked for one address only, and with a pass that never leaves this function. */
export async function readLog(
  d: { run: AzRun; fetcher: typeof fetch },
  subscriptionId: string,
  log: LookLog,
  ask: LookAsk,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const shown = (await azShow(d.run, log.id, signal)) as {
      properties?: { AppId?: unknown };
    };
    const appId = shown.properties?.AppId;
    if (typeof appId !== 'string' || !/^[0-9a-f-]{36}$/i.test(appId))
      throw new LookFailed('This log has no id to read it by.');
    const token = await azLogsToken(d.run, subscriptionId, signal);
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await d.fetcher(`${LOGS_API}/v1/apps/${appId}/query`, {
      method: 'POST',
      // The pass is for this address: another one that it points to does not get it.
      redirect: 'error',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: queryOf(ask) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (res.status === 401 || res.status === 403)
      throw new LookFailed('This sign-in may not read this log.');
    if (!res.ok) throw new LookFailed(`The log answered ${res.status}.`);
    return answerWords(await res.json(), ask);
  } catch (e) {
    if (e instanceof LookFailed) throw e;
    if (signal?.aborted) throw e;
    if (e instanceof AzError)
      throw new LookFailed(
        {
          missing: 'Azure CLI is not installed on this computer.',
          'signed-out': 'This computer is not signed in to Azure.',
          forbidden: 'This sign-in may not read this log.',
          'not-found': 'This log is not there any more.',
          failed: 'Azure did not answer.',
        }[e.problem],
      );
    throw new LookFailed('The log could not be read.');
  }
}
