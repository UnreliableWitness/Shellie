import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../../shared/errors';
import type { GithubSignInState, JoinGithub } from '../../../shared/githubApp';
import { api } from '../../api';
import { useCopied } from '../../hooks/useCopied';
import { CopyField } from './CopyField';

type Waiting = Extract<GithubSignInState, { state: 'waiting' }>;

/** Why the last sign-in did not finish, in words; nothing for one the person cancelled. */
const ended = (s: GithubSignInState): string | null =>
  s.state === 'expired'
    ? 'The code expired before GitHub heard from you. Start again for a new one.'
    : s.state === 'denied'
      ? 'GitHub says the request was declined. Start again, and choose Authorize on the GitHub page.'
      : s.state === 'failed'
        ? s.message
        : null;

/**
 * Shellie's own sign-in to GitHub, for a repo nothing on the machine opens: a button, then a code to type on a
 * GitHub page in the browser, then what GitHub says of the signed-in account (no access, an invitation waiting,
 * read only). The token stays in main; `onChanged` asks the caller to look at the repo again.
 */
export function GithubSignIn({
  github,
  checking = false,
  onChanged,
}: {
  github: JoinGithub;
  /** The caller is looking at the repo again (after `onChanged`): nothing here can be started meanwhile. */
  checking?: boolean;
  onChanged: () => void;
}) {
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { copied, copy } = useCopied();
  const changed = useRef(onChanged);
  changed.current = onChanged;
  // Leaving while GitHub is waited for ends the flow: a token arriving later is dropped in main.
  const isWaiting = useRef(false);
  /** A code is being asked: leaving now has to stop that too, or the browser opens for nobody. */
  const starting = useRef(false);
  isWaiting.current = waiting !== null;

  useEffect(
    () =>
      api().on('brain:githubSignIn', (s) => {
        if (s.state === 'waiting') {
          setWaiting(s);
          return;
        }
        setWaiting(null);
        setNote(ended(s));
        if (s.state === 'done') changed.current();
      }),
    [],
  );
  useEffect(
    () => () => {
      if (isWaiting.current || starting.current)
        void api()
          .invoke('brain:githubSignIn:cancel')
          .catch(() => undefined);
    },
    [],
  );

  /** Runs one step, showing its failure; the buttons wait meanwhile. */
  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await step();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    run(async () => {
      starting.current = true;
      try {
        const code = await api().invoke('brain:githubSignIn:start');
        setWaiting({ state: 'waiting', ...code });
      } finally {
        starting.current = false;
      }
    });
  const cancel = () =>
    run(async () => {
      setWaiting(null);
      await api().invoke('brain:githubSignIn:cancel');
    });
  const another = () =>
    run(async () => {
      await api().invoke('brain:githubSignIn:signOut');
      onChanged();
    });
  const again = (
    <button type="button" className="btn" disabled={busy} onClick={onChanged}>
      Check again
    </button>
  );
  const other = (
    <button
      type="button"
      className="btn btn-ghost"
      disabled={busy}
      onClick={() => void another()}
    >
      Use another account
    </button>
  );
  const { repo, user, problem } = github;
  const alert = error && (
    <p role="alert" className="conn-status-bad">
      {error}
    </p>
  );

  if (waiting)
    return (
      <div className="github-sign-in">
        <ol className="github-sign-in-steps">
          <li>
            Copy this code:
            <CopyField label="Code" value={waiting.userCode} />
          </li>
          <li>
            Paste it on the GitHub page that opened in your browser, and choose
            Authorize.{' '}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                void api()
                  .invoke('brain:githubSignIn:openPage')
                  .catch(() => undefined)
              }
            >
              Open the page again
            </button>
          </li>
        </ol>
        <p className="small muted">
          GitHub may first ask you to sign in, and may email you a code to check
          it is you. That is GitHub, not Shellie, and it is not the code above.
        </p>
        <div className="brain-share-progress">
          <div role="status" className="small">
            Waiting for GitHub…
          </div>
          <div className="brain-share-bar is-busy">
            <span />
          </div>
        </div>
        <div className="actions">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void cancel()}
          >
            Cancel
          </button>
        </div>
        {alert}
      </div>
    );

  if (checking)
    return (
      <div className="github-sign-in">
        <div className="brain-share-progress">
          <div role="status" className="small">
            Looking at the repo…
          </div>
          <div className="brain-share-bar is-busy">
            <span />
          </div>
        </div>
      </div>
    );

  if (!user)
    return (
      <div className="github-sign-in">
        <p>You need to sign in to GitHub to open {repo}.</p>
        {note && <p className="small">{note}</p>}
        <div className="actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void start()}
          >
            Sign in with GitHub
          </button>
        </div>
        <p className="small muted">
          Your browser opens a GitHub page where you type a short code. Shellie
          asks GitHub for access to your repositories (GitHub has no narrower
          grant), and uses it only to read and add to this brain.
        </p>
        {alert}
      </div>
    );

  return (
    <div className="github-sign-in">
      {problem?.kind === 'invited' && (
        <>
          <p>
            {problem.inviter} invited {user} to {repo}.
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api().invoke(
                    'brain:githubSignIn:acceptInvitation',
                    problem.invitationId,
                  );
                  onChanged();
                })
              }
            >
              Accept and continue
            </button>
            {other}
          </div>
        </>
      )}
      {problem?.kind === 'noAccess' && (
        <>
          <p>
            You are signed in to GitHub as {user}, and that account cannot see{' '}
            {repo}. Ask the brain&apos;s owner to invite {user} to the repo,
            then check again. If they did, check that the address is right.
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn"
              aria-live="polite"
              onClick={() => void copy(user)}
            >
              {copied !== null ? 'Copied' : 'Copy my account name'}
            </button>
            {again}
            {other}
          </div>
        </>
      )}
      {problem?.kind === 'readOnly' && (
        <>
          <p>
            {user} can read {repo} but not add to it. Ask the brain&apos;s owner
            for write access, then check again.
          </p>
          <div className="actions">
            {again}
            {other}
          </div>
        </>
      )}
      {problem?.kind === 'sso' && (
        <>
          <p>
            The organization of {repo} asks you to authorize Shellie for its
            single sign-on.{' '}
            {problem.url ? (
              <a href={problem.url} target="_blank" rel="noreferrer">
                Authorize on GitHub
              </a>
            ) : (
              'Do that on GitHub, under your organization’s single sign-on.'
            )}{' '}
            Then check again.
          </p>
          <div className="actions">
            {again}
            {other}
          </div>
        </>
      )}
      {problem?.kind === 'appRestricted' && (
        <>
          <p>
            The organization of {repo} lets no app in until one of its owners
            approves it. Ask an owner to approve Shellie (GitHub › the
            organization&apos;s settings › Third-party access), then check
            again.
          </p>
          <div className="actions">
            {again}
            {other}
          </div>
        </>
      )}
      {problem?.kind === 'failed' && (
        <>
          <p>{problem.message}</p>
          <div className="actions">
            {again}
            {other}
          </div>
        </>
      )}
      {!problem && <p>Signed in to GitHub as {user}.</p>}
      {problem && (
        <p className="small muted">
          Another account? Switch to it on github.com in your browser first:
          GitHub signs Shellie in as whoever the browser is.
        </p>
      )}
      {alert}
    </div>
  );
}
