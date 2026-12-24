/**
 * The weekly digest's part about the ways of working: what changed this week (`waysWeek`), handed to `/digest` as a
 * section for the digest. Ways are named by their `when` alone: no page path and no title of a piece of work.
 */
import { reviewReady, type Brain, type BrainJob } from '../../../shared/brain';
import { whenOf, waysWeek, withoutHidden } from '../../../shared/ways';
import type { JobPrompt } from '../jobs';
import { readSightings, readUses, readWays } from './store';

export function createWaysDigestHook(d: {
  brain: (id: string) => Pick<Brain, 'path' | 'templatesVersion'> | undefined;
  now: () => Date;
}) {
  return {
    promptFor: async (job: BrainJob): Promise<JobPrompt> => {
      if (job.kind !== 'digest') return undefined;
      const brain = d.brain(job.brainId);
      if (!brain || !reviewReady(brain)) return undefined;
      const [ways, uses, sightings] = await Promise.all([
        readWays(brain.path),
        readUses(brain.path),
        readSightings(brain.path),
      ]);
      const week = waysWeek(ways, uses, sightings, d.now());
      const line = (label: string, page: string, after = '') => {
        const when = whenOf(
          withoutHidden(ways.find((w) => w.page === page)?.when ?? ''),
        );
        return when ? [`- ${label}: When ${when}${after}`] : [];
      };
      const lines = [
        ...week.proven.flatMap((p) => line('Became proven', p)),
        ...week.doubtful.flatMap((p) => line('Became doubtful', p)),
        ...week.cameBack.flatMap(({ page, times }) =>
          line(
            'Feedback came back on',
            page,
            ` (${times} ${times === 1 ? 'time' : 'times'})`,
          ),
        ),
      ];
      return lines.length
        ? `/digest ## Ways of working this week\n\n${lines.join('\n')}`
        : undefined;
    },
  };
}
