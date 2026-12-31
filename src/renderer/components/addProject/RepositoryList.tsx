import type { RepositoryChoice } from '../../../shared/addProject';
import { sameGithubProject } from '../../../shared/trackers';
import type { Connection } from '../../../shared/types';
import { useStore } from '../../store';
import { FixSignIn } from '../connect/FixSignIn';
import { useGithubForm } from '../connect/useGithubForm';
import type { Picked } from './AddRepository';
import type { Account } from './useAccounts';

/** The project made from a repository, if there is one. */
export const projectOfRepository = (
  connections: readonly Connection[],
  r: Pick<RepositoryChoice, 'owner' | 'name'>,
): Connection | undefined =>
  connections.find(
    (c) =>
      c.provider === 'github' &&
      c.github &&
      sameGithubProject(c.github, {
        owner: r.owner,
        repository: r.name,
        board: null,
      }),
  );

/** The repositories each sign-in reaches, narrowed by `search`; one click picks. */
export function RepositoryList({
  accounts,
  search,
  onPick,
  onOpen,
  onAgain,
  onFixed,
}: {
  accounts: Account[];
  search: string;
  onPick: (way: Picked) => void;
  onOpen: (connectionId: string) => void;
  onAgain: (a: Account) => void;
  onFixed: (said: string) => void;
}) {
  const connections = useStore((s) => s.connections);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (r: RepositoryChoice) =>
    words.every((w) => `${r.owner}/${r.name}`.toLowerCase().includes(w));
  const shown = accounts.map((a) => ({
    a,
    rows: a.repositories.filter(fits),
  }));
  const nothing =
    words.length > 0 &&
    accounts.length > 0 &&
    accounts.every((a) => a.state !== 'reading') &&
    shown.every((s) => s.rows.length === 0);
  return (
    <>
      {shown.map(({ a, rows }) => (
        <AccountPart
          key={a.key}
          account={a}
          rows={rows}
          connections={connections}
          onPick={onPick}
          onOpen={onOpen}
          onAgain={onAgain}
          onFixed={onFixed}
        />
      ))}
      {nothing && (
        <p className="muted">
          Nothing here is called “{search.trim()}”. Paste its link, or sign in
          with another account.
        </p>
      )}
    </>
  );
}

function AccountPart({
  account: a,
  rows,
  connections,
  onPick,
  onOpen,
  onAgain,
  onFixed,
}: {
  account: Account;
  rows: RepositoryChoice[];
  connections: readonly Connection[];
  onPick: (way: Picked) => void;
  onOpen: (connectionId: string) => void;
  onAgain: (a: Account) => void;
  onFixed: (said: string) => void;
}) {
  const [fixing, setFixing] = useGithubForm(`fix:${a.key}`);
  const stored = connections.find((c) => c.id === a.connectionId);
  /** The sign-in itself is the trouble, not the way to GitHub. */
  const rejected =
    stored !== undefined &&
    (stored.status === 'unauthorized' || /reject|sign in/i.test(a.error ?? ''));
  const title = `GitHub · ${a.login ?? 'signing in…'}`;
  return (
    <section className="repo-account" aria-label={title}>
      <h2>{title}</h2>
      {a.state === 'reading' && (
        <p className="muted small" role="status">
          Reading your repositories…
        </p>
      )}
      {a.state === 'failed' && (
        <div className="repo-account-failed">
          <span className="conn-status-bad">{a.error}</span>
          {!fixing && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => (rejected ? setFixing(true) : onAgain(a))}
            >
              {rejected ? 'Fix sign-in' : 'Try again'}
            </button>
          )}
        </div>
      )}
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
      {a.state === 'ready' && a.repositories.length === 0 && (
        <p className="muted small">This account has no repositories yet.</p>
      )}
      {rows.length > 0 && (
        <ul className="repo-choices">
          {rows.map((r) => {
            const project = projectOfRepository(connections, r);
            const name =
              r.owner.toLowerCase() === a.login?.toLowerCase()
                ? r.name
                : `${r.owner}/${r.name}`;
            const kind = r.private ? 'private' : 'public';
            return (
              <li key={`${r.owner}/${r.name}`}>
                {project ? (
                  <div className="repo-choice">
                    <span className="repo-choice-name">{name}</span>
                    <span className="muted small">already a project</span>
                    <button
                      type="button"
                      className="link"
                      aria-label={`Open ${project.project}`}
                      onClick={() => onOpen(project.id)}
                    >
                      Open
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="repo-choice"
                    onClick={() =>
                      onPick({ auth: a.auth, login: a.login, choice: r })
                    }
                  >
                    <span className="repo-choice-name">{name}</span>
                    <span className="muted small">{kind}</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {a.more && (
        <p className="muted small">
          Showing the 1000 last used. Paste a link for another.
        </p>
      )}
    </section>
  );
}
