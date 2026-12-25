import type { Build } from '../../shared/botBuild';
import type { CostRecord } from '../../shared/ledger';
import type { Task } from '../../shared/types';
import { sessionsOf } from '../bots/implement/steps';

/** The bot and project (a connection id) whose build a request was for; null for any other request. */
export type BuildOf = (
  r: CostRecord,
) => { bot: string; project: string } | null;

/**
 * A build runs in a task, so the ledger files its cost under that task. This tells it from what a person did there: by
 * the sessions of the build, which the task and the build keep.
 */
export function buildOfRecords(d: {
  tasks: Pick<Task, 'botBuild' | 'botSessions'>[];
  builds: Build[];
  sessionOf: (recordId: string) => string | null;
}): BuildOf {
  const bySession = new Map<string, { bot: string; project: string }>();
  const kept = new Map(d.builds.map((b) => [b.id, b]));
  const add = (b: Build, sessions: string[]) => {
    for (const s of sessions)
      bySession.set(s, { bot: b.bot, project: b.project });
  };
  for (const b of d.builds) add(b, sessionsOf(b));
  for (const t of d.tasks) {
    const b = t.botBuild ? kept.get(t.botBuild) : undefined;
    if (b) add(b, t.botSessions ?? []);
  }
  return (r) => {
    const { level } = r.attribution;
    if (bySession.size === 0 || (level !== 'task' && level !== 'repo'))
      return null;
    const s = d.sessionOf(r.id);
    return s === null ? null : (bySession.get(s) ?? null);
  };
}
