import { useActiveBrainsLoaded } from '../../hooks/useBrains';
import { useOnboardingSteps } from '../../hooks/useOnboardingSteps';
import { dismissOnboarding, StepCards } from '../../screens/GetStartedScreen';
import { useStore } from '../../store';

/** Whether first-run steps are left and not put away; null until that is known. */
export function useGetStarted(): boolean | null {
  const settings = useStore((s) => s.settings);
  const { loaded } = useActiveBrainsLoaded();
  const { steps } = useOnboardingSteps();
  // Before the brains are in, the brain step would read as todo and flash the band.
  if (settings && settings.onboarding.dismissedAt !== null) return false;
  if (!settings || !loaded) return null;
  return steps.current !== null;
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
