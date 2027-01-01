/**
 * Why a brain job failed, as one plain sentence and an optional fix. Main sets the reason on the job
 * (`brainJobReason` in src/main/brain/jobReason.ts); the window turns it into words here and never reads the job's
 * raw error to decide. The raw error stays on the job for Activity's details.
 */
import { whyNoCodex } from './agents';
import { BRAIN_AGENT_LABELS, type BrainAgent, type BrainJob } from './brain';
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

/** What a reason's fix does: open the This computer page (the agent's line there), or the brain's models. */
export type JobReasonFix = 'sign-in' | 'install' | 'models';

type JobReasonWords = {
  text: string;
  /** The fixes, first the main one; none when nothing here can help. */
  fixes: JobReasonFix[];
  /** The raw error helps here: Activity shows it under Details, and other screens point there. */
  details: boolean;
};

/** Shellie's own sentence for an agent that is here and too old (`whyNoCodex`): it says what to do. */
const TOO_OLD = /^This needs \w+ \d/;

/** Claude Code's model names as a person reads them. */
const MODEL_NAME: Record<string, string> = {
  haiku: 'Haiku',
  sonnet: 'Sonnet',
  opus: 'Opus',
};

/** What the words need to know of the job beside its reason. */
type ReasonContext = {
  failedIn?: BrainJob['failedIn'];
  kind?: BrainJob['kind'];
  model?: string | null;
  /** It ran on another computer (a settle a colleague's Shellie ran): the words say so, and offer no fix here. */
  elsewhere?: boolean;
  /** The job's raw error. */
  error?: string | null;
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
          : `${BRAIN_AGENT_LABELS[agent]} was not signed in ${THERE}.`;
      return agent === 'opencode'
        ? 'OpenCode is not signed in to its model provider on this computer.'
        : `${BRAIN_AGENT_LABELS[agent]} is not signed in on this computer.`;
    case 'not-installed':
      if (!c.elsewhere && c.error && TOO_OLD.test(c.error)) return c.error;
      return c.elsewhere
        ? `${BRAIN_AGENT_LABELS[agent]} was not installed ${THERE}.`
        : `${BRAIN_AGENT_LABELS[agent]} is not installed on this computer.`;
    case 'out-of-usage':
      if (c.elsewhere)
        return `${agent === 'opencode' ? 'The model OpenCode runs on' : BRAIN_AGENT_LABELS[agent]} had reached its usage limit ${THERE}.`;
      return agent === 'opencode'
        ? 'The model OpenCode runs on has reached its usage limit. Try again later.'
        : `${BRAIN_AGENT_LABELS[agent]} has reached its usage limit. Try again later.`;
    case 'model-not-offered':
      if (agent === 'opencode')
        // OpenCode says "Model not found" both for a model it does not offer and for a provider it is not signed in to.
        return `OpenCode ${where} could not use the model this job runs on: it may not be signed in to that model's provider, or it may not offer the model.`;
      return `${BRAIN_AGENT_LABELS[agent]} ${where} does not offer ${MODEL_NAME[c.model ?? ''] ?? (agent === 'codex' && c.model ? c.model : 'the model')}, which this job runs on.`;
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
      if (agent === 'opencode') return ['sign-in', 'models'];
      return ['models'];
    default:
      return [];
  }
}

/** A failed job's words: from its reason (a job failed before reasons existed reads as `other`). */
export function jobReasonWords(
  job: Pick<BrainJob, 'reason' | 'agent' | 'failedIn'> &
    Partial<Pick<BrainJob, 'kind' | 'model' | 'ranOn' | 'error'>>,
  o: { elsewhere?: boolean } = {},
): JobReasonWords {
  const reason = job.reason ?? 'other';
  const c: ReasonContext = {
    failedIn: job.failedIn,
    kind: job.kind,
    model: job.model ?? job.ranOn,
    elsewhere: o.elsewhere,
    error: job.error,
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
  models: 'Choose another model',
};

/**
 * Before a job starts: what the setup check's last report says of the brain's agent, when it says the agent cannot
 * run (not installed, a Codex that is too old, or signed out). Null when it is fine, unknown or not checked. The
 * report can be stale. `error` is the sentence a job would fail with, as `BrainJob.error`.
 */
export function agentSetupReason(
  report: SetupReport | null,
  agent: BrainAgent,
): { reason: 'not-installed' | 'not-signed-in'; error?: string } | null {
  const line = report?.checks.find((c) => c.id === agent);
  if (line?.state === 'missing') return { reason: 'not-installed' };
  // A line with a detail is of an agent that is here; the detail is Codex's version, when that could be read.
  if (agent === 'codex' && line?.detail) {
    const version = /^\d/.test(line.detail) ? line.detail : null;
    const error = whyNoCodex({ found: true, version, path: null });
    if (error) return { reason: 'not-installed', error };
  }
  if (line?.state === 'signed-out') return { reason: 'not-signed-in' };
  return null;
}
