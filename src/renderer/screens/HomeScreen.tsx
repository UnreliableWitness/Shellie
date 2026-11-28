import { ArrowClockwise16Regular } from '@fluentui/react-icons';
import { useEffect, useMemo } from 'react';
import { SwitchedOffNotice } from '../components/dreams/SwitchedOffNotice';
import { useDreams } from '../components/dreams/useDreams';
import { Band } from '../components/home/Band';
import { NeedsYouCard } from '../components/home/NeedsYouCard';
import { GetStartedBand } from '../components/home/GetStartedBand';
import { MoreLinks, PlacesBand } from '../components/home/PlacesBand';
import { PrBand } from '../components/home/PrBand';
import { SprintsBand } from '../components/home/SprintsBand';
import { BudgetBand } from '../components/home/BudgetBand';
import { StatsBand } from '../components/home/StatsBand';
import { TasksBand } from '../components/home/TasksBand';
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
  const { snapshot: raw, refreshing, refresh } = useHome();
  useClock(60_000);
  const connections = useStore((s) => s.connections);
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
  const go = useStore((s) => s.go);
  const setConnectionId = useStore((s) => s.setConnectionId);
  const loadTypes = useWorkItemTypes((s) => s.load);
  useEffect(() => {
    for (const c of snapshot?.connections ?? []) loadTypes(c.connectionId);
  }, [snapshot, loadTypes]);
  const byId = new Map(snapshot?.connections.map((c) => [c.connectionId, c]));
  // Get started shows while the first run is not done: then it is what needs the owner.
  const firstRun = useStore(
    (s) => s.repos.length === 0 && s.settings?.onboarding.dismissedAt === null,
  );
  return (
    <div className="page home">
      <PageHeader
        title="Home"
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
        <GetStartedBand />
        <HomeDreamOff />
        {/* During first run Get started is what needs the owner. */}
        {!firstRun && <NeedsYouCard snapshot={snapshot} />}
        <PlacesBand />
        <TasksBand snapshot={snapshot} />
        {connections.length > 0 && (
          <>
            {snapshot ? (
              <PrBand snapshot={snapshot} />
            ) : (
              <div className="home-split">
                <Band title="Reviews for me">
                  <p className="muted">Loading</p>
                </Band>
                <Band title="My pull requests">
                  <p className="muted">Loading</p>
                </Band>
              </div>
            )}
            {snapshot ? (
              <SprintsBand snapshot={snapshot} />
            ) : (
              <Band title="My sprints">
                <p className="muted">Loading</p>
              </Band>
            )}
          </>
        )}
        <StatsBand />
        <BudgetBand vendor="claude" />
        <BudgetBand vendor="copilot" />
        <MoreLinks />
      </div>
    </div>
  );
}
