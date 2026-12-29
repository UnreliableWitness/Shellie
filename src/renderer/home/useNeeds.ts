import { useUnattended } from '../hooks/useUnattended';
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { HomeSnapshot } from '../../shared/home';
import { projectBrainOf } from '../../shared/brain';
import type { WhatsNew } from '../../shared/ipc';
import { ENVIRONMENT_LABEL } from '../../shared/secrets';
import { summarize } from '../../shared/setup';
import { taskConnectionId } from '../../shared/workspaces';
import { api } from '../api';
import { botNeedsForList } from '../components/bots/botNeeds';
import { COMPUTER_LIMIT_LINE } from '../components/bots/botWords';
import { useBots } from '../components/bots/useBots';
import {
  openedResults,
  proposalsWaiting,
} from '../components/dreams/dreamWords';
import { useDreams } from '../components/dreams/useDreams';
import { fixText } from '../components/setup/setupWords';
import { useSetup } from '../components/setup/useSetup';
import { taskLabel } from '../format';
import { useActiveBrainsLoaded } from '../hooks/useBrains';
import { usePendingRuns } from '../hooks/usePendingRuns';
import { useReading, useReadingNudges } from '../hooks/useReadingFeed';
import { useCaptureOff } from '../hooks/useReceiverStatus';
import { useProjectBrains } from '../hooks/useProjectBrains';
import { useSignals } from '../hooks/useTaskSignals';
import { activeConnection, useStore } from '../store';
import { taskMark } from '../taskMark';
import { needsYou, type NeedRow } from './needsYou';
import { useBrainNeeds } from './useBrainNeeds';
import { useCommandNeeds } from './useCommandNeeds';
import { useMoveNeeds } from './useMoveNeeds';
import { useServiceNeeds } from './useServiceNeeds';

/** Home's last snapshot (the reviews), as main has it: asked once and heard after; only Home itself rebuilds it. */
function useLastSnapshot(): HomeSnapshot | null {
  const [snapshot, setSnapshot] = useState<HomeSnapshot | null>(null);
  useEffect(() => {
    let live = true;
    let heard = false;
    const off = api().on('home:updated', (s) => {
      heard = true;
      setSnapshot(s);
    });
    void api()
      .invoke('home:get')
      .then((s) => {
        if (live && !heard) setSnapshot(s);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      off();
    };
  }, []);
  return snapshot;
}

/** The one list of what waits for a person, gathered from what the window already reads. */
function useGathered() {
  const snapshot = useLastSnapshot();
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const tasks = useStore((s) => s.tasks);
  const { brains: projectBrains } = useProjectBrains();
  const active = useStore((s) => activeConnection(s)?.id ?? null);
  const captureOff = useCaptureOff();
  const { signal } = useSignals();
  const botWork = useStore((s) => s.botWork);
  const dreams = useDreams();
  const dreamt = dreams ? proposalsWaiting(dreams) : 0;
  const project = useStore((s) => activeConnection(s)?.project);
  const { loaded } = useActiveBrainsLoaded();
  /** Where the dreams are looked at. */
  const dreamBrain = projectBrainOf(projectBrains, active, project)?.id ?? null;
  const brainNeeds = useBrainNeeds(projectBrains, active, {
    of: dreamBrain,
    proposals: dreamt,
  });
  const nudges = useReadingNudges();
  const reading = useReading();
  const [news, setNews] = useState<WhatsNew | null>(null);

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

  const bots = useBots(active);
  const botRows = bots && active ? botNeedsForList(bots) : [];
  const builds = new Set(botRows.map((b) => b.key));
  const { report } = useSetup({ run: false });
  const dismissed = useStore((s) => s.settings?.onboarding.setupDismissed);
  const setup = report && summarize(report);
  const missing =
    setup?.kind === 'fix' ? [...setup.ids].sort().join(',') : null;
  const commands = useCommandNeeds();
  const moves = useMoveNeeds();
  const services = useServiceNeeds();
  const pending = usePendingRuns();
  const unattended = useUnattended();
  const askUnseen = useStore((s) => s.askUnseen);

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
      // The build of a bot has a row of its own, which says more.
      const work = botWork[t.id];
      if (
        work &&
        mark?.label === work.says &&
        builds.has(`build:${work.buildId}`)
      )
        return [];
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
    dreams:
      dreamt > 0 && loaded && !dreamBrain
        ? { proposals: dreamt, project: active }
        : null,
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
    bots: botRows.map((b) => ({
      key: b.key,
      text: b.text,
      holds: b.holds,
      project: active!,
      runId: b.runId ?? null,
      ...(b.taskId ? { taskId: b.taskId } : {}),
      ...(b.botId ? { botId: b.botId } : {}),
    })),
    approvals: pending.flatMap((r) => {
      const t = tasks.find((x) => x.id === r.taskId);
      return t
        ? [
            {
              id: r.id,
              taskId: t.id,
              label: taskLabel(t),
              command: r.name,
              environment: ENVIRONMENT_LABEL[r.environment],
              project: taskConnectionId(t, repos),
            },
          ]
        : [];
    }),
    commands,
    moves,
    services,
    computer:
      setup?.kind === 'fix' &&
      missing !== null &&
      dismissed &&
      !dismissed.includes(missing)
        ? { text: fixText(report!, setup.ids, true), ids: missing }
        : null,
    limits: [
      ...projectBrains.flatMap((b) =>
        b.health?.queuePaused === 'cap'
          ? [
              {
                of: 'brain' as const,
                brainId: b.id,
                name: b.name,
                project: b.connectionId,
              },
            ]
          : [],
      ),
      ...(active &&
      bots?.settings.enabled &&
      (bots.wait === 'limit' || bots.wait === 'computer-limit')
        ? [
            {
              of: 'bots' as const,
              text:
                bots.wait === 'limit'
                  ? 'The bots reached their daily limit on this computer'
                  : COMPUTER_LIMIT_LINE.split('. ')[0]!,
              project: active,
            },
          ]
        : []),
    ],
    budgets: unattended?.usedUp.filter((b) => !b.goesOn),
    branches: dreams
      ? openedResults(dreams).flatMap((r) =>
          r.state.opened
            ? [
                {
                  repoId: r.id,
                  repoName: r.name,
                  kept: r.state.opened.kept,
                  at: r.state.opened.at,
                  project: active,
                },
              ]
            : [],
        )
      : [],
    answers: Object.entries(askUnseen).map(([key, s]) => ({
      key,
      label: s.label,
    })),
  });

  return { rows, active, news, setNews };
}

type Needs = ReturnType<typeof useGathered>;

const NONE: Needs = {
  rows: [],
  active: null,
  news: null,
  setNews: () => undefined,
};
const NeedsContext = createContext<Needs>(NONE);

const sameRows = (a: NeedRow[], b: NeedRow[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Gathers the list once for the whole window: Home and the nav show the same rows, and each source is asked once.
 * It works the list out on every beat of the agents, and hands it on only when a row changed. See
 * `docs/superpowers/specs/2026-12-25-one-needs-you-list-design.md`.
 */
export function NeedsProvider({ children }: { children: ReactNode }) {
  const now = useGathered();
  const kept = useRef(now);
  const was = kept.current;
  if (
    was.active !== now.active ||
    was.news !== now.news ||
    !sameRows(was.rows, now.rows)
  )
    kept.current = now;
  return createElement(
    NeedsContext.Provider,
    { value: kept.current },
    children,
  );
}

/** The one list, inside a `NeedsProvider` (`Shell`); empty outside one. */
export const useNeeds = (): Needs => useContext(NeedsContext);
