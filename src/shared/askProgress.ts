/** What an ask's agent is doing, as main tells the renderer while the run is under way (`ask:progress`). */

/** One thing the agent did, in words. Never raw tool output, never the agent's thinking. */
export type AskStep = {
  kind: 'read' | 'search' | 'edit' | 'write' | 'other';
  label: string;
};

/** How many steps of a run are kept; older ones are only counted. */
export const ASK_STEPS_MAX = 40;

export type AskProgress = {
  /** The newest steps, oldest first, at most `ASK_STEPS_MAX`. */
  steps: AskStep[];
  /** How many steps came before the ones kept. */
  earlier: number;
  /** The answer as far as it has been written; empty when the agent does not say. */
  text: string;
};

export const NO_PROGRESS: AskProgress = { steps: [], earlier: 0, text: '' };

/** The key of a task's question to its brain, of a dream's ask, and of a running brain job, in `ask:progress`. */
export const brainAskKey = (taskId: string) => `brain:${taskId}`;
export const dreamAskKey = (repoId: string) => `dream:${repoId}`;
export const brainJobKey = (jobId: string) => `brain-job:${jobId}`;
/** The key of one proposal's asks: what is on screen, what ended unseen, what waits to be asked next. */
export const dreamThreadKey = (repoId: string, proposalId: string) =>
  `dream:${repoId}:${proposalId}`;

/** A dream's ask ended (`ask:ended`): which proposal, by its title, and what came of it. */
export type DreamAskEnded = {
  repoId: string;
  proposalId: string;
  title: string;
  outcome: 'changed' | 'answer' | 'failed' | 'stopped';
};
