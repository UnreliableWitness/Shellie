import { z } from 'zod';
import type { AzureEnvironment } from '../../../shared/brainAzure';
import { azResources, type AzRun } from '../../brain/azure/az';
import {
  LogFailed,
  openLog,
  type LogAnswer,
} from '../../brain/azure/traffic/ask';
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

/** The rows of an answer in words, one a line, cleaned. */
export function answerWords(answer: LogAnswer, ask: LookAsk): string {
  const [table] = answer.tables;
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

/** Reads one answer. `fetcher` is asked for one address only, and with a pass that never leaves `openLog`. */
export async function readLog(
  d: { run: AzRun; fetcher: typeof fetch },
  subscriptionId: string,
  log: LookLog,
  ask: LookAsk,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const read = await openLog(d, subscriptionId, log.id, signal);
    return answerWords(await read(queryOf(ask)), ask);
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new LookFailed(
      e instanceof LogFailed ? e.message : 'The log could not be read.',
    );
  }
}
