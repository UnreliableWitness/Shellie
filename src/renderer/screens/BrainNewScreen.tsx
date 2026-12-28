import { useEffect, useState } from 'react';
import type { Brain } from '../../shared/brain';
import { saveSettings, tryInvoke } from '../api';
import { PageHeader, StepStrip } from '../components/ui';
import { useActiveBrainsLoaded } from '../hooks/useBrains';
import { nextStep, stepsFrom } from '../onboardingState';
import { useStore } from '../store';
import { track } from '../telemetry';
import { JoinCard } from '../components/brain/JoinCard';
import { JoinSharedBrain } from '../components/brain/join/JoinChoice';
import { CreateBrainForm } from './settings/BrainsSection';

/**
 * The one page that makes a brain. In the first start it is step 4, with the step strip and Back / Skip for now; from
 * Settings and elsewhere (`from: 'settings'`) it stands on its own and ends on the new brain's Project tab. A team's
 * brain is offered above the form, and a link button switches to joining one instead (`way: 'join'` opens on that).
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
  const notify = useStore((s) => s.notify);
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

  /** The next unfinished step's page, counting `made` as brains that exist; a repository goes to the first one's project. */
  const goOn = (made: readonly Brain[] = brains) =>
    go(
      nextStep(
        stepsFrom({ ...useStore.getState(), brains: made }),
        'brain',
        made[0]?.connectionId,
      ),
    );

  // A brain made elsewhere (or before) already finishes this step.
  const hasBrain = first && loaded && brains.length > 0;
  useEffect(() => {
    if (hasBrain) goOn();
    // goOn reads the store when it runs; only a brain appearing matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasBrain]);

  const goBack = () => {
    if (first) track('onboarding.step', { step: 'brain', outcome: 'back' });
    back();
  };

  const skip = async () => {
    const saved = await tryInvoke(
      () =>
        saveSettings((f) => ({
          onboarding: { ...f.onboarding, brain: 'none' },
        })),
      notify,
    );
    if (!saved) return;
    track('onboarding.step', { step: 'brain', outcome: 'skipped' });
    goOn();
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
      <PageHeader title="A brain for your project" />
      <div className="page-body add-repo">
        <p className="muted">
          {
            "Drop documents or point it at the project's wiki; your agent writes them up as pages, and every task of the project can read them."
          }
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
        {(joining ? connections : connection ? [connection] : []).map((c) => (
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
        {connection && loaded && !hasBrain && (
          <div hidden={joining}>
            <CreateBrainForm
              key={connection.id}
              connection={connection}
              onCreated={created}
            />
          </div>
        )}
        {!joining && connection && (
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
          {first && (
            <button type="button" className="link" onClick={() => void skip()}>
              Skip for now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
