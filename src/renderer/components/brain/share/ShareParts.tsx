import { amount, healthUsed, usedOfLimit } from '../../cost/limitWords';
import { useEffect, useState, type ReactNode } from 'react';
import { brainJobKey } from '../../../../shared/askProgress';
import {
  SYNC_TIMEOUT_MS,
  type BrainView,
  brainLimitOf,
} from '../../../../shared/brain';
import { plural } from '../../../../shared/text';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { AskSteps } from '../../ask/AskSteps';
import { BusyBar } from '../BusyBar';
import { stepCount } from '../jobProgress';
import { atWork, type Run, type ShareRun } from './shareWait';

export type Way = 'git' | 'teams';

/** What the share is doing now, as the card says it while it waits. */
function stepText({ target: { way }, phase, step, percent }: Run) {
  if (phase === 'scrubbing') return 'Scrubbing';
  switch (step) {
    case 'opening':
      return 'Opening the repo';
    case 'checking':
      return 'Checking the brain for changes and secrets';
    case 'creating':
      return way === 'teams' ? 'Getting the brain ready' : 'Creating the repo';
    case 'uploading':
      if (way === 'teams') return 'Writing the brain to the folder';
      return percent === null
        ? 'Uploading the brain'
        : percent >= 100
          ? 'Uploading the brain: finishing'
          : `Uploading the brain: ${percent}%`;
    default:
      return 'Starting';
  }
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** What the sync a share waits on is doing: queued, running and for how long, or paused by the daily limit. */
function SyncLine({ brain }: { brain: BrainView }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const job = brain.jobs.find(
    (j) =>
      j.kind === 'sync' &&
      (j.status === 'queued' ||
        j.status === 'running' ||
        j.status === 'paused'),
  );
  const p = useStore((s) =>
    job ? s.askProgress[brainJobKey(job.id)] : undefined,
  );
  const capped =
    job?.status === 'paused' ||
    (job?.status === 'queued' && brain.health?.queuePaused === 'cap');
  if (capped) {
    const limit = brainLimitOf(brain.options);
    return (
      <div className="small" role="alert">
        <p>
          The sync is paused: this brain reached its daily limit
          {brain.health
            ? ` (${usedOfLimit(limit, healthUsed(brain.health))} today)`
            : ` (${amount(limit.kind, limit.perDay)})`}
          . Raise it under AI and cost, Limits, then Resume. Or it resumes
          tomorrow, and Shellie shares then if this page is open.
        </p>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() =>
            void api()
              .invoke('brain:resumeQueue', brain.id)
              .catch(() => undefined)
          }
        >
          Resume
        </button>
      </div>
    );
  }
  const running = brain.jobs.find(
    (j) => j.status === 'running' && j.kind !== 'sync',
  );
  if (job?.status === 'running') {
    const steps = stepCount(p);
    return (
      <div className="small">
        <div className="muted">
          The sync is running
          {job.startedAt && ` · ${mmss(now - Date.parse(job.startedAt))}`} of at
          most {mmss(SYNC_TIMEOUT_MS)}
          {steps > 0 && ` · ${plural(steps, 'step')}`}. It reads every source
          added since the last sync into the wiki pages; a whole wiki takes a
          while.
        </div>
        {p && p.steps.length > 0 && <AskSteps steps={p.steps.slice(-5)} />}
      </div>
    );
  }
  const text = !job
    ? 'Waiting for the sync to start'
    : running
      ? `The sync is queued behind the ${running.kind} that is running now`
      : 'The sync is queued';
  return <div className="small muted">{text}</div>;
}

/** The line a share in progress shows: its step, a moving bar, and how long it has taken. */
function ShareProgress({ run }: { run: Run }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.round((now - run.since) / 1000);
  const known = run.step === 'uploading' && run.percent !== null;
  return (
    <div className="brain-share-progress">
      <div role="status" className="small">
        {stepText(run)}…
        {seconds >= 5 && <span className="muted"> {seconds} s</span>}
      </div>
      <div
        className={`brain-share-bar${known ? '' : ' is-busy'}`}
        role="progressbar"
        aria-label="Sharing"
        {...(known
          ? {
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': run.percent ?? 0,
            }
          : {})}
      >
        <span style={known ? { width: `${run.percent}%` } : undefined} />
      </div>
      {run.step === 'uploading' && (
        <p className="small muted">
          A large brain can take a few minutes. Keep Shellie open.
        </p>
      )}
    </div>
  );
}

