import { isUnbilled, type Build } from '../../shared/botBuild';
import type { CostRecord } from '../../shared/ledger';
import type { Task } from '../../shared/types';
import { sessionsOf } from '../bots/implement/steps';
import type { Interval } from '../../shared/time';
import type { AgentRun } from '../time/AgentRuns';

/** The build a request was for, with its bot and project (a connection id); null for any other request. */
export type BuildOf = (
  r: CostRecord,
) => { id: string; bot: string; project: string } | null;

/** What an agent asked for just before it ended can be written down a moment later. */
const AFTER_MS = 60_000;

/** Every build that is kept, with its sessions: those it knows, and those its task has. */
const conversations = (d: {
  tasks: Pick<Task, 'botBuild' | 'botSessions'>[];
  builds: Build[];
}): [Build, string[]][] =>
  d.builds.map((b) => [
    b,
    [
      ...sessionsOf(b),
      ...d.tasks.flatMap((t) =>
        t.botBuild === b.id ? (t.botSessions ?? []) : [],
      ),
    ],
  ]);

/** When a person had the build, from the first moment on; one they kept is theirs from then on. */
const personsTimes = (b: Build): Interval[] =>
  (b.steers ?? []).map(({ from, until }) => {
    const isKept =
      until === null ||
      (b.endedAt !== null && Date.parse(until) >= Date.parse(b.endedAt));
    return [Date.parse(from), isKept ? Infinity : Date.parse(until)];
  });

/**
 * The times between the runs of one session, taken to be a person's who went on in it. A run that a crash of Shellie lost
 * leaves such a gap too: what the bot used in it then counts as the person's.
 */
function betweenRuns(runs: Interval[]): Interval[] {
  const sorted = runs.toSorted((a, b) => a[0] - b[0]);
  return sorted
    .slice(1)
    .map(([from], i): Interval => [sorted[i]![1] + AFTER_MS, from]);
}

/**
 * A build runs in a task, so the ledger files its cost under that task. This tells it from what a person did there: by
 * the sessions of the build, up to its end and not while a person had it, as they go on in the builder's session. The
 * build and its task keep them, and the record of its runs does when those are gone.
 */
export function buildOfRecords(d: {
  tasks: Pick<Task, 'botBuild' | 'botSessions'>[];
  builds: Build[];
  runs?: readonly AgentRun[];
  sessionOf: (recordId: string) => string | null;
  parentOf?: (recordId: string) => string | null;
}): BuildOf {
  type Known = {
    of: NonNullable<ReturnType<BuildOf>>;
    until: number;
    persons: Interval[];
  };
  const bySession = new Map<string, Known>();
  const runsBySession = new Map<string, Interval[]>();
  for (const { build, session, at } of d.runs ?? []) {
    if (!build) continue;
    const { id, bot, project } = build;
    const runs = runsBySession.get(session) ?? [];
    runs.push([at[0]![0], at.at(-1)![1]]);
    runsBySession.set(session, runs);
    bySession.set(session, {
      of: { id, bot, project },
      until: Math.max(...runs.map(([, end]) => end)) + AFTER_MS,
      persons: [],
    });
  }
  for (const [session, runs] of runsBySession)
    bySession.get(session)!.persons = betweenRuns(runs);
  for (const [b, sessions] of conversations(d)) {
    const known: Known = {
      of: { id: b.id, bot: b.bot, project: b.project },
      until: b.endedAt === null ? Infinity : Date.parse(b.endedAt) + AFTER_MS,
      persons: personsTimes(b),
    };
    for (const s of sessions) bySession.set(s, known);
  }
  const known = (session: string | null | undefined) =>
    session ? bySession.get(session) : undefined;
  return (r) => {
    const { level } = r.attribution;
    if (bySession.size === 0 || (level !== 'task' && level !== 'repo'))
      return null;
    const k = known(d.sessionOf(r.id)) ?? known(d.parentOf?.(r.id));
    const at = Date.parse(r.at);
    return k &&
      at <= k.until &&
      !k.persons.some(([from, to]) => at >= from && at < to)
      ? k.of
      : null;
  };
}

/**
 * Whether a request was made in a conversation of a build that costs a customer nothing yet (`isUnbilled`), by the bot
 * or by a person who had the build. That it is not billable says nothing of the hours a person worked in its task.
 */
export function practisedRecords(d: {
  tasks: Pick<Task, 'botBuild' | 'botSessions'>[];
  builds: Build[];
  sessionOf: (recordId: string) => string | null;
  parentOf?: (recordId: string) => string | null;
}): (r: Pick<CostRecord, 'id'>) => boolean {
  const sessions = new Set(
    conversations(d).flatMap(([b, ids]) => (isUnbilled(b) ? ids : [])),
  );
  const has = (id: string | null | undefined) => !!id && sessions.has(id);
  return (r) =>
    sessions.size > 0 && (has(d.sessionOf(r.id)) || has(d.parentOf?.(r.id)));
}
