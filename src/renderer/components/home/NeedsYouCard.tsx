import { useEffect, useState } from 'react';
import { api, saveSettings, tryInvoke } from '../../api';
import type { NeedRow } from '../../home/needsYou';
import { useNeedAct } from '../../home/useNeedAct';
import { useNeeds } from '../../home/useNeeds';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import { NeedsList } from './NeedsList';

/** How many dismissed sets of failing checks are remembered; the oldest goes first. */
const KEEP_DISMISSED = 10;

/** The What's new card's notes, as many as Home showed. */
const MAX_NOTES = 8;

/** Home's Needs you: the one list of what waits for the owner (`useNeeds`), and what its buttons do. */
export function NeedsYouCard() {
  const notify = useStore((s) => s.notify);
  const { rows, active, news, setNews } = useNeeds();
  const connections = useStore((s) => s.connections);
  const [opened, setOpened] = useState<string | null>(null);

  useEffect(() => {
    if (news)
      track('whatsNew.shown', {
        releases: news.releases.length,
        fetched: news.fetched,
      });
  }, [news]);

  const follow = useNeedAct();
  const act = (r: NeedRow) => {
    track('home.clicked', { band: `needs-${r.kind}` });
    if (r.to.kind !== 'news') return follow(r);
    if (opened !== r.key) track('whatsNew.opened');
    setOpened((k) => (k === r.key ? null : r.key));
  };
  const dismiss = (r: NeedRow) => {
    const to = r.to;
    if (r.kind === 'move' && to.kind === 'brain' && to.repoId) {
      // Asked once: its .shellie.yml stays, and the move stays on its card in the brain.
      const id = to.repoId;
      void tryInvoke(
        () =>
          saveSettings((f) => ({
            keepShellieYml: [...new Set([...(f.keepShellieYml ?? []), id])],
          })),
        notify,
      );
    } else if (to.kind === 'computer') {
      // Until a different set of checks fails.
      void tryInvoke(
        () =>
          saveSettings((f) => ({
            onboarding: {
              ...f.onboarding,
              setupDismissed: [...f.onboarding.setupDismissed, to.ids].slice(
                -KEEP_DISMISSED,
              ),
            },
          })),
        notify,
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
