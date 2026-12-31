import { useEffect, useRef, useState } from 'react';
import type { Channels, GithubAuth } from '../../../shared/ipc';
import type { Connection } from '../../../shared/types';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { BusyBar } from '../brain/BusyBar';
import { GithubBoardField } from './GithubBoardField';
import { GithubSignInStep } from './GithubSignInStep';
import { LinkedText } from './LinkedText';

type Probe = Channels['github:connect:probe']['result'];
type Boards = Channels['github:connect:boards']['result'];

/** A new project; a new token for one (Update token); another board for one (Change board, its token kept). */
type GithubConnectMode =
  | { kind: 'new' }
  | { kind: 'token'; connection: Connection }
  | { kind: 'board'; connection: Connection };

/**
 * Connecting a GitHub project: sign in (or paste a token), pick the owner, pick a board or none, connect. Update
 * token stops after the sign-in; Change board starts at the board with the stored token.
 */
export function GithubConnect({
  mode,
  onSaved,
  onCancel,
}: {
  mode: GithubConnectMode;
  onSaved: (connection: Connection) => void;
  onCancel?: () => void;
}) {
  const kept = mode.kind === 'new' ? null : mode.connection;
  const [auth, setAuth] = useState<GithubAuth | null>(
    kept && mode.kind === 'board' ? { connectionId: kept.id } : null,
  );
  const [probe, setProbe] = useState<Probe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [owner, setOwner] = useState(kept?.github?.owner ?? '');
  const [boards, setBoards] = useState<Boards | null>(null);
  /** Reading the boards failed; bumping `boardsTry` reads them again. */
  const [boardsFailed, setBoardsFailed] = useState(false);
  const [boardsTry, setBoardsTry] = useState(0);
  const [board, setBoard] = useState<number | null>(
    kept?.github?.board?.number ?? null,
  );
  const [move, setMove] = useState(true);
  const [assign, setAssign] = useState(true);
  const [saving, setSaving] = useState(false);
  const latest = useRef(0);

  // Leaving drops a sign-in under way, or one whose token was never saved; main ignores it when there is none.
  useEffect(
    () => () =>
      void api()
        .invoke('github:connect:cancel')
        .catch(() => undefined),
    [],
  );

  // Who the token is: the owners it can connect and the scopes it lacks. A refusal goes back to the sign-in.
  useEffect(() => {
    if (!auth || mode.kind === 'board') return;
    let live = true;
    setProbe(null);
    api()
      .invoke('github:connect:probe', auth)
      .then((p) => {
        if (!live) return;
        setProbe(p);
        if (mode.kind === 'new') setOwner(p.owners[0]?.login ?? '');
      })
      .catch((e: unknown) => {
        if (!live) return;
        setAuth(null);
        setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [auth, mode.kind]);

  // The owner's boards, read again when the owner changes.
  const wantsBoards =
    mode.kind === 'board' || (mode.kind === 'new' && probe !== null);
  useEffect(() => {
    if (!auth || !owner || !wantsBoards) return;
    const id = ++latest.current;
    setBoards(null);
    setBoardsFailed(false);
    setError(null);
    api()
      .invoke('github:connect:boards', auth, owner)
      .then((b) => id === latest.current && setBoards(b))
      .catch((e: unknown) => {
        if (id !== latest.current) return;
        setBoardsFailed(true);
        setError(errorMessage(e));
      });
  }, [auth, owner, wantsBoards, boardsTry]);

  const chosen =
    mode.kind === 'token'
      ? (kept?.github?.board ?? null)
      : (boards?.boards.find((b) => b.number === board) ??
        (board === kept?.github?.board?.number ? kept.github.board : null));

  const save = async () => {
    if (!auth) return;
    setSaving(true);
    setError(null);
    try {
      const ownerKind =
        kept?.github?.ownerKind ??
        probe?.owners.find((o) => o.login === owner)?.kind ??
        'user';
      const saved = await api().invoke('github:connect:save', {
        auth,
        ...(mode.kind === 'token' && { tokenFor: mode.connection.id }),
        owner,
        ownerKind,
        board: chosen,
        workItemOnStart: kept?.workItemOnStart ?? {
          // Without a board there is nothing to move the issue on.
          moveToInProgress: move && chosen !== null,
          assignToMe: assign,
          stateOverrides: {},
        },
      });
      onSaved(saved);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const alert = error && (
    <p className="connect-error" role="alert">
      <LinkedText text={error} />
      {boardsFailed && (
        <>
          {' '}
          <button
            type="button"
            className="link"
            onClick={() => setBoardsTry((n) => n + 1)}
          >
            Try again
          </button>
        </>
      )}
    </p>
  );
  const cancel = onCancel && (
    <button type="button" className="btn" onClick={onCancel}>
      Cancel
    </button>
  );

  if (!auth)
    return (
      <div className="card connect-form">
        <GithubSignInStep
          error={error}
          owner={kept?.github?.owner}
          onSignedIn={(a) => {
            setError(null);
            setAuth(a);
          }}
          footer={cancel && <div className="actions">{cancel}</div>}
        />
      </div>
    );

  if (mode.kind !== 'board' && !probe)
    return (
      <div className="card connect-form">
        <div className="connect-wide">
          <BusyBar text="Checking the token with GitHub…" />
        </div>
      </div>
    );

  const ready =
    !saving &&
    !!owner &&
    (mode.kind === 'token' || (boards !== null && (!board || !!chosen)));

  return (
    <div className="card connect-form">
      {probe && (
        <div className="connect-wide">
          <span className="pill-ok">Signed in as {probe.login}</span>
        </div>
      )}
      {probe && probe.missingScopes.length > 0 && (
        <p className="connect-warn small connect-wide">
          {auth && 'signIn' in auth
            ? `The sign-in is missing these scopes: ${probe.missingScopes.join(', ')}. Sign in again, or paste a token that has them.`
            : `The token is missing these scopes: ${probe.missingScopes.join(', ')}. Make one with them.`}
        </p>
      )}
      {mode.kind === 'new' && probe && (
        <>
          <label htmlFor="github-owner" className="muted">
            Owner
          </label>
          <select
            id="github-owner"
            className="field"
            value={owner}
            onChange={(e) => {
              setOwner(e.target.value);
              setBoard(null);
            }}
          >
            {probe.owners.map((o) => (
              <option key={o.login} value={o.login}>
                {o.login}
                {o.kind === 'user' ? ' (you)' : ''}
              </option>
            ))}
          </select>
        </>
      )}
      {mode.kind !== 'token' && (
        <GithubBoardField
          owner={owner}
          boards={boards}
          failed={!!error}
          value={board}
          chosen={chosen}
          onChange={setBoard}
        />
      )}
      {mode.kind === 'new' && (
        <>
          <span className="muted">On task start</span>
          <div className="connect-checks">
            {chosen && (
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={move}
                  onChange={(e) => setMove(e.target.checked)}
                />
                <span>Move the issue to In Progress on the board</span>
              </label>
            )}
            <label className="checkbox">
              <input
                type="checkbox"
                checked={assign}
                onChange={(e) => setAssign(e.target.checked)}
              />
              <span>Assign it to me</span>
            </label>
          </div>
        </>
      )}
      {alert}
      <div className="actions connect-wide">
        {cancel}
        <button
          type="button"
          className="btn btn-primary"
          disabled={!ready}
          onClick={() => void save()}
        >
          {mode.kind === 'new'
            ? 'Connect'
            : mode.kind === 'token'
              ? 'Save token'
              : 'Save board'}
        </button>
      </div>
    </div>
  );
}
