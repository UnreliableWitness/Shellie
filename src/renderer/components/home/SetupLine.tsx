import { summarize } from '../../../shared/setup';
import { saveSettings, tryInvoke } from '../../api';
import { useStore } from '../../store';
import { fixText } from '../setup/setupWords';
import { useSetup } from '../setup/useSetup';

/** How many dismissed sets of failing checks are remembered; the oldest goes first. */
const KEEP_DISMISSED = 10;

/** Home's quiet line while a needed check fails; Dismiss hides it until a different set of checks fails. */
export function SetupLine() {
  const settings = useStore((s) => s.settings);
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const { report } = useSetup({ run: false });
  if (!report || !settings) return null;
  const summary = summarize(report);
  if (summary.kind !== 'fix') return null;
  const key = [...summary.ids].sort().join(',');
  if (settings.onboarding.setupDismissed.includes(key)) return null;

  const dismiss = () =>
    void tryInvoke(
      () =>
        saveSettings((f) => ({
          onboarding: {
            ...f.onboarding,
            setupDismissed: [...f.onboarding.setupDismissed, key].slice(
              -KEEP_DISMISSED,
            ),
          },
        })),
      notify,
    );

  return (
    <section aria-label="This computer" className="setup-home-line">
      <span className="grow">{fixText(report, summary.ids, true)}</span>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => go({ kind: 'computer', from: 'home' })}
      >
        Fix
      </button>
      <button type="button" className="link" onClick={dismiss}>
        Dismiss
      </button>
    </section>
  );
}
