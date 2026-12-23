import { useEffect, useState } from 'react';
import type { HomeSnapshot } from '../../../shared/home';
import type { WhatsNew } from '../../../shared/ipc';
import { api, saveSettings, tryInvoke } from '../../api';
import { taskLabel } from '../../format';
import { needsYou, type NeedRow } from '../../home/needsYou';
import { useReading, useReadingNudges } from '../../hooks/useReadingFeed';
import { useCaptureOff } from '../../hooks/useReceiverStatus';
import { useProjectBrains } from '../../hooks/useProjectBrains';
import { useSignals } from '../../hooks/useTaskSignals';
import { useStore } from '../../store';
import { taskMark } from '../../taskMark';
import { track } from '../../telemetry';
import { hideKey, readHidden, writeHidden } from '../dreams/dreamHidden';
import { openResults, untaken } from '../dreams/dreamWords';
import { useDreams } from '../dreams/useDreams';
import { NeedsList } from './NeedsList';

/** The What's new card's notes, as many as Home showed. */
const MAX_NOTES = 8;

/** Home's Needs you: what waits for the owner, gathered from what Home and the nav already read. */
export function NeedsYouCard({ snapshot }: { snapshot: HomeSnapshot | null }) {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const openTask = useStore((s) => s.openTask);
  const connections = useStore((s) => s.connections);
  const tasks = useStore((s) => s.tasks);
  const { brains: projectBrains } = useProjectBrains();
  const captureOff = useCaptureOff();
  const { signal } = useSignals();
  const botWork = useStore((s) => s.botWork);
  const dreams = useDreams();
  const [hidden, setHidden] = useState(readHidden);
  const nudges = useReadingNudges();
  const reading = useReading();
  const [news, setNews] = useState<WhatsNew | null>(null);
  const [opened, setOpened] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void api()
      .invoke('app:whatsNew')
      .then((c) => {
        if (!live || !c) return;
        setNews(c);
        track('whatsNew.shown', {
          releases: c.releases.length,
          fetched: c.fetched,
        });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // Read each render: the pulse and the agents' attention come through `signal`.
  const rows = needsYou({
    refused: connections
      .filter((c) => c.status === 'unauthorized')
      .map((c) => ({
        id: c.id,
        name: c.name,
        project: c.project,
        github: c.provider === 'github',
      })),
    captureOff,
    tasks: tasks.flatMap((t) => {
      const mark = taskMark(t, signal(t), botWork[t.id]);
      return mark &&
        (mark.kind === 'waits' ||
          mark.kind === 'merged' ||
          mark.kind === 'broken')
        ? [
            {
              id: t.id,
              label: taskLabel(t),
              story: mark.label,
              since: null,
              merged: mark.kind === 'merged',
            },
          ]
        : [];
    }),
    reviews: (snapshot?.connections ?? [])
      .filter((c) => connections.some((x) => x.id === c.connectionId))
      .flatMap((c) =>
        c.reviews.map((r) => ({
          key: `${c.connectionId}:${r.id}`,
          id: r.id,
          title: r.title,
          url: r.url,
          createdAt: r.createdAt,
        })),
      ),
    dreams: dreams
      ? openResults(dreams).flatMap((r) => {
          const res = r.state.result;
          if (!res || hidden[r.id]?.includes(hideKey(res))) return [];
          return [
            {
              repoId: r.id,
              repoName: r.name,
              proposals: untaken(res).length,
              at: res.at,
              hideKey: hideKey(res),
            },
          ];
        })
      : [],
    // One nudge at most, for the active project's brains: Home is not a reading list.
    reading: nudges
      ? reading
          .filter(
            (b) =>
              b.next.length > 0 &&
              projectBrains.some((x) => x.id === b.brain.brainId),
          )
          .slice(0, 1)
          .map((b) => ({
            brainId: b.brain.brainId,
            name: b.brain.name,
            count: b.next.length,
          }))
      : [],
    news: news ? { version: news.version } : null,
  });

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
        return go({ kind: 'brain', brainId: to.brainId });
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
      open={opened === 'news' && notes ? { news: notes } : {}}
    />
  );
}
