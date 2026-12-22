import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  GithubSignInState,
  JoinGithub,
  JoinProblem,
} from '../../../shared/githubApp';
import { api } from '../../api';
import { useBusyCall } from '../../hooks/useBusyCall';
import { useCopied } from '../../hooks/useCopied';
import { BusyBar } from './BusyBar';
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

/** What stops the signed-in account, and what to do about it. */
function problemText(p: JoinProblem, user: string, repo: string): ReactNode {
  switch (p.kind) {
    case 'invited':
      return `${p.inviter} invited ${user} to ${repo}.`;
    case 'noAccess':
      return `You are signed in to GitHub as ${user}, and that account cannot see ${repo}. Ask the brain's owner to invite ${user} to the repo, then check again. If they did, check that the address is right.`;
    case 'readOnly':
      return `${user} can read ${repo} but not add to it. Ask the brain's owner for write access, then check again.`;
    case 'sso':
      return (
        <>
          The organization of {repo} asks you to authorize Shellie for its
          single sign-on.{' '}
          {p.url ? (
            <a href={p.url} target="_blank" rel="noreferrer">
              Authorize on GitHub
            </a>
          ) : (
            'Do that on GitHub, under your organization’s single sign-on.'
          )}{' '}
          Then check again.
        </>
      );
    case 'appRestricted':
      return `The organization of ${repo} lets no app in until one of its owners approves it. Ask an owner to approve Shellie (GitHub › the organization's settings › Third-party access), then check again.`;
    case 'failed':
      return p.message;
  }
}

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
  const { busy, error, call } = useBusyCall();
  const { copied, copy } = useCopied();
  const changed = useRef(onChanged);
  changed.current = onChanged;

  useEffect(() => {
    const off = api().on('brain:githubSignIn', (s) => {
      if (s.state === 'waiting') {
        setWaiting(s);
        return;
      }
      setWaiting(null);
      setNote(ended(s));
      if (s.state === 'done') changed.current();
    });
    return () => {
      off();
      // Leaving ends a sign-in under way, also one whose code is still being asked; main ignores it when none is.
      void api()
        .invoke('brain:githubSignIn:cancel')
        .catch(() => undefined);
    };
  }, []);

  /** Runs one step, showing its failure; the buttons wait meanwhile. */
  const run = (step: () => Promise<void>) => {
    setNote(null);
    return call('step', step);
  };
  const { repo, user, problem } = github;
  const alert = error && (
    <p role="alert" className="conn-status-bad">
      {error}
    </p>
  );

  const signIn = (
    <button
      type="button"
      className="btn btn-primary"
      disabled={busy !== null}
      onClick={() =>
        void run(async () => {
          const code = await api().invoke('brain:githubSignIn:start');
          setWaiting({ state: 'waiting', ...code });
        })
      }
    >
      Sign in with GitHub
    </button>
  );

  if (checking)
    return (
      <div className="github-sign-in">
        <BusyBar text="Looking at the repo…" />
      </div>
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
        <BusyBar text="Waiting for GitHub…" />
        <div className="actions actions-start">
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() =>
              void run(async () => {
                setWaiting(null);
                await api().invoke('brain:githubSignIn:cancel');
              })
            }
          >
            Cancel
          </button>
        </div>
        {alert}
      </div>
    );

  if (!user)
    return (
      <div className="github-sign-in">
        <p>You need to sign in to GitHub to open {repo}.</p>
        {note && <p className="small">{note}</p>}
        <div className="actions actions-start">{signIn}</div>
        <p className="small muted">
          Your browser opens a GitHub page where you type a short code. Shellie
          asks GitHub for access to your repositories (GitHub has no narrower
          grant), and uses it only to read and add to this brain.
        </p>
        {alert}
      </div>
    );

  if (!problem)
    return (
      <div className="github-sign-in">
        <p>Signed in to GitHub as {user}.</p>
      </div>
    );

  return (
    <div className="github-sign-in">
      <p>{problemText(problem, user, repo)}</p>
      {note && <p className="small">{note}</p>}
      <div className="actions actions-start">
        {problem.kind === 'invited' && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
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
        )}
        {problem.kind === 'noAccess' && (
          <button
            type="button"
            className="btn"
            aria-live="polite"
            onClick={() => void copy(user)}
          >
            {copied !== null ? 'Copied' : 'Copy my account name'}
          </button>
        )}
        {problem.kind !== 'invited' && (
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={onChanged}
          >
            Check again
          </button>
        )}
        {github.canSignIn ? (
          signIn
        ) : (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy !== null}
            onClick={() =>
              void run(async () => {
                await api().invoke('brain:githubSignIn:signOut');
                onChanged();
              })
            }
          >
            Use another account
          </button>
        )}
      </div>
      <p className="small muted">
        Another account? Switch to it on github.com in your browser first:
        GitHub signs Shellie in as whoever the browser is.
      </p>
      {alert}
    </div>
  );
}
