import { useEffect, useState, type ReactNode } from 'react';
import { PAGE_FIELD, type OverrideKey } from '../../../../shared/repoConfig';
import { SettingValue } from '../../../components/brain/project/SettingValue';
import type { RepoSettings } from './useRepoSettings';

/**
 * A `.shellie.yml` setting's control. When the value comes from the repository's page in the project it is read-only
 * here, with the way to its card; "Change on this computer" opens the control, whose first change is this computer's
 * own value, as for a value from the file.
 */
export function PageField({
  settings,
  k,
  children,
}: {
  settings: RepoSettings;
  k: OverrideKey;
  children: ReactNode;
}) {
  const [own, setOwn] = useState(false);
  const source = settings.sources?.[k];
  // Once it is this computer's own, a Reset goes back to reading the project's.
  useEffect(() => {
    if (source === 'override') setOwn(false);
  }, [source]);
  const { config } = settings;
  if (!config || source !== 'page' || own) return <>{children}</>;
  const command = k === 'setup' || k === 'run' || k === 'apm';
  return (
    <div className="settings-page-value">
      <SettingValue
        k={PAGE_FIELD[k]}
        value={config[k] === 'auto' ? null : config[k]}
      />
      {command && settings.commandsWait && (
        <div className="small text-warn">
          The project&rsquo;s commands wait for someone to accept them on this
          computer. Review them in the Project view.
        </div>
      )}
      <div className="actions actions-start">
        {settings.openCard && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={settings.openCard}
          >
            Edit in the Project view
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setOwn(true)}
        >
          Change on this computer
        </button>
      </div>
    </div>
  );
}
