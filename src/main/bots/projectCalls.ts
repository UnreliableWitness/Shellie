import {
  auditLimitOf,
  botsOf,
  computerLimitOf,
  ownLimitOf,
  type BotsAll,
} from '../../shared/bots';
import { isUnpostedTry } from '../../shared/botFigures';
import { addUsed, type Used } from '../../shared/dayLimit';
import type { OpenCodeAsk } from '../budget/openCodeRemote';
import { dayWindow } from '../dreams/limit';
import type { Platform } from '../platform/Platform';
import type { runWithInput } from '../agents/run';
import { sessionIn } from '../time/AgentRuns';
import { agentCall } from './agentCall';
import { hideSecrets, secretsOf } from './audit/report';
import type { BotStore } from './BotStore';
import type { CodexHere } from './codexHere';
import { dayRoom, roomLeft, withCeiling, type Room } from './ceiling';
import type { botLimit } from './limit';
import { maskLine } from './maskLine';
import { auditTitlePrefix, BotCallFailed } from './opencodeBot';
import type { RunDeps } from './run/driver';
import type { RunLogs } from './runLog';

/**
 * Takes secrets out of all that is kept or shown of one run. A secret is known by the words around it, so a value seen
 * once is remembered and taken out wherever it stands after that, alone too. What was written before the value was
 * first known as a secret stays as it is.
 */
