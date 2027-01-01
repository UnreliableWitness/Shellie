import { useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import {
  FIRST_COMMIT_OFFER,
  isStillEmpty,
  type FetchState,
  type FetchStep,
} from '../../../../shared/projectFetch';
import { workWords, type KeepCheck } from '../../../../shared/workAtRisk';
import { api } from '../../../api';
import { ConfirmBar } from '../../ui/ConfirmBar';
import { trackBrain } from '../brainActions';

const STEP_WORDS: Record<FetchStep, string> = {
  'first-commit': 'Making the first commit',
  connecting: 'Connecting',
  receiving: 'Downloading',
  'checking-out': 'Writing the files',
};

/**
 * A repository's fetch, on its card in the Project view and on its row of the join screen: for one that is not on this computer, Fetch, then its step and percentage with Cancel,
 * or why it failed with Try again (an empty one also with Make the first commit); for the person's own folder (`keep`), "Let Shellie keep it", which asks in place
 * first and names the work Shellie's copy will not have. What a finished fetch said (`note`) shows as one quiet line.
 */
export function RepositoryFetch({
  name,
  identity,
  connectionId,
  state,
  notHere,
  keepRepoId,
  kept,
  leftOut = false,
  onLeaveOut,
  keepHeld,
  download = false,
  primary = false,
}: {
  /** The repository's own name. */
  name: string;
  identity: string;
  connectionId: string;
  /** What the fetch queue says of it; undefined when it was never asked for since the app started. */
  state: FetchState | undefined;
  /** It is not on this computer: Fetch is offered. */
  notHere: boolean;
  /** The person's own repository Shellie may keep a copy of; absent when that is not offered. */
  keepRepoId?: string;
  /** After a keep: the record and where the person's old folder is, named until they dismiss it. */
  kept?: { repoId: string; folder: string };
  /** It is on this computer's left-out list (left out at the join, or here). */
  leftOut?: boolean;
  /** Leaves it out on this computer (`true`), or takes it off the list (`false`); absent: not offered. */
  onLeaveOut?: (out: boolean) => void;
  /** Why "Let Shellie keep it" is not offered now (an open task), said in one quiet line; absent: nothing to say. */
  keepHeld?: string;
  /** The Project screen's words: Download, not Fetch (the join and Settings keep Fetch). */
  download?: boolean;
  /** Download and Try again get the primary look: the one button of a to-do card. */
  primary?: boolean;
}) {
  const verb = download ? 'Download' : 'Fetch';
  const ing = download ? 'downloading' : 'fetching';
  // Never for the person's own folder (`!notHere`): it may hold commits that were not pushed yet.
  const firstCommit = notHere && isStillEmpty(state);
  const offered =
    firstCommit && state?.state === 'failed' && state.reason === 'empty';
  const look = primary ? 'btn btn-primary btn-sm' : 'btn btn-sm';
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<KeepCheck | 'reading' | null>(null);
  const [busy, setBusy] = useState(false);
  const call = async (run: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await run();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const fetchIt = (again: boolean) => {
    trackBrain(again ? 'project-fetch-again' : 'project-fetch');
    void call(() => api().invoke('project:fetch', connectionId, [identity]));
  };
  const keepIt = (seen: string) => {
    trackBrain('project-keep-confirm');
    setAsking(null);
    void call(() =>
      api().invoke('project:keep', connectionId, keepRepoId!, seen),
    );
  };
  /** Opens the question (again after a failed keep: the folder may hold other work by now). */
  const askKeep = (again = false) => {
    trackBrain(again ? 'project-fetch-again' : 'project-keep');
    setError(null);
    setAsking('reading');
    void api()
      .invoke('project:keepCheck', connectionId, keepRepoId!)
      .then(
        (check) => {
          if (check.refusal) {
            setAsking(null);
            setError(check.refusal);
          } else setAsking(check);
        },
        (e: unknown) => {
          setAsking(null);
          setError(errorMessage(e));
        },
      );
  };
  const cancel = (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      aria-label={`Cancel ${ing} ${name}`}
      onClick={() => {
        trackBrain('project-fetch-cancel');
        void call(async () =>
          api().invoke('project:fetchCancel', connectionId, identity),
        );
      }}
    >
      Cancel
    </button>
  );
  // A keep that failed is tried again as a keep: a plain fetch would find the person's folder and stop there.
  const tryAgain = (
    <button
      type="button"
      className={offered ? 'btn btn-sm' : look}
      disabled={busy}
      aria-label={`Try again to ${verb.toLowerCase()} ${name}`}
      onClick={() => {
        if (notHere) fetchIt(true);
        else if (keepRepoId) askKeep(true);
        // The card can no longer be kept (an open task, a removal, Shellie's copy already): said, never asked.
        else
          setError(
            `Shellie cannot keep its own copy of ${name} now. Finish its open tasks first, or look at it in Settings.`,
          );
      }}
    >
      Try again
    </button>
  );
  const leaveOutButton = onLeaveOut && (
    <button
      type="button"
      className="btn btn-sm"
      disabled={busy}
      aria-label={`Leave ${name} out on this computer`}
      onClick={() => onLeaveOut(true)}
    >
      Leave out on this computer
    </button>
  );
  const first = () => {
    if (notHere && leftOut && onLeaveOut)
      return (
        <>
          <span className="muted small">Left out on this computer</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            aria-label={`${verb} ${name} after all`}
            onClick={() => {
              onLeaveOut(false);
              fetchIt(false);
            }}
          >
            {verb} after all
          </button>
        </>
      );
    if (notHere)
      return (
        <>
          <button
            type="button"
            className={look}
            disabled={busy}
            aria-label={`${verb} ${name}`}
            onClick={() => fetchIt(false)}
          >
            {verb}
          </button>
          {leaveOutButton}
        </>
      );
    if (keepRepoId && asking === null)
      return (
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => askKeep()}
        >
          Let Shellie keep it
        </button>
      );
    if (keepHeld && !notHere)
      return <span className="muted small">{keepHeld}</span>;
    return null;
  };
  const body = () => {
    switch (state?.state) {
      case 'waiting':
        return (
          <>
            <span className="muted small">Waiting to {verb.toLowerCase()}</span>
            {cancel}
          </>
        );
      case 'fetching':
        return (
          <>
            <span className="muted small">
              {STEP_WORDS[state.step]}
              {state.percent === null ? '' : ` ${state.percent}%`}
            </span>
            {cancel}
          </>
        );
      case 'failed':
        return (
          <>
            {offered ? (
              <span className="muted small">
                {state.message} {FIRST_COMMIT_OFFER}
              </span>
            ) : (
              <span className="brain-error small">{state.message}</span>
            )}
            {firstCommit && (
              <button
                type="button"
                className={offered ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
                disabled={busy}
                aria-label={`Make the first commit in ${name}`}
                onClick={() => {
                  trackBrain('project-first-commit');
                  void call(() =>
                    api().invoke('project:firstCommit', connectionId, identity),
                  );
                }}
              >
                Make the first commit
              </button>
            )}
            {tryAgain}
            {notHere && leaveOutButton}
          </>
        );
      case 'done':
        return notHere ? (
          <span className="muted small">
            {download ? 'Downloaded' : 'Fetched'}
          </span>
        ) : null;
      case 'cancelled':
        return (
          <>
            <span className="muted small">Cancelled</span>
            {tryAgain}
          </>
        );
      default:
        return first();
    }
  };
  const shown = body();
  const note = state?.state === 'done' ? state.note : undefined;
  if (!shown && !note && !kept && !error && asking === null) return null;
  return (
    <div className="brain-project-fetch">
      {shown && <div className="actions actions-start">{shown}</div>}
      {asking !== null && (
        <ConfirmBar
          message={`Let Shellie keep its own copy of ${name}?`}
          details={
            asking === 'reading' ? (
              `Shellie ${download ? 'downloads' : 'fetches'} a copy into the project’s folder and uses it from then on. Your folder stays as it is.`
            ) : (
              <>
                Shellie {download ? 'downloads' : 'fetches'} a copy into the
                project’s folder and uses it from then on. Your folder stays as
                it is.
                {asking.unreadable &&
                  ' Shellie could not check what is only in your folder.'}
                {workWords(asking.work, 'keep').length > 0 && (
                  <>
                    {' '}
                    Shellie’s copy will not have what is only in your folder:
                    <ul className="brain-project-list">
                      {workWords(asking.work, 'keep').map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )
          }
          confirmLabel="Let Shellie keep it"
          confirmDisabled={asking === 'reading'}
          busy={busy}
          onConfirm={() => asking !== 'reading' && keepIt(asking.seen)}
          onCancel={() => setAsking(null)}
        />
      )}
      {note && (
        <p className="brain-project-note muted small" role="status">
          {note}
        </p>
      )}
      {kept && (
        <p className="brain-project-note muted small" role="status">
          Shellie now uses its own copy of {name}. Your folder {kept.folder} is
          left as it was; delete it when you no longer need it.{' '}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() =>
              void call(() => api().invoke('repos:dismissKept', kept.repoId))
            }
          >
            Dismiss
          </button>
        </p>
      )}
      {error && (
        <p className="brain-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
