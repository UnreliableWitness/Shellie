import { useState } from 'react';
import { errorMessage } from '../../../shared/errors';
import type { GithubAuth } from '../../../shared/ipc';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { useStore } from '../../store';
import { BusyBar } from '../brain/BusyBar';
import { GithubSignInStep } from './GithubSignInStep';
import { TokenGuide } from './TokenGuide';

const skippedWords = (skipped: { name: string; why: string }[]): string =>
  skipped.map((s) => ` ${s.name} was skipped: ${s.why}`).join('');

/**
 * A new sign-in for a project whose old one no longer works. Main repairs every other rejected project of the same
 * account with it. Another account takes over this one project only, after the person said so.
 */
export function FixSignIn({
  connection,
  onFixed,
  onClose,
}: {
  connection: Connection;
  /** What was fixed and what was not, in one sentence. */
  onFixed: (said: string) => void;
  onClose: () => void;
}) {
  const setConnections = useStore((s) => s.setConnections);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [other, setOther] = useState<{
    auth: GithubAuth;
    was: string;
    now: string;
  } | null>(null);

  const fix = async (auth: GithubAuth, o?: { otherAccount?: boolean }) => {
    setBusy(true);
    setError(null);
    setOther(null);
    try {
      const r = await api().invoke(
        'connections:fixSignIn',
        connection.id,
        auth,
        o,
      );
      if ('otherAccount' in r) return setOther({ auth, ...r.otherAccount });
      if (r.fixed.length === 0)
        return setError(
          r.skipped.map((s) => s.why).join(' ') || 'Nothing was fixed.',
        );
      setConnections(await api().invoke('connections:list'));
      const n = r.fixed.length;
      onFixed(
        `${n} project${n === 1 ? '' : 's'} fixed.${skippedWords(r.skipped)}`,
      );
    } catch (e) {
      const secret = 'pat' in auth ? auth.pat : null;
      setError(
        secret ? errorMessage(e).split(secret).join('***') : errorMessage(e),
      );
    } finally {
      setBusy(false);
    }
  };

  const cancel = (
    <div className="actions actions-start">
      <button type="button" className="btn btn-sm" onClick={onClose}>
        Cancel
      </button>
    </div>
  );
  if (busy) return <BusyBar text="Checking the sign-in…" />;
  if (other)
    return (
      <div className="fix-sign-in">
        <p>
          You signed in as {other.now}. {connection.project} was signed in as{' '}
          {other.was}. Only this project changes to {other.now}.
        </p>
        <div className="actions actions-start">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void fix(other.auth, { otherAccount: true })}
          >
            Use {other.now}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setOther(null)}
          >
            Sign in again
          </button>
        </div>
      </div>
    );
  return (
    <div className="fix-sign-in">
      {connection.provider === 'github' ? (
        <GithubSignInStep
          error={error}
          owner={connection.github?.owner}
          onSignedIn={(auth) => void fix(auth)}
          footer={cancel}
        />
      ) : (
        <>
          <TokenGuide
            host="azure-devops"
            organizationUrl={connection.organizationUrl}
            project={connection.project}
            onToken={(pat) => void fix({ pat })}
          />
          {error && (
            <p className="connect-error" role="alert">
              {error}
            </p>
          )}
          {cancel}
        </>
      )}
    </div>
  );
}