function runMask(): (text: string) => string {
  const known = new Set<string>();
  return (text) => {
    let read: unknown = null;
    try {
      read = JSON.parse(text);
    } catch {
      // Not JSON: read as it is.
    }
    // JSON inside a string, as a report an agent says or writes, has its quotes escaped once more.
    const bare = (v: string) => v.replace(/\\+"/g, '"');
    for (const v of secretsOf([bare(text), read, bare(JSON.stringify(read))]))
      known.add(v);
    return maskLine(text, (t) => hideSecrets(t, [...known]));
  };
}

/** The same error without its secrets: its class, and what else it says, is what the driver judges it by. */
function maskError(e: unknown, mask: (text: string) => string): unknown {
  if (!(e instanceof Error)) return e;
  const hide = (key: 'message' | 'reason' | 'detail') => {
    const value: unknown = Reflect.get(e, key);
    // Defined anew: the message of an `AbortError` can only be read.
    if (typeof value === 'string')
      Object.defineProperty(e, key, { value: mask(value), configurable: true });
  };
  hide('message');
  hide('reason');
  hide('detail');
  return e;
}

/**
 * The agent calls of one run, and what they used together: held to the limits of the day, counted against them, and
 * kept in the run's log. Made anew for every job, so what is counted is never another run's.
 *
 * `apart`: the run is the Security auditor's. It has a limit of its own and takes nothing from the project's or the
 * computer's, and since it reads all of the code no secret goes into its log, to the screens or into its error.
 */
export function projectCalls(
  d: {
    store: BotStore;
    settings: () => BotsAll;
    limit: ReturnType<typeof botLimit>;
    logs: RunLogs;
    platform: Pick<
      Platform,
      'opencodeCommand' | 'claudeCommand' | 'codexCommand'
    >;
    run: typeof runWithInput;
    reader: Pick<OpenCodeAsk, 'sessionModels'>;
    /** Another command line than plain `claude` (a fake in tests). */
    claudeBase?: string;
    codex: CodexHere;
    /** A line of a run's output, for the screens. */
    onLine?: (project: string, runId: string, line: string) => void;
  },
  project: string,
  { apart = false }: { apart?: boolean } = {},
): Pick<RunDeps, 'call' | 'usage' | 'onLine'> {
  const { store, limit, logs, onLine } = d;
  const mask = apart ? runMask() : undefined;
  const settings = () => botsOf(d.settings(), project);
  /** What the calls reported themselves (all but OpenCode's do), added up. */
  let reportedUse: Used | null = null;
  const between = (since: number, until: number) =>
    apart
      ? limit.between(project, since, until, auditTitlePrefix)
      : limit.between(project, since, until);
  // What the run reported itself (all but OpenCode do, when they end); else OpenCode's database, by the minutes.
  const usage = async (since: number, until: number) =>
    reportedUse ?? (await between(since, until));

  /** What is left today of the own limit of the bot this run is of; null when it has none. */
  const botRoom = async (runId: string): Promise<Room | null> => {
    const run = store.run(project, runId);
    if (!run) return null;
    const { botId } = run;
    const today = store.usedBy(project, botId, dayWindow(Date.now()).day);
    if (apart)
      // The day's count knows only runs that ended, and this one may have made a call before.
      return dayRoom(
        auditLimitOf(settings(), botId),
        addUsed(today, await usage(Date.parse(run.startedAt), Date.now())),
      );
    const own = ownLimitOf(settings(), botId);
    return own && dayRoom(own, today);
  };

  return {
    usage,
    // The run itself reads its lines whole (`call`'s own `onLine`): one can hold the report.
    ...(onLine
      ? {
          onLine: (runId: string, line: string) =>
            onLine(project, runId, mask ? mask(line) : line),
        }
      : {}),
    call: async (o) => {
      logs.start(
        project,
        o.runId,
        [
          `started: ${new Date().toISOString()}`,
          `model: ${o.model}`,
          `work folder: ${o.work}`,
          `out folder: ${o.out}`,
          '--- the prompt',
          o.prompt,
        ].join('\n'),
        { goesOn: o.goesOn, mask },
      );
      try {
        const since = Date.now();
        // What the agent says it used as it goes (all but OpenCode); else OpenCode's database, by the minutes.
        let using: Used | null = null;
        const today = apart ? null : await limit.usage(project);
        const onComputer = apart ? null : await limit.computerUsage();
        const bot = await botRoom(o.runId);
        // A try is not billed, also when it fails: its session has to be known before that. Only a try's is told
        // here, so that what a failed real run costs a customer stays as it was. Codex tells it of every run (`...o`).
        const run = store.run(project, o.runId);
        let untold = run !== null && isUnpostedTry(run);
        const r = await withCeiling({
          // The limit as it is set, also for a try on a computer whose bots are not switched on.
          room: today && roomLeft(settings().limit, today),
          // And this computer's limit for all projects, which every run and try is held to as well.
          computer:
            onComputer && dayRoom(computerLimitOf(d.settings()), onComputer),
          // And the bot's own limit, on top of both.
          bot,
          signal: o.signal,
          used: () => using ?? between(since, Date.now()),
          run: (signal) =>
            agentCall(
              {
                platform: d.platform,
                run: d.run,
                sessionModels: (id) => d.reader.sessionModels(id),
                claudeBase: d.claudeBase,
                codex: d.codex,
                // Whether the run ends well or not: what it used counts for the run and against the day.
                onUsed: (used) => {
                  reportedUse = reportedUse ? addUsed(reportedUse, used) : used;
                  if (apart) return;
                  void store
                    .addReported(project, dayWindow(Date.now()).day, used)
                    .catch(() => undefined);
                },
                onUsing: (used) => {
                  using = used;
                },
              },
              {
                project,
                apart,
                ...o,
                signal,
                onLine: (line) => {
                  const session = untold ? sessionIn(line) : null;
                  if (session !== null) {
                    untold = false;
                    o.onSession?.(session);
                  }
                  logs.add(project, o.runId, line);
                  o.onLine?.(line);
                },
              },
            ),
        });
        await logs.end(project, o.runId, { out: o.out, second: o.goesOn });
        return r;
      } catch (e) {
        const error =
          e instanceof BotCallFailed
            ? [e.reason, e.detail].filter(Boolean).join('\n')
            : String(e);
        await logs.end(project, o.runId, {
          out: o.out,
          second: o.goesOn,
          // Masked here already, so that what it shows is known when the report is kept.
          error: mask ? mask(error) : error,
        });
        throw mask ? maskError(e, mask) : e;
      }
    },
  };
}
