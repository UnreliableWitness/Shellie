import { PR_GENRE } from '../../../shared/botPr';
import type { BotPrStatus } from '../../services/AdoClient';
import type { MarksPart } from '../../trackers/Tracker';
import type { Lock } from '../run/lock';

/**
 * One run per bot and pushed version of a pull request, across computers. The claim and the marks are statuses on
 * the pull request (genre `shellie-bot`, name the bot's id, for that version). Azure DevOps numbers a pull
 * request's statuses as they come in and never reuses a number: of the claims that are there, the lowest number
 * wins, and every writer reads the same answer (`tools/ado/pr-claim-check.mjs`, 2026-12-06: six writers at once,
 * five rounds, one winner each time, seen by all).
 *
 *   checking <token> · <person>   pending        a claim; it counts for half an hour
 *   checked · <person>            succeeded      the bot's mark: this version is done
 *   failed                        notApplicable  one failed run; after three the version is left alone
 */
export const PR_FAILURES = 3;

export type PrLockTracker = {
  marks: Pick<MarksPart, 'prStatuses' | 'addPrStatus' | 'deletePrStatus'>;
};
export type PrWhere = {
  adoProject: string;
  repoId: string;
  prId: number;
  version: number;
  botId: string;
};

export type PrState = {
  done: boolean;
  failures: number;
  /** The claim that holds the version now: the lowest-numbered one that is not stale. */
  claim: BotPrStatus | null;
};

export function prState(
  statuses: BotPrStatus[],
  w: Pick<PrWhere, 'botId' | 'version'>,
  /** ISO: a claim posted before it is nobody's any more. */
  staleBefore: string,
): PrState {
  const own = statuses.filter(
    (s) =>
      s.genre === PR_GENRE && s.name === w.botId && s.version === w.version,
  );
  const stale = Date.parse(staleBefore);
  const claims = own
    .filter(
      (s) =>
        s.description.startsWith('checking') &&
        // A status without a readable time is taken as fresh: better to wait than to run twice.
        !(Date.parse(s.createdAt) < stale),
    )
    .sort((a, b) => a.id - b.id);
  return {
    done: own.some((s) => s.description.startsWith('checked')),
    failures: own.filter((s) => s.description.startsWith('failed')).length,
    claim: claims[0] ?? null,
  };
}

/**
 * The versions before `version` that carry the bot's mark, newest last: the reviews it already did of the pull
 * request, as Azure DevOps holds them, so every computer counts the same.
 */
export function reviewedVersions(
  statuses: BotPrStatus[],
  w: Pick<PrWhere, 'botId' | 'version'>,
): number[] {
  const done = new Set<number>();
  for (const s of statuses)
    if (
      s.genre === PR_GENRE &&
      s.name === w.botId &&
      s.version !== null &&
      s.version < w.version &&
      s.description.startsWith('checked')
    )
      done.add(s.version);
  return [...done].sort((a, b) => a - b);
}

const read = (d: { tracker: PrLockTracker }, w: PrWhere) =>
  d.tracker.marks.prStatuses(w.adoProject, w.repoId, w.prId);

/** Whether the version is free for this bot: not done, not held, not failed too often. */
export const isFree = (s: PrState): boolean =>
  !s.done && s.claim === null && s.failures < PR_FAILURES;

/**
 * Puts this computer's claim on the version and reads back who holds it. The status's id when it is this
 * computer's; null when the version is done, held by another, or failed too often.
 */
export async function claimPr(
  d: { tracker: PrLockTracker; token: () => string },
  w: PrWhere,
  o: { person: string; staleBefore: string },
): Promise<number | null> {
  if (!isFree(prState(await read(d, w), w, o.staleBefore))) return null;
  const id = await d.tracker.marks.addPrStatus(w.adoProject, w.repoId, w.prId, {
    genre: PR_GENRE,
    name: w.botId,
    state: 'pending',
    description: `checking ${d.token()} · ${o.person}’s computer`,
    version: w.version,
  });
  let after: PrState;
  try {
    after = prState(await read(d, w), w, o.staleBefore);
  } catch (e) {
    // Who holds it cannot be told: this computer lets go rather than run beside another.
    await releasePr(d, w, id);
    throw e;
  }
  if (!after.done && after.failures < PR_FAILURES && after.claim?.id === id)
    return id;
  await releasePr(d, w, id);
  return null;
}

/** Takes this computer's claim away; a claim that stays counts for half an hour and no longer. */
export async function releasePr(
  d: { tracker: PrLockTracker },
  w: PrWhere,
  claimId: number,
): Promise<void> {
  await d.tracker.marks
    .deletePrStatus(w.adoProject, w.repoId, w.prId, claimId)
    .catch(() => undefined);
}

/** The version is done: the bot's mark goes on, then the claim comes off. */
export async function donePr(
  d: { tracker: PrLockTracker },
  w: PrWhere,
  claimId: number | null,
  person: string,
): Promise<void> {
  await d.tracker.marks.addPrStatus(w.adoProject, w.repoId, w.prId, {
    genre: PR_GENRE,
    name: w.botId,
    state: 'succeeded',
    description: `checked · ${person}’s computer`,
    version: w.version,
  });
  if (claimId !== null) await releasePr(d, w, claimId);
}

/** One failed run is noted on the version, and the claim comes off. */
export async function failedPr(
  d: { tracker: PrLockTracker },
  w: PrWhere,
  claimId: number,
): Promise<void> {
  await d.tracker.marks
    .addPrStatus(w.adoProject, w.repoId, w.prId, {
      genre: PR_GENRE,
      name: w.botId,
      state: 'notApplicable',
      description: 'failed',
      version: w.version,
    })
    .catch(() => undefined);
  await releasePr(d, w, claimId);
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
      const id = await claimPr(d, where, {
        person: d.person,
        staleBefore: d.staleBefore(),
      });
      if (id === null) return null;
      return {
        // The mark goes on; once more when Azure DevOps did not take it, so a posted version is not read again.
        done: () =>
          donePr(d, where, id, d.person).catch(() =>
            donePr(d, where, id, d.person),
          ),
        release: () => releasePr(d, where, id),
        failed: () => failedPr(d, where, id),
      };
    },
  };
}
