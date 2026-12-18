import {
  isPrFree,
  PR_FAILURES,
  PR_GENRE,
  prState,
} from '../../../shared/botPr';
import type { BotPrMark, BotPrStatus } from '../../../shared/botTracker';
import type { AdoClient } from '../../services/AdoClient';
import type { MarksPart } from '../Tracker';

/**
 * The bots' pull request lock on Azure DevOps. The claim and the marks are statuses on the pull request (genre
 * `shellie-bot`, name the bot's id, for that version). Azure DevOps numbers a pull request's statuses as they come
 * in and never reuses a number: of the claims that are there, the lowest number wins, and every writer reads the
 * same answer (`tools/ado/pr-claim-check.mjs`, 2026-12-06: six writers at once, five rounds, one winner each time,
 * seen by all).
 *
 *   checking <token> · <person>’s computer   pending        a claim; it counts for half an hour
 *   checked · <person>’s computer            succeeded      the bot's mark: this version is done
 *   failed                                   notApplicable  one failed run; after three the version is left alone
 */
export type PrStatusClient = Pick<
  AdoClient,
  'botPrStatuses' | 'addPrStatus' | 'deletePrStatus'
>;

/** "checked · Anna Peeters’s computer" gives "Anna Peeters". */
const personOf = (description: string): string | null => {
  const m = /·\s*(.+?)[’']s computer\s*$/.exec(description);
  return m ? m[1].trim() : null;
};

const stateOf = (description: string): BotPrMark['state'] | null =>
  description.startsWith('checking')
    ? 'checking'
    : description.startsWith('checked')
      ? 'checked'
      : description.startsWith('failed')
        ? 'failed'
        : null;

/** The bots' statuses as claims and marks, `botId`'s or every bot's, lowest number first. */
export function prMarksOf(
  statuses: BotPrStatus[],
  botId: string | null,
): BotPrMark[] {
  return statuses
    .filter((s) => s.genre === PR_GENRE && (botId === null || s.name === botId))
    .sort((a, b) => a.id - b.id)
    .flatMap((s) => {
      const state = stateOf(s.description);
      return state
        ? [
            {
              botId: s.name,
              version: s.version,
              state,
              person: personOf(s.description),
              at: s.createdAt,
              claim: state === 'checking' ? String(s.id) : null,
            },
          ]
        : [];
    });
}

/** The lock's members of the marks part, over the client's pull request statuses. */
export function azurePrLock(
  client: PrStatusClient,
): Pick<
  MarksPart,
  'prMarks' | 'prClaim' | 'prRelease' | 'prMark' | 'prForgive'
> {
  const marks = async (
    place: string,
    repoId: string,
    prId: number,
    botId: string | null,
  ) => prMarksOf(await client.botPrStatuses(place, repoId, prId), botId);
  const release = (
    place: string,
    repoId: string,
    prId: number,
    claim: string,
  ) => client.deletePrStatus(place, repoId, prId, Number(claim));

  return {
    prMarks: marks,

    async prClaim(place, repoId, prId, c) {
      const w = { botId: c.botId, version: c.version };
      const read = async () =>
        prState(await marks(place, repoId, prId, c.botId), w, c.staleBefore);
      if (!isPrFree(await read())) return null;
      const claim = String(
        await client.addPrStatus(place, repoId, prId, {
          genre: PR_GENRE,
          name: c.botId,
          state: 'pending',
          description: `checking ${c.token} · ${c.person}’s computer`,
          version: c.version,
        }),
      );
      const letGo = () =>
        release(place, repoId, prId, claim).catch(() => undefined);
      let after;
      try {
        after = await read();
      } catch (e) {
        // Who holds it cannot be told: this computer lets go rather than run beside another.
        await letGo();
        throw e;
      }
      if (
        !after.done &&
        after.failures < PR_FAILURES &&
        after.claim?.claim === claim
      )
        return claim;
      await letGo();
      return null;
    },

    prRelease: release,

    async prMark(place, repoId, prId, m) {
      await client.addPrStatus(
        place,
        repoId,
        prId,
        m.state === 'checked'
          ? {
              genre: PR_GENRE,
              name: m.botId,
              state: 'succeeded',
              description: `checked · ${m.person}’s computer`,
              version: m.version,
            }
          : {
              genre: PR_GENRE,
              name: m.botId,
              state: 'notApplicable',
              description: 'failed',
              version: m.version,
            },
      );
    },

    async prForgive(place, repoId, prId, botId, version) {
      for (const s of await client.botPrStatuses(place, repoId, prId))
        if (
          s.genre === PR_GENRE &&
          s.name === botId &&
          s.version === version &&
          s.description.startsWith('failed')
        )
          await client.deletePrStatus(place, repoId, prId, s.id);
    },
  };
}
