import { whyNoCodex, type AgentProbe } from '../../shared/agents';

/** The Codex of this computer. */
export type CodexHere = {
  /** Codex's own folder, where it keeps its sessions. */
  home: string;
  /** Looks for the program; an answer that will do is kept for a while. */
  find: () => Promise<AgentProbe>;
  /** Told when a run ended because Codex is used up, and waited for: the next run may not start on it. */
  usedUp?: () => Promise<void>;
};

const KEEP_MS = 60 * 60_000;

/** Unlike `opencodeHere` it is waited for: a run has the time, and must not be refused before the first answer. */
export function codexHere(d: {
  home: string;
  probe: () => Promise<AgentProbe>;
  now: () => number;
  usedUp: () => Promise<void>;
}): CodexHere {
  let kept: { probe: AgentProbe; at: number } | null = null;
  return {
    home: d.home,
    usedUp: d.usedUp,
    find: async () => {
      if (kept && d.now() - kept.at < KEEP_MS) return kept.probe;
      const probe = await d.probe();
      // The person may be installing it, so a no is asked again.
      kept = whyNoCodex(probe) === null ? { probe, at: d.now() } : null;
      return probe;
    },
  };
}
