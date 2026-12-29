import { useActiveBrainsLoaded } from '../../hooks/useBrains';
import { useFetching } from '../../hooks/useFetching';
import { stepsFrom } from '../../onboardingState';
import { dismissOnboarding, StepCards } from '../../screens/GetStartedScreen';
import { useStore } from '../../store';

/** Whether first-run steps are left and not put away; null until that is known. */
export function useGetStarted(): boolean | null {
  const settings = useStore((s) => s.settings);
  const connections = useStore((s) => s.connections);
  const repos = useStore((s) => s.repos);
  const tasks = useStore((s) => s.tasks);
  const { brains, loaded } = useActiveBrainsLoaded();
  const fetching = useFetching();
  // Before the brains are in, the brain step would read as todo and flash the band.
  if (settings && settings.onboarding.dismissedAt !== null) return false;
  if (!settings || !loaded) return null;
  return (
    stepsFrom({ settings, connections, repos, brains, tasks, fetching })
      .current !== null
  );
}

/** Home's reminder of the unfinished first-run steps, shown while there are some (`useGetStarted`). */
export function GetStartedBand() {
  const notify = useStore((s) => s.notify);
  return (
    <section aria-label="Get started" className="home-band get-started-band">
      <div className="section-head">
        <h2 className="home-band-title">Get started</h2>
        <button
          type="button"
          className="link"
          onClick={() => void dismissOnboarding(notify)}
        >
          Dismiss
        </button>
      </div>
      <StepCards band />
    </section>
  );
}
