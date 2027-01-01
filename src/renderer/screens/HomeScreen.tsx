import {
  UnfinishedBand,
  useUnfinished,
} from '../components/addProject/UnfinishedBand';
import { FirstQuestion } from '../components/addProject/FirstQuestion';
import { Failed, Loading, Stale } from '../components/ui/LoadState';
import { ArrowClockwise16Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useState } from 'react';
import { SwitchedOffNotice } from '../components/dreams/SwitchedOffNotice';
import { useDreams } from '../components/dreams/useDreams';
import { Band } from '../components/home/Band';
import { LineRow } from '../components/home/LineRow';
import { NeedsYouCard } from '../components/home/NeedsYouCard';
import {
  GetStartedBand,
  useGetStarted,
} from '../components/home/GetStartedBand';
import { OfferBand } from '../components/home/OfferBand';
import { PrBand } from '../components/home/PrBand';
import { TodayBudgets } from '../components/budget/TodayBudgets';
import { HomeSide } from '../components/home/HomeSide';
import { useHomeStats } from '../hooks/useHomeStats';
import { TasksBand, UpNextBand } from '../components/home/TasksBand';
import { PageHeader } from '../components/ui';
import { ago } from '../format';
import { useClock } from '../hooks/useClock';
import { useHome } from '../hooks/useHome';
import { chipState } from '../homeView';
import { useStore } from '../store';
import { track } from '../telemetry';
import { useWorkItemTypes } from '../workItemTypes';

const CHIP_TEXT = {
  ok: 'connected',
  stale: 'stale',
  error: 'not connected',
} as const;

/** A dream that was switched off says so on Home, on its own: it is not a thing to deal with in a line. */
function HomeDreamOff() {
  const view = useDreams();
  return view ? <SwitchedOffNotice view={view} /> : null;
}

export function HomeScreen() {
  const { snapshot: raw, refreshing, refresh, failed } = useHome();
  // Asked once for the page: My tasks and the side both show today.
  const today = useHomeStats('today');
  const settingUp = useGetStarted();
  const unfinished = useUnfinished() !== null;
  useClock(60_000);
  const connections = useStore((s) => s.connections);
  // No project, and nobody chose to work without: the first question, but for who is half way in the steps.
  const halfWay = useStore((s) => s.repos.length > 0);
  const without = useStore((s) => s.settings?.onboarding.tracker === 'none');
  const known = useStore((s) => s.settings !== null);
  const asks =
    known && connections.length === 0 && !without && !(settingUp && halfWay);
  // A removed connection's rows stay in the cached snapshot until the next rebuild; show none of them.
  const snapshot = useMemo(
    () =>
      raw && {
        ...raw,
        connections: raw.connections.filter((h) =>
          connections.some((c) => c.id === h.connectionId),
        ),
      },
    [raw, connections],
  );
  // The first reading is done, or it failed. It stays so: a later refresh does not read the line again.
  const [ready, setReady] = useState(false);
  if (!ready && snapshot && !refreshing) setReady(true);
  const go = useStore((s) => s.go);
  const setConnectionId = useStore((s) => s.setConnectionId);
  const loadTypes = useWorkItemTypes((s) => s.load);
  useEffect(() => {
    for (const c of snapshot?.connections ?? []) loadTypes(c.connectionId);
  }, [snapshot, loadTypes]);
  const byId = new Map(snapshot?.connections.map((c) => [c.connectionId, c]));
  return (
    <div className="page home">
      <PageHeader
        title="My work"
        after={
          snapshot && (
            <span className="muted small home-updated">
              {refreshing ? 'Updating' : `Updated ${ago(snapshot.builtAt)}`}
            </span>
          )
        }
        inline
        commands={
          <>
            <div className="home-chips">
              {connections.map((c) => {
                const h = byId.get(c.id);
                const state = chipState(h, c);
                const detail =
                  state === 'ok'
                    ? CHIP_TEXT.ok
                    : `${CHIP_TEXT[state]}${h?.error ? `: ${h.error}` : ''}`;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`home-chip is-${state}`}
                    aria-label={`${c.name}: ${c.project}, ${detail}`}
                    title={detail}
                    onClick={() => {
                      setConnectionId(c.id);
                      go({ kind: 'project' });
                      track('project.open', { from: 'home' });
                    }}
                  >
                    <span className="dot" />
                    {c.name}/{c.project}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="btn"
              aria-label="Refresh"
              disabled={refreshing}
              onClick={refresh}
            >
              <ArrowClockwise16Regular aria-hidden="true" />
            </button>
          </>
        }
      />
      <div className="home-bands">
        {asks && <FirstQuestion />}
        <UnfinishedBand />
        {settingUp && !asks && !unfinished && <GetStartedBand />}
        <HomeDreamOff />
        <NeedsYouCard />
        {!settingUp && !asks && <OfferBand snapshot={snapshot} />}
        <TodayBudgets />
        {/* What I work on, wide; what it costs and where to go, narrow. Under 1000 px the side goes under. */}
        {failed && snapshot && (
          <Stale
            what="My work"
            at={new Date(snapshot.builtAt)}
            onRetry={refresh}
            busy={refreshing}
          />
        )}
        <div className="home-cols">
          <div className="home-work">
            {settingUp === false && (snapshot || !failed) && (
              <LineRow ready={ready} />
            )}
            <TasksBand today={today} />
            {connections.length > 0 && <UpNextBand snapshot={snapshot} />}
            {connections.length > 0 &&
              (snapshot ? (
                <PrBand snapshot={snapshot} onRetry={refresh} />
              ) : (
                <Band title="My pull requests">
                  {failed ? (
                    <Failed
                      what="Your pull requests could not be read."
                      onRetry={refresh}
                      busy={refreshing}
                    />
                  ) : (
                    <Loading text="Reading your pull requests…" />
                  )}
                </Band>
              ))}
          </div>
          <HomeSide today={today} />
        </div>
      </div>
    </div>
  );
}
