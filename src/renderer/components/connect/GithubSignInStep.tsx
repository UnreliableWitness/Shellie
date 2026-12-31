import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { GithubAuth } from '../../../shared/ipc';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { useCopied } from '../../hooks/useCopied';
import { BusyBar } from '../brain/BusyBar';
import { useStore } from '../../store';
import { TokenGuide } from './TokenGuide';

/**
 * Step 1 of connecting a GitHub project: Sign in with GitHub (a code to type on GitHub's page) or a pasted
 * classic token. The sign-in's token stays in main; `onSignedIn` hands back how to reach it.
 */
export function GithubSignInStep({
  error,
  onSignedIn,
  owner,
  footer,
}: {
  /** Why the last try did not work (a refused token, GitHub out of reach). */
  error: string | null;
  onSignedIn: (auth: GithubAuth) => void;
  /** Whose repositories it is for: its organization may ask for single sign-on. */
  owner?: string;
  /** Shown under the step, but not while the code is waited for: that view has its own Cancel. */
  footer?: ReactNode;
}) {
  const [code, setCode] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const { copy } = useCopied();
  const first = useStore(
    (s) => !s.connections.some((c) => c.provider === 'github'),
  );
  const signedIn = useRef(onSignedIn);
  signedIn.current = onSignedIn;

  // Left while GitHub is waited for: nothing would take that sign-in any more.
  const waiting = useRef(false);
  useEffect(
    () => () => {
      if (waiting.current)
        void api()
          .invoke('github:connect:cancel')
          .catch(() => undefined);
    },
    [],
  );

  useEffect(
    () =>
      api().on('github:connect:state', (s) => {
        if (s.state === 'waiting') return;
        waiting.current = false;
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
    waiting.current = true;
    try {
      setCode((await api().invoke('github:connect:start')).userCode);
    } catch (e) {
      waiting.current = false;
      setNote(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setCode(null);
    waiting.current = false;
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
          or use a token
        </button>
      ) : (
        <TokenGuide
          host="github"
          owner={owner}
          first={first}
          onToken={(pat) => onSignedIn({ pat })}
        />
      )}
      {alert}
      {footer}
    </div>
  );
}
