import { isUnbilled, type Build } from '../../../shared/botBuild';
import type { Task } from '../../../shared/types';
import type { TaskServices } from '../../tasks/taskServices';
import type { UsageStore } from '../../usage/UsageStore';
import { sessionsOf } from './steps';

/**
 * What a build practised is used: a pull request of it is open, or a person took it over. From then on all of it costs
 * the customer: each session the task had of the bot, and the hours of its agents. Doing it twice changes nothing.
 * Gives what is to be saved on the build after it.
 */
export async function countUsed(
  d: {
    usage: Pick<UsageStore, 'setBillable'>;
    services: Pick<TaskServices, 'addHours'>;
  },
  b: Build,
  task: Task,
): Promise<Pick<Build, 'practising' | 'unbilled'>> {
  if (isUnbilled(b)) {
    // The build knows only the last session of each round.
    for (const id of new Set([...(task.botSessions ?? []), ...sessionsOf(b)]))
      await d.usage.setBillable(task.id, id, true);
    for (const worked of b.rounds.flatMap((r) => r.stretches ?? []))
      await d.services.addHours(task.id, worked);
  }
  return { practising: false, unbilled: undefined };
}
