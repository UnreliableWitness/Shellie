import { useEffect, useRef, useState } from 'react';
import { BusyBar } from './BusyBar';
import { brainJobKey } from '../../../shared/askProgress';
import { SYNC_TIMEOUT_MS, type BrainView } from '../../../shared/brain';
import type { BrainHome, ShareStep } from '../../../shared/brainShare';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { useStore } from '../../store';
import { plural } from '../../../shared/text';
import { azureOnly } from '../../../shared/trackers';
import { AskSteps } from '../ask/AskSteps';
import { CopyField } from './CopyField';
import { stepCount } from './jobProgress';
import { orgName } from './sharing';

type Where = 'company' | 'customer' | 'repo';
type Result =
  | { status: 'idle' }
  /** `again`: this is the one re-call after the sync; a second `syncing` stops there. */
  | { status: 'syncing'; since: number; again: boolean }
  | { status: 'secrets'; files: string[] }
  /** Nothing on this machine opens the repo: a token for `host` is asked for. */
  | { status: 'needsToken'; host: string; tried: string[] }
  | { status: 'shared'; joinLink: string };

/** What the share is doing now, as the card says it while it waits. */
function stepText(step: ShareStep | null, percent: number | null) {
  switch (step) {
    case 'opening':
      return 'Opening the repo';
    case 'checking':
      return 'Checking the brain for changes and secrets';
    case 'creating':
      return 'Creating the repo';
    case 'uploading':
      return percent === null
        ? 'Uploading the brain'
        : percent >= 100
          ? 'Uploading the brain: finishing'
          : `Uploading the brain: ${percent}%`;
    default:
      return 'Starting';
  }
}

/**
 * A share waiting on its /sync, per brain: kept outside the card so leaving the brain's page, or closing the card,
 * does not forget it. The card opens again with it and shares when the sync ends. Memory only: a restart forgets it.
 */
