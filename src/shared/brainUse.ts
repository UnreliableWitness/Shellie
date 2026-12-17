/**
 * How much a task's agent used the brain, counted from the task's Claude Code sessions: the brain files it read
 * itself, the searches it ran in the brain's folder and the questions it handed to the brain agent.
 */
import { plural } from './text';

export type BrainUse = {
  /** Times the task's agent read a file of the brain itself. */
  reads: number;
  /** The different files it read, from the brain's folder (`wiki/a.md`), in the order first read; at most USE_FILES. */
  files: string[];
  /** How many different files it read (all of them, also past USE_FILES). */
  fileCount: number;
  /** Searches it ran in the brain's folder. */
  searches: number;
  /** Questions it handed to the brain agent. */
  asks: number;
  /** The task's Claude Code sessions that were counted (the saved ones). */
  sessions: number;
  /** Characters that came into the task's conversation from all of that (what was read, found and answered). */
  chars: number;
};

/** How many file names are kept. */
export const USE_FILES = 30;

export const NO_BRAIN_USE: BrainUse = {
  reads: 0,
  files: [],
  fileCount: 0,
  searches: 0,
  asks: 0,
  sessions: 0,
  chars: 0,
};

/** Roughly how many tokens the characters are: four characters a token, to the nearest hundred. */
export const useTokens = (u: Pick<BrainUse, 'chars'>): number =>
  Math.round(u.chars / 4 / 100) * 100;

/** "read 4 pages, searched it twice, asked the brain agent 3 questions"; null when the agent never used the brain. */
export function brainUseWords(u: BrainUse): string | null {
  const parts = [
    ...(u.asks > 0
      ? [`asked the brain agent ${plural(u.asks, 'question')}`]
      : []),
    ...(u.fileCount > 0 ? [`read ${plural(u.fileCount, 'file')} itself`] : []),
    ...(u.searches > 0 ? [`searched it ${plural(u.searches, 'time')}`] : []),
  ];
  if (!parts.length) return null;
  return parts.length === 1
    ? parts[0]
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
