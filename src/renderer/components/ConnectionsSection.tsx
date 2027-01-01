import { openAddProject } from '../openAddProject';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../shared/errors';
import type { Connection } from '../../shared/types';
import { api } from '../api';
import { statusText } from '../connectionStatus';
import { useStore } from '../store';
import { FixSignIn } from './connect/FixSignIn';
import { LinkedText } from './connect/LinkedText';
import { useGithubForm } from './connect/useGithubForm';
import { connectionSection } from './GitAuthNotice';
import { SettingRow, SettingsCategory } from './settings/SettingRow';

/** `contoso` for `https://dev.azure.com/contoso` or `https://contoso.visualstudio.com`. */
export function organizationName(organizationUrl: string): string {
  try {
    const url = new URL(organizationUrl);
    return url.hostname.endsWith('.visualstudio.com')
      ? url.hostname.split('.')[0]
      : (url.pathname.split('/').filter(Boolean)[0] ?? organizationUrl);
  } catch {
    return organizationUrl;
  }
}

/** Where a project's work items are, in words: `GitHub · acme`, `Azure DevOps · contoso`. */
const accountOf = (c: Connection): string =>
  c.provider === 'github'
    ? `GitHub · ${c.github?.owner ?? organizationName(c.organizationUrl)}`
    : `Azure DevOps · ${organizationName(c.organizationUrl)}`;

/** One project: its name opens its settings; when it does not work the line says why, with the button that helps. */
function ProjectRow({ connection: c }: { connection: Connection }) {
  const go = useStore((s) => s.go);
  // Opened from a sign-in failure elsewhere ("Update token"): this project's sign-in starts open.
  const asked = useStore(
    (s) =>
      s.screen.kind === 'settings' &&
      s.screen.section === connectionSection(c.id),
  );
  const status = statusText(c);
  const [fixing, setFixing] = useGithubForm(`fix:${c.id}`);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (asked) setFixing(true);
    // Once, when the page opens at it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  // connections:changed is broadcast by the handler and refreshes the store.
  const again = async () => {
    setBusy(true);
    setError(null);
    try {
      await api().invoke('connections:verify', c.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="list-row" id={connectionSection(c.id)}>
      <div className="grow">
        <button
          type="button"
          className="link"
          style={{ fontWeight: 600 }}
          onClick={() =>
            go({ kind: 'settings', scope: 'project', connectionId: c.id })
          }
        >
          {c.project}
        </button>
        <span className="small muted">{accountOf(c)}</span>
        <span className={status.ok ? 'conn-status-ok' : 'conn-status-bad'}>
          {status.text}
        </span>
        {said && (
          <span className="small" role="status">
            {said}
          </span>
        )}
        {error && (
          <span className="small conn-status-bad" role="alert">
            <LinkedText text={error} />
          </span>
        )}
      </div>
      {!fixing && c.status === 'unauthorized' && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setSaid(null);
            setFixing(true);
          }}
        >
          Fix sign-in
        </button>
      )}
      {(c.status === 'unreachable' || c.status === 'unknown') && (
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => void again()}
        >
          Try again
        </button>
      )}
      {fixing && (
        <div style={{ flexBasis: '100%' }}>
          <FixSignIn
            connection={c}
            onFixed={(words) => {
              setSaid(words);
              setFixing(false);
            }}
            onClose={() => setFixing(false)}
          />
        </div>
      )}
    </div>
  );
}

/** Settings › Projects: every project with its account and state, and the way to add one. */
export function ConnectionsSection() {
  const connections = useStore((s) => s.connections);
  const go = useStore((s) => s.go);
  const without = useStore((s) => s.settings?.onboarding?.tracker === 'none');
  return (
    <SettingsCategory
      id="ado"
      title="Projects"
      commands={
        <button
          type="button"
          className="btn"
          onClick={() => openAddProject('settings')}
        >
          Add project
        </button>
      }
    >
      <SettingRow
        id="user-conn-ado"
        category="Projects"
        title="Your projects"
        description="Each one is a project on GitHub or Azure DevOps, with a brain of its own."
        keywords={[
          'Azure DevOps',
          'GitHub',
          'organization',
          'repository',
          'personal access token',
          'PAT',
          'Fix sign-in',
          'Update token',
          'Add project',
          'Connections',
          'Work item tracker',
          'No tracker',
        ]}
      >
        <div className="list">
          {connections.length === 0 && (
            <div className="empty">
              {without
                ? 'You work without a project. Tasks start blank on a branch.'
                : 'No projects yet'}
            </div>
          )}
          {connections.map((c) => (
            <ProjectRow key={c.id} connection={c} />
          ))}
        </div>
      </SettingRow>
    </SettingsCategory>
  );
}