type Waiting = {
  where: Where;
  repoName: string;
  repoUrl: string;
  repoToken: string;
  since: number;
};
const waiting = new Map<string, Waiting>();
/** Whether a share of this brain is waiting on its sync (the brain's page opens the Share card for it). */
export const shareWaiting = (brainId: string) => waiting.has(brainId);
/** Tests only. */
export const forgetShareWaiting = () => waiting.clear();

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
function ShareProgress({ brainId }: { brainId: string }) {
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
        {stepText(at.step, at.percent)}…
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

/** Share a local brain: where it lives, its name there, what goes along. A card in the page, not an overlay. */
export function ShareDialog({
  brain,
  onClose,
  onSources,
}: {
  /** The live brain: its sync job ending is what `syncing` waits for. */
  brain: BrainView;
  onClose: () => void;
  /** Takes the person to the Sources list. */
  onSources: () => void;
}) {
  const connection = useStore((s) =>
    s.connections.find((c) => c.id === brain.connectionId),
  );
  const [home, setHome] = useState<BrainHome | null | undefined>(undefined);
  const [saved] = useState(() => waiting.get(brain.id));
  const [picked, setPicked] = useState<Where | null>(saved?.where ?? null);
  const [repoName, setRepoName] = useState(saved?.repoName ?? brain.name);
  const [repoUrl, setRepoUrl] = useState(saved?.repoUrl ?? '');
  const [repoToken, setRepoToken] = useState(saved?.repoToken ?? '');
  const [result, setResult] = useState<Result>(
    saved
      ? { status: 'syncing', since: saved.since, again: false }
      : { status: 'idle' },
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api()
      .invoke('brainHome:get')
      .then(
        (h) => live && setHome(h),
        () => live && setHome(null),
      );
    return () => {
      live = false;
    };
  }, []);

  // A GitHub project cannot hold a shared brain: its own repo is the way, or the company home.
  const viaProject = connection ? azureOnly(connection) : true;
  const where: Where =
    picked ?? (home ? 'company' : viaProject ? 'customer' : 'repo');
  const customerOrg = connection ? orgName(connection.organizationUrl) : '';
  const org =
    where === 'company' && home ? orgName(home.organizationUrl) : customerOrg;

  const share = async (again = false) => {
    setBusy(true);
    setError(null);
    try {
      const started = Date.now();
      const r = await api().invoke('brain:share', {
        brainId: brain.id,
        home: where,
        repoName: repoName.trim(),
        ...(where === 'repo'
          ? {
              repoUrl: repoUrl.trim(),
              ...(repoToken.trim() ? { repoToken: repoToken.trim() } : {}),
            }
          : {}),
      });
      if (r.status === 'syncing' && again) {
        // Never a second paid /sync on its own: the person decides.
        waiting.delete(brain.id);
        setResult({ status: 'idle' });
        setError('The brain changed while it synced. Share again.');
        return;
      }
      if (r.status === 'syncing')
        waiting.set(brain.id, {
          where,
          repoName,
          repoUrl,
          repoToken,
          since: started,
        });
      else waiting.delete(brain.id);
      setResult(
        r.status === 'syncing'
          ? { status: 'syncing', since: started, again }
          : r.status === 'secrets'
            ? { status: 'secrets', files: r.files }
            : r.status === 'needsToken'
              ? { status: 'needsToken', host: r.host, tried: r.tried }
              : { status: 'shared', joinLink: r.joinLink },
      );
    } catch (e) {
      waiting.delete(brain.id);
      setResult({ status: 'idle' });
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  /** Redacts what the check found (main reads the values; they never come here), then shares again. */
  const scrubFound = async (files: string[]) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api().invoke('brain:scrubFound', brain.id, files);
      if (r.values === 0) {
        setBusy(false);
        setError(
          'Nothing to scrub was found in those files any more. Share again, or open the files and look.',
        );
        return;
      }
    } catch (e) {
      setBusy(false);
      setError(errorMessage(e));
      return;
    }
    setResult({ status: 'idle' });
    await share();
  };

  // A /sync was queued first: when it is done, ask once more; when it failed, say so and stop.
  const shareAgain = useRef(share);
  shareAgain.current = share;
  const waitingSince = result.status === 'syncing' ? result.since : null;
  const syncEnd =
    waitingSince === null
      ? null
      : (brain.jobs.find(
          (j) =>
            j.kind === 'sync' &&
            (j.status === 'done' ||
              j.status === 'failed' ||
              j.status === 'stopped') &&
            j.endedAt !== null &&
            Date.parse(j.endedAt) >= waitingSince,
        )?.status ?? null);
  useEffect(() => {
    if (syncEnd === 'done') void shareAgain.current(true);
    else if (syncEnd === 'failed' || syncEnd === 'stopped') {
      waiting.delete(brain.id);
      setResult({ status: 'idle' });
      setError(
        syncEnd === 'failed'
          ? 'The sync before sharing failed. Look at the job in Add, Activity, then share again.'
          : 'The sync before sharing was stopped. Nothing was shared. Share again when you are ready.',
      );
    }
  }, [syncEnd, brain.id]);
  const syncing = result.status === 'syncing';

  const shared = result.status === 'shared' ? result : null;
  return (
    <section
      role="dialog"
      aria-label="Share with colleagues"
      className="brain-card brain-share"
    >
      <h2>Share with colleagues</h2>
      {shared ? (
        <>
          <p className="small">Shared. Colleagues join with this link:</p>
          <CopyField label="Join link" value={shared.joinLink} />
          {where === 'repo' && (
            <p className="small muted">
              They need access to the repo, and the project added in Shellie. If
              the link does not open Shellie, they paste it under Settings, the
              project, Brains, "Join a shared brain".
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onClose}
            >
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <fieldset className="brain-share-where" disabled={busy}>
            <legend className="small muted">Where it lives</legend>
            {home && (
              <label className="checkbox">
                <input
                  type="radio"
                  name="share-where"
                  checked={where === 'company'}
                  onChange={() => setPicked('company')}
                />
                Company brain home ({orgName(home.organizationUrl)})
              </label>
            )}
            {viaProject ? (
              <label className="checkbox">
                <input
                  type="radio"
                  name="share-where"
                  checked={where === 'customer'}
                  onChange={() => setPicked('customer')}
                />
                This customer project ({customerOrg}/{connection?.project})
              </label>
            ) : (
              <p className="small muted">
                A GitHub project cannot hold a shared brain. Share it through a
                repo you made.
              </p>
            )}
            <label className="checkbox">
              <input
                type="radio"
                name="share-where"
                checked={where === 'repo'}
                onChange={() => setPicked('repo')}
              />
              A repo I made (GitHub or another git host)
            </label>
          </fieldset>
          {where === 'repo' ? (
            <>
              <label htmlFor="share-repo-url">Repo address</label>
              <input
                id="share-repo-url"
                className="field mono"
                placeholder="https://github.com/acme/project-brain"
                value={repoUrl}
                disabled={busy}
                onChange={(e) => setRepoUrl(e.target.value)}
              />
              <p className="small muted">
                An empty private repo (made without a README). Shellie signs in
                as git does on this machine, or as the GitHub CLI account that
                can open the repo.
              </p>
              {result.status === 'needsToken' && (
                <>
                  <label htmlFor="share-repo-token">Token</label>
                  <input
                    id="share-repo-token"
                    className="field mono"
                    type="password"
                    autoComplete="off"
                    value={repoToken}
                    disabled={busy}
                    onChange={(e) => setRepoToken(e.target.value)}
                  />
                  <p className="small" role="alert">
                    Nothing on this machine can open that repo on {result.host}.
                    {result.tried.length > 0 &&
                      ` Tried: ${result.tried.join('; ')}.`}{' '}
                    Check the address, or enter a token that can read and write
                    it (for GitHub: a fine-grained personal access token with
                    Contents: read and write). Shellie keeps it encrypted.
                  </p>
                </>
              )}
            </>
          ) : (
            <>
              <label htmlFor="share-repo">Name</label>
              <input
                id="share-repo"
                className="field"
                value={repoName}
                disabled={busy}
                onChange={(e) => setRepoName(e.target.value)}
              />
              <p className="small muted">
                Everyone with access to {org} sees this name.
              </p>
            </>
          )}
          <p className="small muted">
            Everything in Sources goes along. To keep one out, remove it first.{' '}
            <button type="button" className="link" onClick={onSources}>
              Sources
            </button>
          </p>
          {busy && <ShareProgress brainId={brain.id} />}
          {result.status === 'syncing' && (
            <BusyBar text="Syncing first. Shellie shares when that is done…">
              <SyncLine brain={brain} />
              <p className="small muted">
                Nothing is shared yet. You can leave this page: the card comes
                back when you open the brain again, and shares when the sync is
                done.
              </p>
            </BusyBar>
          )}
          {result.status === 'secrets' && (
            <div className="small" role="alert">
              <p>Possible secrets in these files. Scrub them, then share.</p>
              <ul>
                {result.files.map((f) => (
                  <li key={f} className="mono">
                    {f}
                  </li>
                ))}
              </ul>
              <p className="muted">
                Scrub them replaces each value the check found with REDACTED, in
                these files and everywhere else in the brain, then shares. A
                wiki page gets the value back when it changes in the wiki:
                remove it there too.
              </p>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void scrubFound(result.files)}
              >
                Scrub them
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="conn-status-bad">
              {error}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={
                busy ||
                result.status === 'syncing' ||
                home === undefined ||
                !(where === 'repo' ? repoUrl.trim() : repoName.trim()) ||
                (result.status === 'needsToken' && !repoToken.trim())
              }
              onClick={() => void share()}
            >
              {busy || syncing ? 'Sharing…' : 'Share'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                // Cancel forgets the waiting share; the sync itself goes on (Stop it in Activity).
                waiting.delete(brain.id);
                onClose();
              }}
            >
              {syncing ? 'Stop waiting' : 'Cancel'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
