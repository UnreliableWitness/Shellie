import { useEffect, useState } from 'react';
import type { HomeSnapshot } from '../../shared/home';
import type { WhatsNew } from '../../shared/ipc';
import { taskConnectionId } from '../../shared/workspaces';
import { api } from '../api';
import { hideKey, readHidden } from '../components/dreams/dreamHidden';
import { openResults, untaken } from '../components/dreams/dreamWords';
import { useDreams } from '../components/dreams/useDreams';
import { taskLabel } from '../format';
import { useReading, useReadingNudges } from '../hooks/useReadingFeed';
import { useCaptureOff } from '../hooks/useReceiverStatus';
import { useProjectBrains } from '../hooks/useProjectBrains';
import { useSignals } from '../hooks/useTaskSignals';
import { activeConnection, useStore } from '../store';
import { taskMark } from '../taskMark';
import { track } from '../telemetry';
import { needsYou } from './needsYou';
import { useBrainNeeds } from './useBrainNeeds';

/**
 * The one list of what waits for a person, gathered from what the window already reads. Every place that shows
 * what waits (Home, and in later steps the nav, a brain's Home, Bots and Dreams) takes its rows from here and
 * filters them (`needsOfProject`, `needsOfBrain`, `needsFrom`); none builds rows of its own. See
 * `docs/superpowers/specs/2026-12-25-one-needs-you-list-design.md`.
 */
export function useNeeds(snapshot: HomeSnapshot | null) {
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const tasks = useStore((s) => s.tasks);
  const { brains: projectBrains } = useProjectBrains();
  const active = useStore((s) => activeConnection(s)?.id ?? null);
  const brainNeeds = useBrainNeeds(projectBrains, active);
  const captureOff = useCaptureOff();
  const { signal } = useSignals();
  const botWork = useStore((s) => s.botWork);
  const dreams = useDreams();
  const [hidden, setHidden] = useState(readHidden);
  const nudges = useReadingNudges();
  const reading = useReading();
  const [news, setNews] = useState<WhatsNew | null>(null);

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
              project: taskConnectionId(t, repos),
              bot: botWork[t.id] !== undefined,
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
          project: c.connectionId,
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
              project: repos.find((x) => x.id === r.id)?.connectionId ?? null,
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
            project:
              projectBrains.find((x) => x.id === b.brain.brainId)
                ?.connectionId ?? null,
          }))
      : [],
    news: news ? { version: news.version } : null,
    brains: brainNeeds,
  });

  return { rows, active, news, setNews, hidden, setHidden, dreams };
}
