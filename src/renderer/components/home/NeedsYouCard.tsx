import { useEffect, useMemo, useState } from 'react';
import type { HomeSnapshot } from '../../../shared/home';
import type { WhatsNew } from '../../../shared/ipc';
import { api, saveSettings, tryInvoke } from '../../api';
import { taskLabel } from '../../format';
import { needsYou, type NeedRow } from '../../home/needsYou';
import { useReading, useReadingNudges } from '../../hooks/useReadingFeed';
import { useCaptureOff } from '../../hooks/useReceiverStatus';
import { useSignals } from '../../hooks/useTaskSignals';
import { useStore } from '../../store';
import { taskMark } from '../../taskMark';
import { track } from '../../telemetry';
import { hideKey, readHidden, writeHidden } from '../dreams/dreamHidden';
import { openResults } from '../dreams/dreamWords';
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
  const captureOff = useCaptureOff();
  const { signal } = useSignals();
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
        if (live && c) setNews(c);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const rows = useMemo(
    () =>
      needsYou({
        refused: connections
          .filter((c) => c.status === 'unauthorized')
          .map((c) => ({ id: c.id, name: c.name, project: c.project })),
        captureOff,
        tasks: tasks.flatMap((t) => {
          const mark = taskMark(t, signal(t));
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
                  proposals: res.proposals.length,
                  at: res.at,
                  hideKey: hideKey(res),
                },
              ];
            })
          : [],
        reading: nudges
          ? reading
              .filter((b) => b.next.length > 0)
              .map((b) => ({
                brainId: b.brain.brainId,
                name: b.brain.name,
                count: b.next.length,
              }))
          : [],
        news: news ? { version: news.version } : null,
      }),
    // `signal` reads the pulse and the agents' attention, both from the store; a new object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      connections,
      captureOff,
      tasks,
      snapshot,
      dreams,
      hidden,
      nudges,
      reading,
      news,
      signal,
    ],
  );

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
        if (saved) setNews(null);
      });
    }
  };

  const notes = news && (
    <div className="home-need-more small">
      <ul>
        {news.releases
          .flatMap((rel) => rel.items)
          .slice(0, MAX_NOTES)
          .map((item, i) => (
            <li key={i}>{item}</li>
          ))}
      </ul>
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
