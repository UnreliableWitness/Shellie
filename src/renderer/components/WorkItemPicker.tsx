import { addRepositoryScreen } from '../addRepository';
import { Failed, Loading } from './ui/LoadState';
import { useEffect, useRef, useState } from 'react';
import type {
  NumberedItem,
  WorkItemRef,
  WorkItemSummary,
} from '../../shared/types';
import { api } from '../api';
import { repoOfIssue, useGithubRepos } from '../hooks/useGithubRepos';
import { hasSprints } from '../../shared/trackers';
import { useStore } from '../store';
import { StateDot, WorkItemTypeIcon } from './ui';

const DEBOUNCE_MS = 300;
/** The most a search gives. */
const MOST = 50;

type Scope = 'sprint' | 'mine' | 'all';

/** The number typed, with or without #; null for any other text. */
const numberIn = (text: string): number | null =>
  /^#?\d+$/.test(text) ? Number(text.replace('#', '')) : null;

export function WorkItemPicker({
  connectionId,
  selectedId,
  selectedProject = null,
  initialSearch,
  closedToo = false,
  onPick,
}: {
  connectionId: string;
  selectedId: string | null;
  /** A GitHub issue's number is per repository: the picked one's repository. */
  selectedProject?: string | null;
  /** Opens on everything open, with this text. */
  initialSearch?: string;
  /** A closed item found by its number can be picked. */
  closedToo?: boolean;
  /** For a GitHub issue, also its repository's id in Shellie. */
  onPick: (
    item: WorkItemRef,
    repoId?: string,
    now?: { state: string; assignedTo: string | null; closed?: boolean },
  ) => void;
}) {
  const connection = useStore((s) =>
    s.connections.find((c) => c.id === connectionId),
  );
  const github = connection?.provider === 'github';
  // A GitHub project whose board has no sprints: its open issues, or those assigned to me.
  const noSprints = !!connection && !hasSprints(connection);
  const go = useStore((s) => s.go);
  const githubRepos = useGithubRepos(connectionId, github);
  const [reason, setReason] = useState<string | null>(null);
  const [searchTry, setSearchTry] = useState(0);
  const [iterationTry, setIterationTry] = useState(0);
  const [sprint, setSprint] = useState<string | null | undefined>(
    noSprints ? null : undefined,
  );
  const [scope, setScope] = useState<Scope>(
    noSprints || initialSearch !== undefined ? 'all' : 'sprint',
  );
  const [text, setText] = useState(initialSearch ?? '');
  const [query, setQuery] = useState(text.trim());
  /** The items with the number in `query`, closed ones too; of an earlier query until its own answer is there. */
  const [numbered, setNumbered] = useState<{
    query: string;
    items: NumberedItem[];
    failed?: true;
  } | null>(null);
  const [numberTry, setNumberTry] = useState(0);
  const [items, setItems] = useState<WorkItemSummary[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [noSprintHint, setNoSprintHint] = useState(false);
  const seq = useRef(0);
  /** The person picked a scope: the provider no longer sets it. */
  const scopeChosen = useRef(initialSearch !== undefined);
  const choose = (next: Scope) => {
    scopeChosen.current = true;
    setScope(next);
  };

  useEffect(() => {
    // The connections may load after the picker opened: the provider sets the scope until the person picks one.
    if (noSprints) {
      setSprint(null);
      setNoSprintHint(false);
      if (!scopeChosen.current) setScope('all');
      return;
    }
    if (!scopeChosen.current) setScope((s) => (s === 'all' ? 'sprint' : s));
    let live = true;
    setSprint(undefined);
    setNoSprintHint(false);
    api()
      .invoke('workItems:currentIteration', connectionId)
      .then((it) => {
        if (!live) return;
        setSprint(it ? it.name : null);
        if (!it) {
          setScope((s) => (s === 'sprint' ? 'mine' : s));
          setNoSprintHint(true);
        }
      })
      .catch((e: Error) => {
        if (!live) return;
        // Said in the list with the search's failure (Try again reads both), not as a notice.
        setReason(e.message);
        setSprint(null);
        setScope((s) => (s === 'sprint' ? 'mine' : s));
        setNoSprintHint(false);
      });
    return () => {
      live = false;
    };
  }, [connectionId, iterationTry, noSprints]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => {
    if (sprint === undefined) return;
    const mine = ++seq.current;
    setLoading(true);
    api()
      .invoke('workItems:search', connectionId, {
        scope,
        text: query,
        screen: 'picker',
      })
      .then((found) => {
        if (mine !== seq.current) return;
        setItems(found);
        setFailed(false);
      })
      .catch((e: Error) => {
        if (mine !== seq.current) return;
        // Said once, in the list (with Try again), not as a notice too.
        setReason(e.message);
        setItems([]);
        setFailed(true);
      })
      .finally(() => {
        if (mine === seq.current) setLoading(false);
      });
  }, [connectionId, scope, query, sprint, searchTry]);

  // A number finds its item whichever scope is on, and says so when it is closed.
  useEffect(() => {
    const n = numberIn(query);
    if (n === null) return;
    let live = true;
    api()
      .invoke('workItems:byNumber', connectionId, n)
      .then((found) => {
        if (live) setNumbered({ query, items: found });
      })
      .catch(() => {
        if (live) setNumbered({ query, items: [], failed: true });
      });
    return () => {
      live = false;
    };
  }, [connectionId, query, numberTry]);

  const everything = (
    <button
      type="button"
      className="pivot"
      aria-pressed={scope === 'all'}
      onClick={() => choose('all')}
    >
      {github ? 'Open issues' : 'Everything open'}
    </button>
  );

  const answered = numbered?.query === query ? numbered : null;
  const lookingUp = numberIn(query) !== null && !answered;
  const byNumber = answered?.items ?? [];
  const closed = closedToo ? [] : byNumber.filter((w) => w.closed);
  const first = closedToo ? byNumber : byNumber.filter((w) => !w.closed);
  const same = (a: WorkItemSummary, b: WorkItemSummary) =>
    a.id === b.id && (!github || a.project === b.project);
  const rows: (WorkItemSummary & { closed?: boolean })[] = [
    ...first,
    ...items.filter((w) => !byNumber.some((n) => same(n, w))),
  ];

  return (
    <div className="picker">
      <div className="picker-bar">
        <input
          className="field"
          aria-label="Search work items"
          placeholder="Search by title or paste an ID"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="pivots" role="group" aria-label="Scope">
          {!noSprints && (
            <button
              type="button"
              className="pivot"
              aria-pressed={scope === 'sprint'}
              disabled={sprint === null}
              onClick={() => choose('sprint')}
            >
              Current sprint
            </button>
          )}
          {github && everything}
          <button
            type="button"
            className="pivot"
            aria-pressed={scope === 'mine'}
            onClick={() => choose('mine')}
          >
            Assigned to me
          </button>
          {!github && everything}
        </div>
        {sprint && scope === 'sprint' && (
          <span className="small muted">{sprint}</span>
        )}
      </div>
      {noSprintHint && scope === 'mine' && (
        <div className="small muted">
          No current sprint in this project; showing work assigned to you.
        </div>
      )}
      <div
        className={`grid picker-grid${github ? ' is-github' : ''}`}
        aria-busy={loading}
      >
        <div className="grid-head" aria-hidden="true">
          <span />
          <span>ID</span>
          <span>Title</span>
          <span>State</span>
          <span>Assigned to</span>
        </div>
        <div className="grid-body">
          {failed && (
            <Failed
              what="The work items could not be read."
              note={reason}
              onRetry={() => {
                setIterationTry((n) => n + 1);
                setSearchTry((n) => n + 1);
              }}
            />
          )}
          {sprint === undefined && <Loading text="Reading the work items…" />}
          {sprint !== undefined &&
            !failed &&
            !loading &&
            rows.length === 0 &&
            answered?.failed && (
              <Failed
                what={`#${numberIn(query)} could not be looked up.`}
                onRetry={() => {
                  setNumbered(null);
                  setNumberTry((n) => n + 1);
                }}
              />
            )}
          {sprint !== undefined &&
            !failed &&
            !loading &&
            !lookingUp &&
            !answered?.failed &&
            rows.length === 0 &&
            (closed.length === 0 || scope !== 'all') && (
              <div className="empty">
                No open {github ? 'issues' : 'work items'} match.{' '}
                {scope !== 'all' && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => choose('all')}
                  >
                    Search everything open
                  </button>
                )}
              </div>
            )}
          {closed.map((w) => (
            <div key={`closed ${w.project}#${w.id}`} className="empty">
              {github ? w.project : ''}#{w.id} is closed.
            </div>
          ))}
          {rows.map((w) => {
            const repoId = github ? repoOfIssue(githubRepos, w.project) : null;
            // Known not to be added (the list has loaded): Add repo in place of a pick.
            const notAdded = github && githubRepos !== null && !repoId;
            const cells = (
              <>
                <WorkItemTypeIcon type={w.type} connectionId={connectionId} />
                <span className="grid-id">
                  {github ? `${w.project ?? ''}#${w.id}` : w.id}
                </span>
                <span className="grid-title">
                  {w.title}
                  {notAdded && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="link"
                        onClick={() =>
                          go(
                            addRepositoryScreen(
                              useStore.getState().connections,
                              connectionId,
                              {
                                repository: w.project,
                                returnTo: useStore.getState().screen,
                              },
                            ),
                          )
                        }
                      >
                        Add its repository
                      </button>
                    </>
                  )}
                </span>
                <StateDot
                  state={w.state}
                  type={w.type}
                  connectionId={connectionId}
                />
                <span className="grid-muted">
                  {w.assignedTo ?? 'Unassigned'}
                </span>
              </>
            );
            const key = github ? `${w.project}#${w.id}` : w.id;
            if (notAdded)
              return (
                <div key={key} className="grid-row is-unavailable">
                  {cells}
                </div>
              );
            return (
              <button
                key={key}
                type="button"
                className="grid-row"
                aria-pressed={
                  selectedId === w.id &&
                  (!github || selectedProject === w.project)
                }
                title={w.areaPath}
                onClick={() =>
                  onPick(
                    {
                      id: w.id,
                      type: w.type,
                      title: w.title,
                      url: w.url,
                      project: w.project ?? null,
                    },
                    repoId || undefined,
                    {
                      state: w.state,
                      assignedTo: w.assignedTo,
                      ...(w.closed ? { closed: true } : {}),
                    },
                  )
                }
              >
                {cells}
              </button>
            );
          })}
          {scope === 'all' && items.length >= MOST && (
            <div className="empty">
              These are the 50 that changed last. Type to find others.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
