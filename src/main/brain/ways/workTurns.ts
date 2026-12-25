import { withoutSeen } from '../../bots/look/keptOut';
import { withoutPrRequests } from '../../prDraft/protocol';
import { claudeWorkTurns, type WorkTurn } from '../../sessions/workDigest';
import type { WorkToLearn } from './WaysQueue';

/**
 * Reads the sessions of a piece of work, in order. One that is gone or empty is skipped, and Shellie's own requests
 * for a pull request description are left out. A database that cannot be read throws: its sessions are not gone.
 */
export function workTurnsOf(d: {
  claudeFile: (sessionId: string) => Promise<string | null>;
  claude?: (file: string) => Promise<WorkTurn[]>;
  opencode: (sessionIds: readonly string[]) => Promise<WorkTurn[][]>;
}): (sessions: WorkToLearn['sessions']) => Promise<WorkTurn[][]> {
  const claude = d.claude ?? claudeWorkTurns;
  return async (sessions) => {
    const ids = sessions.flatMap((s) => (s.agent === 'opencode' ? [s.id] : []));
    const read = ids.length ? await d.opencode(ids) : [];
    const out: WorkTurn[][] = [];
    for (const s of sessions) {
      let turns: WorkTurn[] = [];
      if (s.agent === 'opencode') turns = read[ids.indexOf(s.id)] ?? [];
      else {
        const file = await d.claudeFile(s.id);
        if (file) turns = await claude(file);
      }
      const own = withoutSeen(withoutPrRequests(turns));
      if (own.length) out.push(own);
    }
    return out;
  };
}
