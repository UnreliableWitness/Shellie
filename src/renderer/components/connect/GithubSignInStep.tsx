import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { GithubAuth } from '../../../shared/ipc';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { useCopied } from '../../hooks/useCopied';
import { BusyBar } from '../brain/BusyBar';
import { openLink } from './LinkedText';

export const TOKENS_PAGE =
  'https://github.com/settings/tokens/new?scopes=repo,project,workflow,read:org&description=Shellie';

/**
 * Step 1 of connecting a GitHub project: Sign in with GitHub (a code to type on GitHub's page) or a pasted
 * classic token. The sign-in's token stays in main; `onSignedIn` hands back how to reach it.
 */
export function GithubSignInStep({
  error,
  onSignedIn,
  footer,
}: {
  /** Why the last try did not work (a refused token, GitHub out of reach). */
  error: string | null;
  onSignedIn: (auth: GithubAuth) => void;
  /** Shown under the step, but not while the code is waited for: that view has its own Cancel. */
  footer?: ReactNode;
}) {
  const [code, setCode] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [pat, setPat] = useState('');
  const [busy, setBusy] = useState(false);
  const { copy } = useCopied();
  const signedIn = useRef(onSignedIn);
  signedIn.current = onSignedIn;

  useEffect(
    () =>
      api().on('github:connect:state', (s) => {
        if (s.state === 'waiting') return;
        setCode(null);
        setNote(
          s.state === 'idle' || s.state === 'signed-in' ? null : s.message,
        );
        if (s.state === 'signed-in') signedIn.current({ signIn: true });
      }),
    [],
  );

  const start = async () => {
    setBusy(true);
    setNote(null);
    try {
      setCode((await api().invoke('github:connect:start')).userCode);
    } catch (e) {
      setNote(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setCode(null);
    void api()
      .invoke('github:connect:cancel')
      .catch(() => undefined);
  };

  const shown = note ?? error;
  const alert = shown && (
    <p className="connect-error" role="alert">
      {shown}
    </p>
  );

  if (code)
    return (
      <div className="github-sign-in connect-wide">
        <p>Type this code on GitHub&apos;s page, then choose Authorize.</p>
        <div className="github-connect-code mono" aria-label="Code">
          {code}
        </div>
        <div className="actions actions-start">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              void copy(code).then(() =>
                api()
                  .invoke('github:connect:openPage')
                  .catch(() => undefined),
              )
            }
          >
            Copy code and open GitHub
          </button>
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
        </div>
        <BusyBar text="Waiting for GitHub…" />
        {alert}
      </div>
    );

  return (
    <div className="github-sign-in connect-wide">
      <div className="actions actions-start">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void start()}
        >
          Sign in with GitHub
        </button>
      </div>
      {!typing ? (
        <button
          type="button"
          className="link"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => setTyping(true)}
        >
          or paste a token
        </button>
      ) : (
        <div>
          <label htmlFor="github-pat" className="muted">
            Personal access token
          </label>
          <div className="connect-field">
            <input
              id="github-pat"
              className="field mono"
              type="password"
              autoComplete="off"
              autoFocus
              value={pat}
              onChange={(e) => setPat(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={!pat.trim()}
              onClick={() => onSignedIn({ pat })}
            >
              Use token
            </button>
          </div>
          <p className="small muted">
            A classic token with <code>repo</code>, <code>project</code> and{' '}
            <code>read:org</code>; <code>workflow</code> if tasks change
            workflow files.{' '}
            <a
              href={TOKENS_PAGE}
              className="link"
              onClick={(e) => openLink(e, TOKENS_PAGE)}
            >
              Make one on GitHub &#8599;
            </a>
          </p>
        </div>
      )}
      {alert}
      {footer}
    </div>
  );
}
