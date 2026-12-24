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
  /** The fixes, first the main one; none when nothing here can help. */
  fixes: JobReasonFix[];
  /** The raw error helps here: Activity shows it under Details, and other screens point there. */
  details: boolean;
};

const NAME: Record<BrainAgent, string> = {
  claude: 'Claude Code',
  opencode: 'OpenCode',
};

/** Claude Code's model names as a person reads them. */
const MODEL_NAME: Record<string, string> = {
  haiku: 'Haiku',
  sonnet: 'Sonnet',
  opus: 'Opus',
};

/** What the words need to know of the job beside its reason. */
export type ReasonContext = {
  failedIn?: BrainJob['failedIn'];
  kind?: BrainJob['kind'];
  model?: string | null;
  /** The job's rights fixed its model (a relate pass on Haiku): the brain's settings cannot change it. */
  modelFixed?: boolean;
  /** It ran on another computer (a settle a colleague's Shellie ran): the words say so, and offer no fix here. */
  elsewhere?: boolean;
};

const THERE = 'on the computer that ran it';

/** The sentence for a reason on an agent, without the fix. */
export function reasonSentence(
  reason: BrainJobReason,
  agent: BrainAgent,
  c: ReasonContext = {},
): string {
  const where = c.elsewhere ? THERE : 'on this computer';
  switch (reason) {
    case 'not-signed-in':
      if (c.elsewhere)
        return agent === 'opencode'
          ? `OpenCode was not signed in to its model provider ${THERE}.`
          : `Claude Code was not signed in ${THERE}.`;
      return agent === 'opencode'
        ? 'OpenCode is not signed in to its model provider on this computer.'
        : 'Claude Code is not signed in on this computer.';
    case 'not-installed':
      return c.elsewhere
        ? `${NAME[agent]} was not installed ${THERE}.`
        : `${NAME[agent]} is not installed on this computer.`;
    case 'out-of-usage':
      if (c.elsewhere)
        return `${agent === 'opencode' ? 'The model OpenCode runs on' : 'Claude Code'} had reached its usage limit ${THERE}.`;
      return agent === 'opencode'
        ? 'The model OpenCode runs on has reached its usage limit. Try again later.'
        : 'Claude Code has reached its usage limit. Try again later.';
    case 'model-not-offered':
      if (agent === 'opencode')
        // OpenCode says "Model not found" both for a model it does not offer and for a provider it is not signed in to.
        return `OpenCode ${where} could not use the model this job runs on: it may not be signed in to that model's provider, or it may not offer the model.`;
      if (c.modelFixed)
        return `Claude Code ${where} does not offer ${MODEL_NAME[c.model ?? ''] ?? 'the model'}, which this ${c.kind === 'relate' || c.kind === 'link' || c.kind === 'ways' ? 'pass' : 'job'} runs on.`;
      return `The model this job runs on is not offered by Claude Code ${where}. Pick another in the brain's settings.`;
    case 'timed-out':
      return 'The agent did not answer in time.';
    case 'other':
      // A job can fail before its agent starts, or after it answered: then the agent did not stop. A job failed
      // after it ended (it clashed with a colleague's change too often) says where it failed nowhere.
      return c.failedIn === 'agent'
        ? 'The agent stopped before it answered.'
        : c.failedIn === 'start'
          ? 'The job could not start.'
          : c.failedIn === 'output'
            ? 'Shellie did not keep what the agent wrote.'
            : 'The job did not finish.';
  }
}

function fixesFor(
  reason: BrainJobReason,
  agent: BrainAgent,
  c: ReasonContext,
): JobReasonFix[] {
  if (c.elsewhere) return [];
  switch (reason) {
    case 'not-signed-in':
      return ['sign-in'];
    case 'not-installed':
      return ['install'];
    case 'model-not-offered':
      if (agent === 'opencode') return ['sign-in', 'brain-settings'];
      return c.modelFixed ? [] : ['brain-settings'];
    default:
      return [];
  }
}

/** A failed job's words: from its reason (a job failed before reasons existed reads as `other`). */
export function jobReasonWords(
  job: Pick<BrainJob, 'reason' | 'agent' | 'failedIn'> &
    Partial<Pick<BrainJob, 'kind' | 'model' | 'modelFixed'>>,
  o: { elsewhere?: boolean } = {},
): JobReasonWords {
  const reason = job.reason ?? 'other';
  const c: ReasonContext = {
    failedIn: job.failedIn,
    kind: job.kind,
    model: job.model,
    modelFixed: job.modelFixed,
    elsewhere: o.elsewhere,
  };
  return {
    text: reasonSentence(reason, job.agent, c),
    fixes: fixesFor(reason, job.agent, c),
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
