import type { Tool } from '../agents/fileTools';

/** What came of a job's look at git's history, on any agent. */
export type HistorySeen = {
  /** Whether git told what changed. */
  toldChanges: () => boolean;
  /** Why git refused the last call; null when it did not, was not asked, or told what changed before. */
  whyNothing: () => string | null;
};

/** Follows one run's `git_read`: `on` gives the same tool, watched. */
export function historyWatch(): HistorySeen & { on: (git: Tool) => Tool } {
  let isTold = false;
  let why: string | null = null;
  return {
    toldChanges: () => isTold,
    whyNothing: () => (isTold ? null : why),
    on: (git) => ({
      ...git,
      call: async (args, signal) => {
        const said = await git.call(args, signal);
        if ('text' in said && said.isError) why = said.text;
        else {
          why = null;
          const words = (args as { args: string[] }).args;
          isTold ||=
            ['diff', 'show'].includes(words[0]!) ||
            words.some((w) => w.includes('..'));
        }
        return said;
      },
    }),
  };
}
