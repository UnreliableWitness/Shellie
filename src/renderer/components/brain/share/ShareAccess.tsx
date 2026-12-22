import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type {
  AccessGiven,
  AccessList,
  AccessRow,
} from '../../../../shared/brainShare';
import { errorMessage } from '../../../../shared/errors';
import { api } from '../../../api';
import { openLink } from '../../connect/LinkedText';
import { BusyBar } from '../BusyBar';

function GithubPage({ url }: { url: string }) {
  return (
    <a href={url} className="link" onClick={(e) => openLink(e, url)}>
      Open on GitHub &#8599;
    </a>
  );
}

const rightsOf = (r: AccessRow): string =>
  r.writes.length > 0
    ? `can write to ${r.writes.join(', ')}`
    : `can only read ${r.reads.join(', ')}`;

/** What they have on the brain now. Null says nothing: GitHub may not have told, so it is not "no access". */
const HAS = {
  write: 'has access',
  read: 'can read it now',
  invited: 'invited',
} as const;

/** Ticked to begin with: who can write in the project's repos and was not given the brain yet. */
const proposed = (rows: AccessRow[]): Set<string> =>
  new Set(
    rows
      .filter(
        (r) => r.writes.length > 0 && r.has !== 'write' && r.has !== 'invited',
      )
      .map((r) => r.id),
  );

function Person({
  row,
  ticked,
  busy,
  result,
  onTick,
}: {
  row: AccessRow;
  ticked: boolean;
  busy: boolean;
  result: AccessGiven | undefined;
  onTick: (on: boolean) => void;
}) {
  const given = result?.ok === true;
  return (
    <li>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={ticked}
          disabled={busy || given || row.has === 'write'}
          onChange={(e) => onTick(e.target.checked)}
        />
        <span className="share-choice">
          <span>
            {row.kind === 'team' && (
              <>
                <span className="muted">Team</span>{' '}
              </>
            )}
            {row.name}
          </span>{' '}
          <span className="small muted">{rightsOf(row)}</span>
          {row.has && !given && (
            <>
              {' '}
              <span className="small">{HAS[row.has]}</span>
            </>
          )}
        </span>
      </label>
      {/* There before the result is: a screen reader only tells what changes in it. */}
      <div className="small share-access-result" aria-live="polite">
        {result && (
          <>
            <span className="visually-hidden">{row.name}: </span>
            <span className={result.ok ? undefined : 'conn-status-bad'}>
              {!result.ok
                ? result.message
                : result.invited
                  ? 'Invitation sent'
                  : 'Access given'}
            </span>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * Who of a GitHub project's teams and people gets the project's brain: only those ticked, and only at the press. Shown
 * once after a share, and by the keeper's "Give people access".
 */
export function ShareAccess({
  brainId,
  onDone,
  onGiving,
}: {
  brainId: string;
  onDone: () => void;
  /**
   * Told while access is being given, which nothing can stop: what is around must not close this until each has said
   * how it went. A stable function.
   */
  onGiving: (giving: boolean) => void;
}) {
  const [list, setList] = useState<AccessList | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [results, setResults] = useState<ReadonlyMap<string, AccessGiven>>(
    new Map(),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Counts up to read the list again. */
  const [asked, setAsked] = useState(0);
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    onGiving(busy);
    return () => onGiving(false);
  }, [busy, onGiving]);

  useEffect(() => {
    let live = true;
    setList(null);
    setError(null);
    api()
      .invoke('brain:access', brainId)
      .then(
        (l) => {
          if (!live) return;
          setList(l);
          setResults(new Map());
          setTicked(l.status === 'ok' ? proposed(l.rows) : new Set());
        },
        (e: unknown) => live && setError(errorMessage(e)),
      );
    return () => {
      live = false;
    };
  }, [brainId, asked]);

  const tick = useCallback(
    (id: string, on: boolean) =>
      setTicked((before) => {
        const next = new Set(before);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );

  const give = async () => {
    // The pressed button is off until this ends: the focus would be lost.
    heading.current?.focus();
    setBusy(true);
    setError(null);
    try {
      const given = await api().invoke('brain:giveAccess', brainId, [
        ...ticked,
      ]);
      setResults(
        (r) => new Map([...r, ...given.map((g) => [g.id, g] as const)]),
      );
      // Those that failed stay ticked, for another try.
      for (const g of given) if (g.ok) tick(g.id, false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const rows = list?.status === 'ok' ? list.rows : [];
  const again =
    ticked.size > 0 && [...ticked].every((id) => results.get(id)?.ok === false);
  const gaveSome = [...results.values()].some((r) => r.ok);

  return (
    <section className="share-access" aria-labelledby={title}>
      <h3 id={title} ref={heading} tabIndex={-1}>
        Who can use this brain
      </h3>
      {!list && !error && <BusyBar text="Looking at who is on the project…" />}
      {list?.status === 'noRepos' && (
        <p className="small">
          <span>
            This project has no repositories in Shellie yet. Give people access
            on GitHub.
          </span>{' '}
          <GithubPage url={list.pageUrl} />
        </p>
      )}
      {list?.status === 'cannotList' && (
        <p className="small">
          <span>
            GitHub does not let your account list these people. Give them access
            on GitHub.
          </span>{' '}
          <GithubPage url={list.pageUrl} />
        </p>
      )}
      {list?.status === 'ok' && rows.length === 0 && (
        <p className="small">
          <span>
            Nobody else is on the repositories of this project yet. Give people
            access on GitHub.
          </span>{' '}
          {/* A list that is not whole has the link in its own line. */}
          {!list.partial && <GithubPage url={list.pageUrl} />}
        </p>
      )}
      {rows.length > 0 && (
        <>
          <p className="small muted">From the repositories of this project</p>
          <ul className="share-access-list">
            {rows.map((r) => (
              <Person
                key={r.id}
                row={r}
                ticked={ticked.has(r.id)}
                busy={busy}
                result={results.get(r.id)}
                onTick={(on) => tick(r.id, on)}
              />
            ))}
          </ul>
        </>
      )}
      {list?.status === 'ok' && list.partial && (
        <p className="small">
          <span>
            GitHub did not show everyone. This list may not be complete.
          </span>{' '}
          <GithubPage url={list.pageUrl} />
        </p>
      )}
      {rows.length > 0 && (
        <p className="small muted">
          They can also change the brain. People outside the organization get an
          invitation from GitHub.
        </p>
      )}
      {error && (
        <p role="alert" className="small conn-status-bad">
          {error}
        </p>
      )}
      {busy && <BusyBar text="Giving access…" />}
      <div className="share-row">
        {rows.length > 0 && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || ticked.size === 0}
            onClick={() => void give()}
          >
            {again ? 'Try again for' : 'Give access to'} {ticked.size}
          </button>
        )}
        {!list && error && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              // This button goes.
              heading.current?.focus();
              setAsked((n) => n + 1);
            }}
          >
            Try again
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={onDone}
        >
          {gaveSome ? 'Close' : 'Not now'}
        </button>
      </div>
    </section>
  );
}