function SecretsBlock({
  files,
  busy,
  onScrub,
}: {
  files: string[];
  busy: boolean;
  onScrub: () => void;
}) {
  return (
    <div className="small" role="alert">
      <p>Possible secrets in these files. Scrub them, then share.</p>
      <ul>
        {files.map((f) => (
          <li key={f} className="mono">
            {f}
          </li>
        ))}
      </ul>
      <p className="muted">
        Scrub them replaces each value the check found with REDACTED, in these
        files and everywhere else in the brain, then shares. A wiki page gets
        the value back when it changes in the wiki: remove it there too.
      </p>
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        onClick={onScrub}
      >
        Scrub them
      </button>
    </div>
  );
}

export function SourcesLine({ onSources }: { onSources: () => void }) {
  return (
    <p className="small muted">
      Everything in Sources goes along. To keep one out, remove it first.{' '}
      <button type="button" className="link" onClick={onSources}>
        Sources
      </button>
    </p>
  );
}

/** What a share is at (its progress, the sync it waits on, possible secrets), and the button that starts it. */
export function ShareNow({
  brain,
  sharing,
  label,
  disabled = false,
  onShare,
  children,
}: {
  brain: BrainView;
  sharing: ShareRun;
  label: string;
  disabled?: boolean;
  onShare: () => void;
  /** Links beside the button; gone while a share is under way. */
  children?: ReactNode;
}) {
  const { run, under } = sharing;
  return (
    <>
      {run && atWork(run) && <ShareProgress run={run} />}
      {run?.phase === 'syncing' && (
        <BusyBar text="Syncing first. Shellie shares when that is done…">
          <SyncLine brain={brain} />
          <p className="small muted">
            Nothing is shared yet. You can leave this page: the card comes back
            when you open the brain again, and shares when the sync is done.
          </p>
        </BusyBar>
      )}
      {run?.result?.status === 'secrets' && (
        <SecretsBlock
          files={run.result.files}
          busy={under}
          onScrub={sharing.scrub}
        />
      )}
      <div className="share-row">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={under || disabled}
          onClick={onShare}
        >
          {under ? 'Sharing…' : label}
        </button>
        {!under && children}
      </div>
    </>
  );
}

/** Takes the person to what is installed on this computer, where git is installed or updated. */
export function OpenSetup() {
  const go = useStore((s) => s.go);
  return (
    <button
      type="button"
      className="btn btn-sm"
      onClick={() => go({ kind: 'settings', section: 'user-computer' })}
    >
      Open setup
    </button>
  );
}

/**
 * The buttons under a guide: the way back and the one link to the other way; Done once shared. While main works the
 * card only closes, as the share cannot be stopped; while it waits on its sync the wait can be.
 */
export function ShareFooter({
  sharing,
  stay = false,
  onClose,
  onBack,
  other,
}: {
  sharing: ShareRun;
  /** The shared card has something under way that it must show the end of: Done waits. */
  stay?: boolean;
  onClose: () => void;
  /** Back to the choice; null when there was none. */
  onBack: (() => void) | null;
  other: { label: string; go: () => void } | null;
}) {
  const { run, under, putAway } = sharing;
  const leave = (go: () => void) => () => {
    putAway();
    go();
  };
  if (atWork(run))
    return (
      <div className="share-row">
        <button type="button" className="btn btn-sm" onClick={onClose}>
          Close
        </button>
        <span className="small muted">
          The share goes on when you close this.
        </span>
      </div>
    );
  if (run?.result?.status === 'shared')
    return (
      <div className="share-row">
        <button
          type="button"
          className="btn btn-sm"
          disabled={stay}
          onClick={leave(onClose)}
        >
          Done
        </button>
      </div>
    );
  // Changing over while the share waits would start a second one beside it.
  const back = under ? null : onBack;
  return (
    <div className="share-row">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={leave(back ?? onClose)}
      >
        {under ? 'Stop waiting' : back ? 'Back' : 'Cancel'}
      </button>
      {!under && other && (
        <button type="button" className="link small" onClick={leave(other.go)}>
          {other.label}
        </button>
      )}
    </div>
  );
}
