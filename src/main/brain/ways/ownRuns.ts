import type { BotStore } from '../../bots/BotStore';
import type { BuildStore } from '../../bots/implement/BuildStore';
import { sessionsOf } from '../../bots/implement/steps';
import type { Task } from '../../../shared/types';
import type { ConnectionStore } from '../../services/ConnectionStore';
import { ownRunsOf } from '../../sessions/allSessions';
import type { AskThreadStore } from '../askThreads';
import type { BrainStore } from '../BrainStore';
import type { BrainJobRunner } from '../jobs';
import type { RunLog } from '../runLog';
import { capturedSessionIds } from '../state';
import type { WaysDeps } from './training';

/** Which of the agent sessions on this computer Shellie ran itself: its bots, builds, dreams, brain jobs and questions. */
export function createOwnRuns(d: {
  /** The folders Shellie's own runs work in. */
  folders: string[];
  brains: Pick<BrainStore, 'list'>;
  runLog: Pick<RunLog, 'read'>;
  /** The brain's jobs that run or wait. */
  jobs: BrainJobRunner['jobs'];
  askThreads: Pick<AskThreadStore, 'list'>;
  tasks: () => Task[];
  connections: Pick<ConnectionStore, 'list'>;
  bots: Pick<BotStore, 'allRuns'>;
  builds: Pick<BuildStore, 'ofTask' | 'all'> | null;
}): WaysDeps['ownRuns'] {
  const sessionIdsIn = (xs: readonly { sessionId?: string | null }[]) =>
    xs.flatMap((x) => x.sessionId ?? []);
  return async () => {
    const all = d.brains.list();
    const logged = await Promise.all(all.map((b) => d.runLog.read(b.id)));
    const builds = [
      ...d.tasks().flatMap((t) => d.builds?.ofTask(t.id) ?? []),
      // Also those whose task was discarded.
      ...d.connections.list().flatMap((c) => d.builds?.all(c.id) ?? []),
    ];
    const asked = () => {
      try {
        return d.askThreads.list();
      } catch {
        // Safe to go on: a question runs in its brain's folder. No session there is ever read, and the folder of a
        // brain Shellie no longer has cannot be given by hand.
        console.error('[brain] the kept questions were left out of the runs');
        return [];
      }
    };
    return ownRunsOf(d.folders, [
      d.tasks().flatMap((t) => t.botSessions ?? []),
      builds.flatMap(sessionsOf),
      sessionIdsIn(d.bots.allRuns()),
      sessionIdsIn(logged.flat()),
      // Those that run now are not in the log yet.
      sessionIdsIn(all.flatMap((b) => d.jobs(b.id))),
      all.flatMap((b) => capturedSessionIds(b.path)),
      sessionIdsIn(
        asked().flatMap((t) => t.exchanges.map((e) => e.answer ?? {})),
      ),
    ]);
  };
}
