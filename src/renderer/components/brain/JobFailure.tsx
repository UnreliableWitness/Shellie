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
        else go({ kind: 'computer', from: 'home' });
      }}
    >
      {FIX_BUTTON[fix]}
    </button>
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
}: {
  job: Pick<BrainJob, 'reason' | 'agent' | 'failedIn' | 'error'>;
  connectionId?: string | null;
  inActivity?: boolean;
  /** Words before the reason ("The last tidy did not finish."). */
  lead?: string;
}) {
  const w = jobReasonWords(job);
  return (
    <span className="brain-error small" data-testid="job-failure">
      {lead && `${lead} `}
      {w.text}
      {w.details && !inActivity && ' The details are in Activity.'}
      {w.fix && (
        <>
          {' '}
          <JobFixButton fix={w.fix} connectionId={connectionId} />
        </>
      )}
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
