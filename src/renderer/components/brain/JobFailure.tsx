import type { BrainAgent, BrainJob } from '../../../shared/brain';
import {
  agentSetupReason,
  FIX_BUTTON,
  jobReasonWords,
  reasonSentence,
  type JobReasonFix,
} from '../../../shared/brainJobReason';
import { useStore } from '../../store';
import { useSetup } from '../setup/useSetup';
import { trackBrain } from './brainActions';

/** A reason's fix as a button: This computer (the agent's line, with its Sign in or Install), or the brain's settings. */
export function JobFixButton({
  fix,
  connectionId,
}: {
  fix: JobReasonFix;
  /** The brain's project: its settings hold the brain's model. Without it there is no button for that fix. */
  connectionId?: string | null;
}) {
  const go = useStore((s) => s.go);
  if (fix === 'brain-settings' && !connectionId) return null;
  return (
    <button
      type="button"
      className="link small"
      onClick={() => {
        trackBrain('job-reason-fix', { fix });
        if (fix === 'brain-settings')
          go({
            kind: 'settings',
            scope: 'project',
            connectionId: connectionId ?? undefined,
            section: 'project-brains',
          });
        else go({ kind: 'computer', from: 'job' });
      }}
    >
      {FIX_BUTTON[fix]}
    </button>
  );
}

/** A reason's fixes, each a button after the sentence. */
export function JobFixes({
  fixes,
  connectionId,
}: {
  fixes: JobReasonFix[];
  connectionId?: string | null;
}) {
  return (
    <>
      {fixes.map((f) => (
        <span key={f}>
          {' '}
          <JobFixButton fix={f} connectionId={connectionId} />
        </span>
      ))}
    </>
  );
}

/**
 * Why a brain job failed, in one plain sentence with its fix: never the raw error. In Activity (`inActivity`) the raw
 * error is under Details; elsewhere a reason without a plain cause says the details are in Activity.
 */
export function JobFailure({
  job,
  connectionId,
  inActivity = false,
  lead,
  elsewhere = false,
}: {
  job: Pick<BrainJob, 'reason' | 'agent' | 'failedIn' | 'error'> &
    Partial<Pick<BrainJob, 'kind' | 'model' | 'modelFixed'>>;
  connectionId?: string | null;
  inActivity?: boolean;
  /** Words before the reason ("The last tidy did not finish."). */
  lead?: string;
  /** It ran on another computer (a colleague's settle): the words say so, with no fix here. */
  elsewhere?: boolean;
}) {
  const w = jobReasonWords(job, { elsewhere });
  return (
    <span className="brain-error small" data-testid="job-failure">
      {lead && `${lead} `}
      {w.text}
      {w.details && !inActivity && ' The details are in Activity.'}
      <JobFixes fixes={w.fixes} connectionId={connectionId} />
      {inActivity && job.error && (
        <details className="small">
          <summary>Details</summary>
          <span className="muted">{job.error}</span>
        </details>
      )}
    </span>
  );
}

/**
 * Before a job starts: one quiet line when the setup check's last report says the brain's agent is not installed or
 * not signed in here, with its fix. Only main's cached report is read (no check starts), and the job can still run:
 * the report can be stale.
 */
export function AgentSetupLine({ agent }: { agent: BrainAgent }) {
  const { report } = useSetup({ run: false });
  const reason = agentSetupReason(report, agent);
  if (!reason) return null;
  return (
    <p className="muted small" role="status" data-testid="agent-setup-line">
      {reasonSentence(reason, agent)}{' '}
      <JobFixButton fix={reason === 'not-installed' ? 'install' : 'sign-in'} />
    </p>
  );
}
