import { useEffect, useState } from 'react';
import type { Brain } from '../../shared/brain';
import { PageHeader, StepStrip } from '../components/ui';
import { useActiveBrainsLoaded } from '../hooks/useBrains';
import { useTeamBrainSearch } from '../hooks/useTeamBrains';
import { nextStep, stepsFrom } from '../onboardingState';
import { useStore } from '../store';
import { track } from '../telemetry';
import { BrainStart } from '../components/brain/BrainStart';
import { JoinCard } from '../components/brain/JoinCard';
import { JoinSharedBrain } from '../components/brain/join/JoinChoice';
import { CreateBrainForm } from './settings/BrainsSection';

/** How long Create waits at most for the search for a team's brain. */
const LOOK_AT_MOST_MS = 8000;

/** True this long after `key` last changed. */
function useLately(key: string | undefined, ms: number): boolean {
  const [past, setPast] = useState<string | undefined | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setPast(key), ms);
    return () => clearTimeout(t);
  }, [key, ms]);
  return past !== key;
}

/**
 * The one page that makes a brain. In the first start it is step 3: one question and one button (`BrainStart`), with the
 * step strip and no way to skip, as a project always gets a brain. A team's brain is the way on there, and a new one a
 * link away. From Settings and elsewhere (`from: 'settings'`) the page stands on its own with the whole form, the team's
 * brain above it, and ends on the new brain's Project tab. A link button switches to joining one instead (`way: 'join'`
 * opens on that).
 */
export function BrainNewScreen({
  from = 'get-started',
  way,
  connectionId: firstConnectionId,
}: {
  from?: 'get-started' | 'settings';
  way?: 'join';
  connectionId?: string;
}) {
  const first = from === 'get-started';
  // The join screens keep the first start going only when told so.
  const joinFrom = first ? 'get-started' : undefined;
  const go = useStore((s) => s.go);
  const back = useStore((s) => s.back);
  const connections = useStore((s) => s.connections);
  const { brains, loaded } = useActiveBrainsLoaded();
  const steps = stepsFrom({
    settings: useStore((s) => s.settings),
    connections,
    repos: useStore((s) => s.repos),
    brains,
    tasks: useStore((s) => s.tasks),
  });
  const [connectionId, setConnectionId] = useState<string | null>(
    firstConnectionId ?? null,
  );
  const [joining, setJoining] = useState(way === 'join');
  const connection =
    connections.find((c) => c.id === connectionId) ?? connections[0];
  // In the first start a team's brain comes before a new one, until a new one is asked for or something is typed.
  const [anew, setAnew] = useState(firstConnectionId !== undefined);
  const team = useTeamBrainSearch(first && connection ? [connection.id] : []);
  const lately = useLately(connection?.id, LOOK_AT_MOST_MS);
  // From the press of Create on, this page is about that one brain: no other project, no join.
  const [making, setMaking] = useState(false);
  const offerFirst = first && team.offers.length > 0 && !anew && !making;

  /** The next unfinished step's page, counting `made` as brains that exist; a repository goes to the first one's project. */
  const goOn = (made: readonly Brain[] = brains) =>
    go(
      nextStep(
        stepsFrom({ ...useStore.getState(), brains: made }),
        'brain',
        made[0]?.connectionId,
      ),
    );

  // A brain made before the page opened already finishes this step. One that comes later is the one made here, and
  // what was given may still have to go into it.
  const [hadBrain, setHadBrain] = useState<boolean | null>(null);
  useEffect(() => {
    if (!first || !loaded || hadBrain !== null) return;
    setHadBrain(brains.length > 0);
    if (brains.length > 0) goOn();
    // goOn reads the store when it runs; only the first list matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, loaded, hadBrain]);

  const goBack = () => {
    if (first) track('onboarding.step', { step: 'brain', outcome: 'back' });
    back();
  };

  const created = (brain: Brain) => {
    if (!first)
      return go({ kind: 'brain', brainId: brain.id, focus: 'project' });
    track('onboarding.step', { step: 'brain', outcome: 'continued' });
    goOn([brain]);
  };

  return (
    <div className="page">
      {first && <StepStrip current="brain" steps={steps} />}
      <PageHeader
        title={
          first && connection && !joining
            ? `The brain of ${connection.project}`
            : 'A brain for your project'
        }
      />
      <div className="page-body add-repo">
        <p className="muted">
          {first
            ? 'Every task reads it, and every finished task adds to it.'
            : "Drop documents or point it at the project's wiki; your agent writes them up as pages, and every task of the project can read them."}
        </p>
        {!joining && connections.length > 1 && connection && (
          <>
            <label htmlFor="brain-new-project" className="muted">
              Create it for
            </label>
            <select
              id="brain-new-project"
              className="field"
              value={connection.id}
              disabled={making}
              onChange={(e) => setConnectionId(e.target.value)}
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {`${c.name} / ${c.project}`}
                </option>
              ))}
            </select>
          </>
        )}
        {/* The create way offers the chosen project's team brain, the join way every project's. */}
        {(making
          ? []
          : joining
            ? connections
            : connection
              ? [connection]
              : []
        ).map((c) => (
          <JoinCard
            key={c.id}
            connectionId={c.id}
            project={c.project}
            from={joinFrom}
          />
        ))}
        {joining && (
          <>
            <JoinSharedBrain from={joinFrom} />
            <button
              type="button"
              className="link"
              onClick={() => setJoining(false)}
            >
              Create a new one instead
            </button>
          </>
        )}
        {!joining && !connection && (
          <>
            <p className="muted">Connect a project first.</p>
            <div className="row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => go({ kind: 'connect', from })}
              >
                Connect
              </button>
            </div>
          </>
        )}
        {/* Kept mounted while joining, so what was typed is there when the person comes back. */}
        {connection && loaded && !(first && hadBrain) && (
          <div hidden={joining || offerFirst}>
            {first ? (
              <BrainStart
                connection={connection}
                onDone={created}
                onTouched={() => setAnew(true)}
                onMaking={setMaking}
                wait={
                  team.looking && lately
                    ? 'Looking for a brain your team already has…'
                    : null
                }
              />
            ) : (
              <CreateBrainForm
                key={connection.id}
                connection={connection}
                onCreated={created}
              />
            )}
          </div>
        )}
        {!joining && offerFirst && (
          <button type="button" className="link" onClick={() => setAnew(true)}>
            Create a new one instead
          </button>
        )}
        {!joining && !making && connection && (
          <button
            type="button"
            className="link"
            onClick={() => setJoining(true)}
          >
            Join an existing brain…
          </button>
        )}
        <div className="add-repo-actions">
          <button type="button" className="btn" onClick={goBack}>
            Back
          </button>
        </div>
      </div>
    </div>
  );
}
