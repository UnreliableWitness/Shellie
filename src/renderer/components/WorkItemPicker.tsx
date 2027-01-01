import { addRepositoryScreen } from '../addRepository';
import { Failed, Loading } from './ui/LoadState';
import { useEffect, useRef, useState } from 'react';
import type { WorkItemRef, WorkItemSummary } from '../../shared/types';
import { api } from '../api';
import { repoOfIssue, useGithubRepos } from '../hooks/useGithubRepos';
import { hasSprints } from '../../shared/trackers';
import { useStore } from '../store';
import { StateDot, WorkItemTypeIcon } from './ui';

const DEBOUNCE_MS = 300;

export function WorkItemPicker({
  connectionId,
  selectedId,
  selectedProject = null,
  onPick,
}: {
  connectionId: string;
  selectedId: string | null;
  /** A GitHub issue's number is per repository: the picked one's repository. */
  selectedProject?: string | null;
  /** For a GitHub issue, also its repository's id in Shellie. */
  onPick: (
    item: WorkItemRef,
    repoId?: string,
    now?: { state: string; assignedTo: string | null },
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
  const [scope, setScope] = useState<'sprint' | 'mine' | 'open'>(
    noSprints ? 'open' : 'sprint',
  );
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<WorkItemSummary[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [noSprintHint, setNoSprintHint] = useState(false);
  const seq = useRef(0);
  /** The person picked a scope: the provider no longer sets it. */
  const scopeChosen = useRef(false);
  const choose = (next: 'sprint' | 'mine' | 'open') => {
    scopeChosen.current = true;
    setScope(next);
  };

  useEffect(() => {
    // The connections may load after the picker opened: the provider sets the scope until the person picks one.
    if (noSprints) {
      setSprint(null);
      setNoSprintHint(false);
      if (!scopeChosen.current) setScope('open');
      return;
    }
    if (!scopeChosen.current) setScope((s) => (s === 'open' ? 'sprint' : s));
    let live = true;
    setSprint(undefined);
    setNoSprintHint(false);
    api()
      .invoke('workItems:currentIteration', connectionId)
      .then((it) => {
        if (!live) return;
        setSprint(it ? it.name : null);
        if (!it) {
          setScope('mine');
          setNoSprintHint(true);
        }
      })
      .catch((e: Error) => {
        if (!live) return;
        // Said in the list with the search's failure (Try again reads both), not as a notice.
        setReason(e.message);
        setSprint(null);
        setScope('mine');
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
          {github && (
            <button
              type="button"
              className="pivot"
              aria-pressed={scope === 'open'}
              onClick={() => choose('open')}
            >
              Open issues
            </button>
          )}
          <button
            type="button"
            className="pivot"
            aria-pressed={scope === 'mine'}
            onClick={() => choose('mine')}
          >
            Assigned to me
          </button>
        </div>
        {sprint && scope === 'sprint' && (
          <span className="small muted">{sprint}</span>
        )}
      </div>
      {noSprintHint && (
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
            items.length === 0 && (
              <div className="empty">No open work items match.</div>
            )}
          {items.map((w) => {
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
                    { state: w.state, assignedTo: w.assignedTo },
                  )
                }
              >
                {cells}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
