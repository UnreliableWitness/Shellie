import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { GithubAuth } from '../../../shared/ipc';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { useCopied } from '../../hooks/useCopied';
import { useStore } from '../../store';
import { TokenGuide } from './TokenGuide';

type Props = {
  /** Why the last try did not work (a refused token, GitHub out of reach). */
  error: string | null;
  onSignedIn: (auth: GithubAuth) => void;
  /** Whose repositories it is for: its organization may ask for single sign-on. */
  owner?: string;
  /** Beside the button: another place to sign in. */
  beside?: ReactNode;
  /** Under the buttons: what signing in asks and why. */
  about?: ReactNode;
  /** Shown under the step, but not while the code is there: that view has its own Cancel. */
  footer?: ReactNode;
  /** In place of typing a token here. */
  onTokenWay?: () => void;
  /** The code is there, or gone again: the page around it can say what to do. */
  onCode?: (shown: boolean) => void;
};

type Code = {
  code: string;
  /** GitHub's page for it, as a person types it. */
  page: string;
  /** Copied and the page opened, so GitHub is waited for. */
  pressed: boolean;
  /** Ran out: another one is a press away. */
  over: boolean;
};

/**
 * Sign in with GitHub (a code to paste on GitHub's page) or a pasted classic token. The sign-in's token stays in main;
 * `onSignedIn` hands back how to reach it.
 */
export function GithubSignInStep({
  error,
  onSignedIn,
  owner,
  beside,
  about,
  footer,
  onTokenWay,
  onCode,
}: Props) {
  const [code, setCode] = useState<Code | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const { copy } = useCopied();
  const first = useStore(
    (s) => !s.connections.some((c) => c.provider === 'github'),
  );
  const signedIn = useRef(onSignedIn);
  signedIn.current = onSignedIn;
  const codeShown = useRef(onCode);
  codeShown.current = onCode;
  const shows = code !== null;
  const showed = useRef(shows);
  useEffect(() => {
    if (showed.current === shows) return;
    showed.current = shows;
    codeShown.current?.(shows);
  }, [shows]);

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
        if (s.state === 'expired') {
          setCode((c) => c && { ...c, over: true });
          return;
        }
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
      const s = await api().invoke('github:connect:start');
      setCode({
        code: s.userCode,
        page: s.verificationUri.replace(/^https:\/\//, ''),
        pressed: false,
        over: false,
      });
    } catch (e) {
      waiting.current = false;
      setCode(null);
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

  const openPage = () =>
    void api()
      .invoke('github:connect:openPage')
      .catch(() => undefined);

  const shown = note ?? error;
  const alert = shown && (
    <p className="connect-error" role="alert">
      {shown}
    </p>
  );

  if (code)
    return (
      <div className="github-sign-in connect-wide">
        {!onCode && (
          <p>Paste this code on GitHub&apos;s page, then choose Authorize.</p>
        )}
        <div className="card github-code-card">
          <div
            className={`github-connect-code mono${code.over ? ' is-over' : ''}`}
            aria-label="Code"
          >
            {code.code}
          </div>
          {code.over ? (
            <>
              <span role="alert">This code ran out.</span>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void start()}
              >
                Get a new code
              </button>
            </>
          ) : code.pressed ? (
            <>
              <span role="status" className="muted">
                <span className="conn-status-ok" aria-hidden="true">
                  ✓
                </span>{' '}
                Copied. Waiting for GitHub…
              </span>
              <button type="button" className="btn" onClick={openPage}>
                Open GitHub again
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                void copy(code.code).then(() => {
                  setCode((c) => c && { ...c, pressed: true });
                  openPage();
                })
              }
            >
              Copy code and open GitHub
            </button>
          )}
        </div>
        {code.pressed && !code.over && (
          <p className="muted">
            Did the browser not open? Go to <strong>{code.page}</strong> and
            paste the code there.
          </p>
        )}
        <div className="actions actions-start">
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
        </div>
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
        {beside}
      </div>
      {alert}
      {about}
      {!typing ? (
        <button
          type="button"
          className="link"
          style={{ alignSelf: 'flex-start' }}
          onClick={onTokenWay ?? (() => setTyping(true))}
        >
          Can’t sign in this way? Use a token, with steps
        </button>
      ) : (
        <TokenGuide
          host="github"
          owner={owner}
          first={first}
          onToken={(pat) => onSignedIn({ pat })}
        />
      )}
      {footer}
    </div>
  );
}
