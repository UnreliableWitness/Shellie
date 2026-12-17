import type { MarksPart } from '../../trackers/Tracker';
import type { Lock } from '../run/lock';

/**
 * One run per bot and pushed version of a pull request, across computers. How the claim and the marks are kept is
 * the tracker's (`MarksPart.prClaim`; on Azure DevOps statuses on the pull request, `trackers/azure/prLock.ts`);
 * what they say is the same everywhere (`prState` in `shared/botPr`).
 */
export type PrLockTracker = {
  marks: Pick<MarksPart, 'prClaim' | 'prRelease' | 'prMark'>;
};
export type PrWhere = {
  place: string;
  repoId: string;
  prId: number;
  version: number;
  /** The version's commit, for a tracker that keeps claims and marks by commit. */
  head: string | null;
  botId: string;
};

/**
 * Puts this computer's claim on the version and reads back who holds it. The claim's handle when it is this
 * computer's; null when the version is done, held by another, or failed too often.
 */
export const claimPr = (
  d: { tracker: PrLockTracker; token: () => string },
  w: PrWhere,
  o: { person: string; staleBefore: string },
): Promise<string | null> =>
  d.tracker.marks.prClaim(w.place, w.repoId, w.prId, {
    botId: w.botId,
    version: w.version,
    head: w.head,
    token: d.token(),
    person: o.person,
    staleBefore: o.staleBefore,
  });

/** Takes this computer's claim away; a claim that stays counts for half an hour and no longer. */
export async function releasePr(
  d: { tracker: PrLockTracker },
  w: PrWhere,
  claim: string,
): Promise<void> {
  await d.tracker.marks
    .prRelease(w.place, w.repoId, w.prId, claim)
    .catch(() => undefined);
}

const mark = (
  d: { tracker: PrLockTracker },
  w: PrWhere,
  state: 'checked' | 'failed',
  person: string,
) =>
  d.tracker.marks.prMark(w.place, w.repoId, w.prId, {
    botId: w.botId,
    version: w.version,
    head: w.head,
    state,
    person,
  });

/** The version is done: the bot's mark goes on, then the claim comes off. */
export async function donePr(
  d: { tracker: PrLockTracker },
  w: PrWhere,
  claim: string | null,
  person: string,
): Promise<void> {
  await mark(d, w, 'checked', person);
  if (claim !== null) await releasePr(d, w, claim);
}

/** One failed run is noted on the version, and the claim comes off. */
export async function failedPr(
  d: { tracker: PrLockTracker },
  w: PrWhere,
  claim: string,
  person: string,
): Promise<void> {
  await mark(d, w, 'failed', person).catch(() => undefined);
  await releasePr(d, w, claim);
}

/**
 * The pull request lock behind the run driver's one shape. A failure is noted on the version whatever this
 * computer's own count: the count that leaves a version alone is the version's (`PR_FAILURES`), so every computer
 * reads the same.
 */
export function prLock<T extends { where: PrWhere }>(d: {
  tracker: PrLockTracker;
  token: () => string;
  person: string;
  /** ISO: a claim posted before it is nobody's any more. */
  staleBefore: () => string;
}): Lock<T> {
  return {
    jitterMs: 2000,
    async claim({ where }) {
      const claim = await claimPr(d, where, {
        person: d.person,
        staleBefore: d.staleBefore(),
      });
      if (claim === null) return null;
      return {
        // The mark goes on; once more when the tracker did not take it, so a posted version is not read again.
        done: () =>
          donePr(d, where, claim, d.person).catch(() =>
            donePr(d, where, claim, d.person),
          ),
        release: () => releasePr(d, where, claim),
        failed: () => failedPr(d, where, claim, d.person),
      };
    },
  };
}
