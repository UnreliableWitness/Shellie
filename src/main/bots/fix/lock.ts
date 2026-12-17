import { buildMark } from '../../../shared/botFix';
import type { BotBuild } from '../../services/AdoClient';
import type { MarksPart } from '../../trackers/Tracker';
import type { Lock } from '../run/lock';

/**
 * The failed build lock behind the run driver's one shape. A build has no place for a lock the way a pull request
 * has statuses, so the claim is its mark: a git ref in the build's repository that can be made only once
 * (`buildMark`). The mark is also the done mark, and a build's own failure keeps it: a build is tried once.
 * This computer's own reasons (a stop, sleep, the limit, no clone, no agent) give it back, only while it still holds
 * the commit this computer wrote (`2026-12-06-bots-review-fixes.md`, T4).
 */
export function buildLock(d: {
  tracker: { marks: Pick<MarksPart, 'createRef' | 'deleteRef'> };
  adoProject: string;
  botId: string;
}): Lock<BotBuild> {
  return {
    jitterMs: 2000,
    async claim(b) {
      const mark = buildMark(d.botId, b.id);
      // Of the computers that try, one makes it.
      if (
        !(await d.tracker.marks.createRef(
          d.adoProject,
          b.repoId,
          mark,
          b.commit,
        ))
      )
        return null;
      return {
        release: async () => {
          await d.tracker.marks
            .deleteRef(d.adoProject, b.repoId, mark, b.commit)
            .catch(() => false);
        },
        failed: async () => undefined,
      };
    },
  };
}
