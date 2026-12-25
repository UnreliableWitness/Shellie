import type { Build } from '../../shared/botBuild';
import type { CostRecord } from '../../shared/ledger';
import type { Task } from '../../shared/types';
import { sessionsOf } from '../bots/implement/steps';
import type { AgentRun } from '../time/AgentRuns';

/** The build a request was for, with its bot and project (a connection id); null for any other request. */
export type BuildOf = (
  r: CostRecord,
) => { id: string; bot: string; project: string } | null;

/** What an agent asked for just before it ended can be written down a moment later. */
const AFTER_MS = 60_000;

/**
 * A build runs in a task, so the ledger files its cost under that task. This tells it from what a person did there: by
 * the sessions of the build, up to its end, as a person who takes it over goes on in the builder's session. The build
 * and its task keep them, and the record of its runs does when those are gone.
 */
export function buildOfRecords(d: {
  tasks: Pick<Task, 'botBuild' | 'botSessions'>[];
  builds: Build[];
  runs?: readonly AgentRun[];
  sessionOf: (recordId: string) => string | null;
  parentOf?: (recordId: string) => string | null;
}): BuildOf {
  type Known = { of: NonNullable<ReturnType<BuildOf>>; until: number };
  const bySession = new Map<string, Known>();
  for (const { build, session, at } of d.runs ?? []) {
    if (!build) continue;
    const { id, bot, project } = build;
    const until = Math.max(
      at.at(-1)![1] + AFTER_MS,
      bySession.get(session)?.until ?? 0,
    );
    bySession.set(session, { of: { id, bot, project }, until });
  }
  const kept = new Map(d.builds.map((b) => [b.id, b]));
  const add = (b: Build, sessions: string[]) => {
    const until =
      b.endedAt === null ? Infinity : Date.parse(b.endedAt) + AFTER_MS;
    for (const s of sessions)
      bySession.set(s, {
        of: { id: b.id, bot: b.bot, project: b.project },
        until,
      });
  };
  for (const b of d.builds) add(b, sessionsOf(b));
  for (const t of d.tasks) {
    const b = t.botBuild ? kept.get(t.botBuild) : undefined;
    if (b) add(b, t.botSessions ?? []);
  }
  const known = (session: string | null | undefined) =>
    session ? bySession.get(session) : undefined;
  return (r) => {
    const { level } = r.attribution;
    if (bySession.size === 0 || (level !== 'task' && level !== 'repo'))
      return null;
    const k = known(d.sessionOf(r.id)) ?? known(d.parentOf?.(r.id));
    return k && Date.parse(r.at) <= k.until ? k.of : null;
  };
}
