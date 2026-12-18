import { useEffect, useState, type ReactNode } from 'react';
import { brainJobKey } from '../../../../shared/askProgress';
import { SYNC_TIMEOUT_MS, type BrainView } from '../../../../shared/brain';
import type { ShareStep } from '../../../../shared/brainShare';
import { plural } from '../../../../shared/text';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { AskSteps } from '../../ask/AskSteps';
import { BusyBar } from '../BusyBar';
import { stepCount } from '../jobProgress';
import type { ShareRun } from './shareWait';

export type Way = 'git' | 'teams';

/** What the share is doing now, as the card says it while it waits. */
function stepText(way: Way, step: ShareStep | null, percent: number | null) {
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

/** What the sync a share waits on is doing: queued, running and for how long, or paused by the daily token cap. */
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
    const used = brain.health?.tokensToday;
    const cap = brain.options.dailyTokenCap.toLocaleString('en-US');
    return (
      <div className="small" role="alert">
        <p>
          The sync is paused: this brain reached its daily token cap
          {used !== undefined
            ? ` (${used.toLocaleString('en-US')} of ${cap} tokens today)`
            : ` (${cap} tokens)`}
          . Raise the cap under Settings, the project, Brains, then Resume. Or
          it resumes tomorrow, and Shellie shares then if this page is open.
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
function ShareProgress({ brainId, way }: { brainId: string; way: Way }) {
  const [at, setAt] = useState<{
    step: ShareStep | null;
    percent: number | null;
  }>({ step: null, percent: null });
  const [seconds, setSeconds] = useState(0);
  useEffect(
    () =>
      api().on('brain:shareProgress', (e) => {
        if (e.brainId === brainId) setAt({ step: e.step, percent: e.percent });
      }),
    [brainId],
  );
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(
      () => setSeconds(Math.round((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  const known = at.step === 'uploading' && at.percent !== null;
  return (
    <div className="brain-share-progress">
      <div role="status" className="small">
        {stepText(way, at.step, at.percent)}…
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
              'aria-valuenow': at.percent ?? 0,
            }
          : {})}
      >
        <span style={known ? { width: `${at.percent}%` } : undefined} />
      </div>
      {at.step === 'uploading' && (
        <p className="small muted">
          A large brain can take a few minutes. Keep Shellie open.
        </p>
      )}
    </div>
  );
}

function SecretsBlock({ run, files }: { run: ShareRun; files: string[] }) {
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
        disabled={run.busy}
        onClick={() => void run.scrubFound(files)}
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
  run,
  way,
  label,
  disabled = false,
  children,
}: {
  brain: BrainView;
  run: ShareRun;
  way: Way;
  label: string;
  disabled?: boolean;
  /** Links beside the button; gone while a share is under way. */
  children?: ReactNode;
}) {
  const under = run.busy || run.syncing;
  return (
    <>
      {run.busy && <ShareProgress brainId={brain.id} way={way} />}
      {run.syncing && (
        <BusyBar text="Syncing first. Shellie shares when that is done…">
          <SyncLine brain={brain} />
          <p className="small muted">
            Nothing is shared yet. You can leave this page: the card comes back
            when you open the brain again, and shares when the sync is done.
          </p>
        </BusyBar>
      )}
      {run.secrets && <SecretsBlock run={run} files={run.secrets} />}
      <div className="share-row">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={under || disabled}
          onClick={() => void run.share()}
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

/** The buttons under a guide: Done once shared; before that the way back and the one link to the other way. */
export function ShareFooter({
  run,
  shared,
  onClose,
  onBack,
  other,
}: {
  run: ShareRun;
  shared: boolean;
  onClose: () => void;
  /** Back to the choice; null when there was none. */
  onBack: (() => void) | null;
  other: { label: string; go: () => void } | null;
}) {
  const under = run.busy || run.syncing;
  if (shared)
    return (
      <div className="share-row">
        <button type="button" className="btn btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
    );
  // Changing over while a share is under way would start a second one beside it.
  const back = under ? null : onBack;
  return (
    <div className="share-row">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => {
          run.stop();
          (back ?? onClose)();
        }}
      >
        {run.syncing ? 'Stop waiting' : back ? 'Back' : 'Cancel'}
      </button>
      {!under && other && (
        <button type="button" className="link small" onClick={other.go}>
          {other.label}
        </button>
      )}
    </div>
  );
}
