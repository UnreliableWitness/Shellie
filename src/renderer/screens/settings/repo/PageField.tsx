import { useEffect, useState, type ReactNode } from 'react';
import { PAGE_FIELD, type OverrideKey } from '../../../../shared/repoConfig';
import { SettingValue } from '../../../components/brain/project/SettingValue';
import type { RepoSettings } from './useRepoSettings';

/**
 * One of the eight repository settings. A project with a brain has two places to change it, and both are named: "Change
 * for everyone" (the repository's card in the brain) and "Change on this computer" (its own value, kept here). Until
 * one is chosen the value is only read, so nobody changes their own computer thinking it is the project. A value of
 * this computer shows the project's beside it. Without a brain the control is there at once.
 */
export function PageField({
  settings,
  k,
  reading,
  children,
}: {
  settings: RepoSettings;
  k: OverrideKey;
  /** What to show while the value is only read; the value itself without it. */
  reading?: ReactNode;
  children: ReactNode;
}) {
  const [own, setOwn] = useState(false);
  const source = settings.sources?.[k];
  // Once it is this computer's own, a Reset goes back to reading the project's.
  useEffect(() => {
    if (source === 'override') setOwn(false);
  }, [source]);
  const { config, openCard, project } = settings;
  const waits = settings.commandsWait.includes(k) && (
    <div className="small text-warn">
      The project&rsquo;s commands wait for someone to accept them on this
      computer. Review them in the brain.
    </div>
  );
  const forEveryone = openCard && (
    <button type="button" className="btn btn-sm" onClick={openCard}>
      Change for everyone
    </button>
  );
  if (config && source === 'override' && (project || openCard)) {
    const theirs = project?.[PAGE_FIELD[k]];
    return (
      <div className="settings-page-value">
        {children}
        {project && (
          <div className="small muted">
            {theirs === undefined ? (
              'The project does not set this.'
            ) : (
              <>
                The project says{' '}
                <SettingValue k={PAGE_FIELD[k]} value={theirs} />
              </>
            )}
          </div>
        )}
        <div className="actions actions-start">
          {theirs !== undefined && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void settings.set(k, null)}
            >
              Use the project&rsquo;s
            </button>
          )}
          {forEveryone}
        </div>
        {waits}
      </div>
    );
  }
  if (!config || own || (source !== 'page' && !openCard))
    return (
      <>
        {children}
        {waits}
      </>
    );
  return (
    <div className="settings-page-value">
      {reading ?? (
        <SettingValue
          k={PAGE_FIELD[k]}
          value={config[k] === 'auto' ? null : config[k]}
        />
      )}
      {waits}
      <div className="actions actions-start">
        {forEveryone}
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
