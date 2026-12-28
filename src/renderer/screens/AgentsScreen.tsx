import { CodingAgents } from '../components/agents/CodingAgents';
import { PageHeader, StepStrip } from '../components/ui';
import { useActiveBrains } from '../hooks/useBrains';
import { nextStep, stepsFrom } from '../onboardingState';
import { useStore } from '../store';
import { track } from '../telemetry';

/** First-run step 1's second page: the coding agents, with the step strip and Back / Continue. */
export function AgentsScreen() {
  const go = useStore((s) => s.go);
  const back = useStore((s) => s.back);
  const brains = useActiveBrains();
  const steps = stepsFrom({
    settings: useStore((s) => s.settings),
    connections: useStore((s) => s.connections),
    repos: useStore((s) => s.repos),
    brains,
    tasks: useStore((s) => s.tasks),
  });

  const goBack = () => {
    track('onboarding.step', { step: 'agents', outcome: 'back' });
    back();
  };

  const proceed = () => {
    track('onboarding.step', { step: 'agents', outcome: 'continued' });
    // Agents counts as done even if the list's first save has not landed yet.
    go(nextStep(stepsFrom({ ...useStore.getState(), brains }), 'agents'));
  };

  return (
    <div className="page">
      <StepStrip current="agents" steps={steps} />
      <PageHeader title="Coding agents" />
      <div className="page-body add-repo">
        <CodingAgents />
        <div className="add-repo-actions">
          <button type="button" className="btn" onClick={goBack}>
            Back
          </button>
          <span className="grow" />
          <button type="button" className="btn btn-primary" onClick={proceed}>
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
