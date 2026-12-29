import { useState } from 'react';
import { runningReady, type BrainView } from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import { NOT_OURS, type ServicesView } from '../../../shared/running';
import { andList, plural } from '../../../shared/text';
import { api } from '../../api';
import { useProjectRead } from '../../components/brain/project/useProjectRead';
import { HelpTip } from '../../components/ui';
import { Failed } from '../../components/ui/LoadState';
import { track } from '../../telemetry';

/**
 * The services that run, each with the repository its code comes from: all of them said in one go. What Shellie would
 * say is picked already, and is only kept once a person saves it. Nothing while no service is known.
 */
export function ServiceRepositories({ brain }: { brain: BrainView }) {
  const ready = runningReady(brain);
  const { value, reload } = useProjectRead<ServicesView | null>(
    async () => (ready ? api().invoke('brain:services:list', brain.id) : null),
    { brainId: brain.id },
    [brain.id, ready],
  );
  /** What the person picked, by page; the rest is as it was said or suggested. */
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!value?.services.length) return null;
  const { services, repositories } = value;
  const shown = (s: (typeof services)[number]) =>
    picked[s.page] ?? s.answer ?? s.suggestion ?? '';
  const toSave = Object.fromEntries(
    services
      .map((s) => [s.page, shown(s), s.answer] as const)
      .filter(([, now, was]) => now !== '' && now !== was)
      .map(([page, now]) => [page, now]),
  );
  const count = Object.keys(toSave).length;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api().invoke('brain:services:answer', brain.id, toSave);
      track('settings.brain', { action: 'azure-services' });
      setPicked({});
      reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="brain-azure brain-azure-services small"
      aria-label="Services and their code"
    >
      <div className="brain-azure-head">
        Services and their code{' '}
        <HelpTip label="Services and their code">
          <p>
            A service is something of the project that runs and logs to
            Application Insights. Azure does not say which repository its code
            is in, so a person does.
          </p>
          <p>
            Shellie picks a repository when its name fits. It is only kept once
            you save.
          </p>
        </HelpTip>
      </div>
      <ul className="brain-azure-envs">
        {services.map((s) => (
          <li key={s.page} className="brain-azure-env">
            <div className="grow">
              <strong>{s.name}</strong>
              <span className="muted">
                {andList(s.environments)}
                {s.answer === null &&
                  (s.suggestion !== null && shown(s) === s.suggestion
                    ? ' · suggested by its name'
                    : ' · not known yet')}
              </span>
            </div>
            <select
              className="field"
              aria-label={`Repository of ${s.name}`}
              value={shown(s)}
              disabled={busy || brain.archived}
              onChange={(e) =>
                setPicked((p) => ({ ...p, [s.page]: e.target.value }))
              }
            >
              {s.answer === null && <option value="">Not known</option>}
              {repositories.map((r) => (
                <option key={r.page} value={r.page}>
                  {r.name}
                </option>
              ))}
              <option value={NOT_OURS}>Not ours</option>
            </select>
          </li>
        ))}
      </ul>
      {repositories.length === 0 && (
        <div className="muted">
          The brain knows no repositories yet. Add them on its Project page.
        </div>
      )}
      {error && (
        <Failed what="The answers could not be saved." details={error} />
      )}
      {!brain.archived && (
        <div className="actions actions-start">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || count === 0}
            onClick={() => void save()}
          >
            {count === 0 ? 'Save' : `Save ${plural(count, 'answer')}`}
          </button>
        </div>
      )}
    </section>
  );
}
