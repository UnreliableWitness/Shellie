import { useState } from 'react';
import { agentsCheckedPatch } from '../agentsPretick';
import { api, saveSettings, tryInvoke } from '../api';
import { SetupList } from '../components/setup/SetupList';
import { ProjectsHere } from '../components/setup/ProjectsHere';
import { useSetup } from '../components/setup/useSetup';
import { PageHeader, StepStrip } from '../components/ui';
import { useActiveBrains } from '../hooks/useBrains';
import { nextStep, stepsFrom } from '../onboardingState';
import { useStore } from '../store';
import { track } from '../telemetry';

/** First-run step 1 (and Home's Fix): what this computer has and lacks, with Back / Continue. */
export function ComputerScreen() {
  const screen = useStore((s) => s.screen);
  const go = useStore((s) => s.go);
  const back = useStore((s) => s.back);
  const notify = useStore((s) => s.notify);
  const brains = useActiveBrains();
  const steps = stepsFrom({
    settings: useStore((s) => s.settings),
    connections: useStore((s) => s.connections),
    repos: useStore((s) => s.repos),
    brains,
  });
  const { report, checking, again } = useSetup({ run: true });
  const [continuing, setContinuing] = useState(false);
  // One primary button on the page: Set up everything while it shows, else Continue.
  const [everything, setEverything] = useState(false);
  const onboarding =
    screen.kind === 'computer' && screen.from === 'get-started';

  const goBack = () => {
    if (onboarding)
      track('onboarding.step', { step: 'agents', outcome: 'back' });
    back();
  };

  /** Marks the step done, as the Agents page's first open does, then the next unfinished step (or Home). */
  const proceed = async () => {
    setContinuing(true);
    const [s, d] = await Promise.all([
      tryInvoke(() => api().invoke('settings:get'), notify),
      tryInvoke(() => api().invoke('agents:detect', false), notify),
    ]);
    const patch = s && agentsCheckedPatch(s, d);
    if (patch) await tryInvoke(() => saveSettings(patch), notify);
    setContinuing(false);
    // From a brain job's fix: back to the brain, where the job can be asked for again.
    if (screen.kind === 'computer' && screen.from === 'job') return back();
    if (!onboarding) return go({ kind: 'home' });
    track('onboarding.step', { step: 'agents', outcome: 'continued' });
    go(nextStep(stepsFrom({ ...useStore.getState(), brains }), 'agents'));
  };

  return (
    <div className="page">
      {onboarding && <StepStrip current="agents" steps={steps} />}
      <PageHeader title="This computer" />
      <div className="page-body add-repo computer-page">
        <SetupList
          report={report}
          checking={checking}
          onAgain={again}
          onSetUpEverything={setEverything}
        />
        {/* The first start has no project yet. */}
        {!onboarding && <ProjectsHere />}
        <p className="small muted">
          Which agents open as tabs when a task starts is up to you.{' '}
          <button
            type="button"
            className="link"
            onClick={() =>
              go({
                kind: 'agents',
                from: onboarding ? 'get-started' : 'settings',
              })
            }
          >
            Choose the tabs a new task opens
          </button>
        </p>
        <div className="add-repo-actions">
          <button type="button" className="btn" onClick={goBack}>
            Back
          </button>
          <span className="grow" />
          <button
            type="button"
            className={everything ? 'btn' : 'btn btn-primary'}
            disabled={continuing}
            onClick={() => void proceed()}
          >
            {continuing ? 'Checking…' : 'Continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
