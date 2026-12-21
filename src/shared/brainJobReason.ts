/**
 * Why a brain job failed, as one plain sentence and an optional fix. Main sets the reason on the job
 * (`brainJobReason` in src/main/brain/jobReason.ts); the window turns it into words here and never reads the job's
 * raw error to decide. The raw error stays on the job for Activity's details.
 */
import type { BrainAgent, BrainJob } from './brain';
import type { SetupReport } from './setup';

export const BRAIN_JOB_REASONS = [
  'not-signed-in',
  'not-installed',
  'out-of-usage',
  'model-not-offered',
  'timed-out',
  'other',
] as const;
export type BrainJobReason = (typeof BRAIN_JOB_REASONS)[number];

/** What a reason's fix does: open the This computer page (the agent's line there), or the brain's settings. */
export type JobReasonFix = 'sign-in' | 'install' | 'brain-settings';

export type JobReasonWords = {
  text: string;
  fix: JobReasonFix | null;
  /** The raw error helps here: Activity shows it under Details, and other screens point there. */
  details: boolean;
};

const NAME: Record<BrainAgent, string> = {
  claude: 'Claude Code',
  opencode: 'OpenCode',
};

/** The sentence for a reason on an agent, without the fix. */
export function reasonSentence(
  reason: BrainJobReason,
  agent: BrainAgent,
  failedIn?: BrainJob['failedIn'],
): string {
  switch (reason) {
    case 'not-signed-in':
      return agent === 'opencode'
        ? 'OpenCode is not signed in to its model provider on this computer.'
        : 'Claude Code is not signed in on this computer.';
    case 'not-installed':
      return `${NAME[agent]} is not installed on this computer.`;
    case 'out-of-usage':
      return agent === 'opencode'
        ? 'The model OpenCode runs on has reached its usage limit. Try again later.'
        : 'Claude Code has reached its usage limit. Try again later.';
    case 'model-not-offered':
      return `The model this job runs on is not offered by ${NAME[agent]} on this computer. Pick another in Settings › brain.`;
    case 'timed-out':
      return 'The agent did not answer in time.';
    case 'other':
      // A job can fail before its agent starts, or after it answered: then the agent did not stop. A job failed
      // after it ended (it clashed with a colleague's change too often) says where it failed nowhere.
      return failedIn === 'agent'
        ? 'The agent stopped before it answered.'
        : failedIn === 'start'
          ? 'The job could not start.'
          : failedIn === 'output'
            ? 'Shellie did not keep what the agent wrote.'
            : 'The job did not finish.';
  }
}

const FIX: Record<BrainJobReason, JobReasonFix | null> = {
  'not-signed-in': 'sign-in',
  'not-installed': 'install',
  'out-of-usage': null,
  'model-not-offered': 'brain-settings',
  'timed-out': null,
  other: null,
};

/** A failed job's words: from its reason (a job failed before reasons existed reads as `other`). */
export function jobReasonWords(
  job: Pick<BrainJob, 'reason' | 'agent' | 'failedIn'>,
): JobReasonWords {
  const reason = job.reason ?? 'other';
  return {
    text: reasonSentence(reason, job.agent, job.failedIn),
    fix: FIX[reason],
    details: reason === 'other',
  };
}

/** The label of a fix's button. */
export const FIX_BUTTON: Record<JobReasonFix, string> = {
  'sign-in': 'Sign in on This computer',
  install: 'Install on This computer',
  'brain-settings': 'Open the brain’s settings',
};

/**
 * Before a job starts: what the setup check's last report says of the brain's agent, when it says the agent cannot
 * run (not installed, or signed out). Null when it is fine, unknown or not checked. The report can be stale.
 */
export function agentSetupReason(
  report: SetupReport | null,
  agent: BrainAgent,
): 'not-installed' | 'not-signed-in' | null {
  const line = report?.checks.find((c) => c.id === agent);
  if (line?.state === 'missing') return 'not-installed';
  if (line?.state === 'signed-out') return 'not-signed-in';
  return null;
}
