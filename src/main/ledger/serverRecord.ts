import type { CostRecord } from '../../shared/ledger';

/**
 * The record as the company's cost server gets it, or null when it is not sent (yet). The server knows the levels
 * task, repo and none; the ledger keeps a bot's run as `bot`, and only this function, when sending, says it in the
 * server's words: a run on a work item as that work item's cost (`taskId` `bot:<bot>:<work item>`), a run on a pull
 * request or a failed build as its project's overhead (repo level, no repo). A bot record whose connection is gone
 * (organization '') or whose run is not known (`bot` '') is not sent. Brain and dream records are never sent.
 *
 * The two shapes below were never shown to the real server before they shipped (owner's go, 2026-12-07). The
 * sender guards that: the first bot record a server refuses stops bot records for that launch, without an error
 * (`CostSender`), so a server that does not know them costs one request and nothing else.
 */
/** One switch for all of it, read at every send; on. Off holds every bot record back (they are sent once it is on). */
export const botCostSending = { on: true };

export function serverRecord(r: CostRecord): CostRecord | null {
  const a = r.attribution;
  if (a.level === 'brain' || a.level === 'dream') return null;
  if (a.level !== 'bot') return r;
  if (!botCostSending.on) return null;
  if (a.organization === '' || a.bot === '') return null;
  if (a.workItemId === null)
    return {
      ...r,
      attribution: {
        level: 'repo',
        organization: a.organization,
        project: a.project,
        repo: '',
      },
    };
  return {
    ...r,
    attribution: {
      level: 'task',
      taskId: `bot:${a.bot}:${a.workItemId}`,
      organization: a.organization,
      project: a.project,
      workItemId: a.workItemId,
      workItemTitle: a.workItemTitle,
      workItemType: null,
      repo: '',
    },
  };
}
