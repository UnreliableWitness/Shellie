import { useEffect, useMemo, useState } from 'react';
import type { BrainCounts, BrainView } from '../../../shared/brain';
import { wikiLabel } from '../../../shared/brainWiki';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { JoinCard } from '../../components/brain/JoinCard';
import { Band } from '../../components/home/Band';
import { ago, plural } from '../../format';
import { useBrains } from '../../hooks/useBrains';
import { useStore } from '../../store';
import { NEW_BRAIN_SECTION } from '../settings/BrainsSection';

/** Page and source counts per brain (`brain:list` has none), one light call each. */
function useCounts(brains: BrainView[]): Record<string, BrainCounts> {
  const [counts, setCounts] = useState<Record<string, BrainCounts>>({});
  const key = brains.map((b) => b.id).join(',');
  useEffect(() => {
    let live = true;
    for (const id of key ? key.split(',') : []) {
      api()
        .invoke('brain:counts', id)
        .then((c) => {
          if (live) setCounts((all) => ({ ...all, [id]: c }));
        })
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [key]);
  return counts;
}

/** The project's brains with their entry points. */
export function BrainsBand({ connection }: { connection: Connection }) {
  const id = connection.id;
  const go = useStore((s) => s.go);
  const all = useBrains();
  const brains = useMemo(
    () => all.filter((b) => b.connectionId === id && !b.archived),
    [all, id],
  );
  const counts = useCounts(brains);
  const manage = (section: 'project-brains' | typeof NEW_BRAIN_SECTION) =>
    go({ kind: 'settings', scope: 'project', connectionId: id, section });

  return (
    <Band
      title="Brains"
      aside={
        <button
          type="button"
          className="btn"
          onClick={() => manage('project-brains')}
        >
          Manage
        </button>
      }
    >
      <div className="home-cards">
        <JoinCard connectionId={id} project={connection.project} />
        {brains.map((b) => {
          const c = counts[b.id];
          const facts = [
            c && plural(c.pages, 'page'),
            c && plural(c.sources, 'source'),
            b.lastRefreshAt
              ? `refreshed ${ago(b.lastRefreshAt)}`
              : 'never refreshed',
          ].filter(Boolean);
          const wiki = wikiLabel(b);
          const open = (focus: 'ask' | 'wiki' | 'drop') =>
            go({ kind: 'brain', brainId: b.id, focus });
          return (
            <div key={b.id} className="home-card project-brain">
              <span className="home-card-title">{b.name}</span>
              <span className="muted small">{facts.join(' · ')}</span>
              {wiki && (
                <span className="muted small">
                  {wiki.name}
                  {wiki.start &&
                    (b.confluence ? ` / ${wiki.start}` : wiki.start)}
                </span>
              )}
              <span className="project-links">
                <button
                  type="button"
                  className="link"
                  onClick={() => open('ask')}
                >
                  Ask
                </button>
                <button
                  type="button"
                  className="link"
                  onClick={() => open('wiki')}
                >
                  Browse
                </button>
                <button
                  type="button"
                  className="link"
                  onClick={() => open('drop')}
                >
                  Drop a file
                </button>
              </span>
            </div>
          );
        })}
        <button
          type="button"
          className="home-card project-new-brain"
          onClick={() => manage(NEW_BRAIN_SECTION)}
        >
          + New brain
        </button>
      </div>
    </Band>
  );
}
