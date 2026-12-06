import type { CostRecord } from '../../shared/ledger';

/**
 * The record as the company's cost server gets it, or null when it is not sent (yet). The server knows the levels
 * task, repo and none; the ledger keeps a bot's run as `bot`, and only this function, when sending, says it in the
 * server's words: a run on a work item as that work item's cost (`taskId` `bot:<bot>:<work item>`), a run on a pull
 * request or a failed build as its project's overhead (repo level, no repo). A bot record whose connection is gone
 * (organization '') or whose run is not known (`bot` '') is not sent. Brain and dream records are never sent.
 *
 * Bot records are HELD BACK for now (`botCostSending`): the two shapes below were never shown to the real server,
 * and a server that refuses them would leave every connected colleague with a standing error and a retry of each
 * record on every pass. They stay billable in Shellie's own report; set the flag once the server is known to take
 * them, and the records kept until then are sent.
 */
/** One switch, read at every send. Tests of the sending turn it on for themselves. */
export const botCostSending = { on: false };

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
