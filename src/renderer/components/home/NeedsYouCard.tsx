import { useState } from 'react';
import type { HomeSnapshot } from '../../../shared/home';
import { api, saveSettings, tryInvoke } from '../../api';
import type { NeedRow } from '../../home/needsYou';
import { useNeeds } from '../../home/useNeeds';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import { writeHidden } from '../dreams/dreamHidden';
import { NeedsList } from './NeedsList';

/** The What's new card's notes, as many as Home showed. */
const MAX_NOTES = 8;

/** Home's Needs you: the one list of what waits for the owner (`useNeeds`), and what its buttons do. */
export function NeedsYouCard({ snapshot }: { snapshot: HomeSnapshot | null }) {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const openTask = useStore((s) => s.openTask);
  const { rows, active, news, setNews, hidden, setHidden, dreams } =
    useNeeds(snapshot);
  const connections = useStore((s) => s.connections);
  const [opened, setOpened] = useState<string | null>(null);

  const act = (r: NeedRow) => {
    track('home.clicked', { band: `needs-${r.kind}` });
    const to = r.to;
    switch (to.kind) {
      case 'settings':
        return go(
          to.connectionId
            ? {
                kind: 'settings',
                scope: 'project',
                connectionId: to.connectionId,
              }
            : { kind: 'settings', section: 'cost' },
        );
      case 'task':
        return openTask(to.taskId);
      case 'finish':
        return go({ kind: 'finish', taskId: to.taskId });
      case 'url':
        return void tryInvoke(
          () => api().invoke('shell:openExternal', to.url),
          notify,
        );
      case 'dream':
        return go({ kind: 'dream', repoId: to.repoId });
      case 'brain':
        return go({ kind: 'brain', brainId: to.brainId, focus: to.focus });
      case 'bots':
        return go({ kind: 'bots' });
      case 'news':
        if (opened !== r.key) track('whatsNew.opened');
        return setOpened((k) => (k === r.key ? null : r.key));
    }
  };
  const dismiss = (r: NeedRow) => {
    const to = r.to;
    if (to.kind === 'dream' && dreams) {
      setHidden(
        writeHidden(
          {
            ...hidden,
            [to.repoId]: [...(hidden[to.repoId] ?? []), to.hideKey],
          },
          dreams,
        ),
      );
    } else if (to.kind === 'news') {
      void tryInvoke(
        () => saveSettings({ whatsNewSeen: to.version }),
        notify,
      ).then((saved) => {
        if (!saved) return;
        track('whatsNew.dismissed');
        setNews(null);
      });
    }
  };

  // The notes by version, as many as fit, then how many more; or why there are none.
  let left = MAX_NOTES;
  const shownNotes = (news?.releases ?? []).map((rel) => {
    const items = rel.items.slice(0, Math.max(left, 0));
    left -= items.length;
    return { ...rel, items };
  });
  const total = (news?.releases ?? []).reduce((n, r) => n + r.items.length, 0);
  const notes = news && (
    <div className="home-need-more small">
      {total === 0 ? (
        <p className="muted">
          {news.fetched
            ? 'This release has no notes here.'
            : 'The notes could not be loaded.'}
        </p>
      ) : (
        shownNotes
          .filter((rel) => rel.items.length > 0)
          .map((rel) => (
            <div key={rel.version}>
              {news.releases.length > 1 && <h3>{rel.version}</h3>}
              <ul>
                {rel.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          ))
      )}
      {total > MAX_NOTES && (
        <p className="muted">{`and ${total - MAX_NOTES} more`}</p>
      )}
      <button
        type="button"
        className="link small"
        onClick={() =>
          void tryInvoke(
            () => api().invoke('shell:openExternal', news.url),
            notify,
          )
        }
      >
        All the release notes
      </button>
    </div>
  );

  return (
    <NeedsList
      rows={rows}
      onAct={act}
      onDismiss={dismiss}
      active={active}
      projectName={(id) => {
        const c = connections.find((x) => x.id === id);
        return c ? `${c.name}/${c.project}` : 'Another project';
      }}
      open={opened === 'news' && notes ? { news: notes } : {}}
    />
  );
}
