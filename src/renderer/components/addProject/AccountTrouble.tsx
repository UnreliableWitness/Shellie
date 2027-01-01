import { useStore } from '../../store';
import { FixSignIn } from '../connect/FixSignIn';
import { useGithubForm } from '../connect/useGithubForm';
import type { Account } from './useAccounts';

/** A sign-in whose repositories could not be read: why, and the way on. The others go on without it. */
export function AccountTrouble({
  account: a,
  onAgain,
  onFixed,
}: {
  account: Account;
  onAgain: () => void;
  onFixed: (said: string) => void;
}) {
  const [fixing, setFixing] = useGithubForm(`fix:${a.key}`);
  const stored = useStore((s) =>
    s.connections.find((c) => c.id === a.connectionId),
  );
  /** The sign-in itself is the trouble, not the way to GitHub. */
  const rejected =
    stored !== undefined &&
    (stored.status === 'unauthorized' || /reject|sign in/i.test(a.error ?? ''));
  return (
    <section
      className="card set-up-box set-up-ask"
      aria-label={`The repositories of ${a.login ?? 'this account'}`}
    >
      <div className="set-up-note">
        <span>
          <strong>
            Shellie could not read the repositories of{' '}
            {a.login ?? 'this account'}
          </strong>
          <br />
          <span className="muted">{a.error}</span>
        </span>
        {!fixing && (
          <button
            type="button"
            className="btn"
            onClick={() => (rejected ? setFixing(true) : onAgain())}
          >
            {rejected ? 'Fix sign-in' : 'Try again'}
          </button>
        )}
      </div>
      {fixing && stored && (
        <FixSignIn
          connection={stored}
          onClose={() => setFixing(false)}
          onFixed={(said) => {
            setFixing(false);
            onFixed(said);
          }}
        />
      )}
    </section>
  );
}
