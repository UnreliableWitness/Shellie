import type { ReactNode } from 'react';
import { api, tryInvoke } from '../../api';
import { useStore } from '../../store';

/** The scopes a Shellie connection to Azure DevOps needs. */
export const ADO_SCOPES = [
  'Work Items (Read & write)',
  'Code (Read & write)',
  'Project and Team (Read)',
  'Wiki (Read)',
];

/** An Azure DevOps organization's personal access tokens page. */
export const adoTokensPage = (organizationUrl: string): string =>
  `${organizationUrl.replace(/\/+$/, '')}/_usersSettings/tokens`;

/**
 * The field for an Azure DevOps personal access token, as the connect screens ask for it: the token (never shown
 * back), the scopes it needs with Copy, and the organization's tokens page when it is known. `action`: the button
 * beside the field.
 */
export function AdoTokenField({
  id,
  value,
  onChange,
  tokensUrl,
  action,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  tokensUrl: string | null;
  action?: ReactNode;
}) {
  const notify = useStore((s) => s.notify);
  const copyScopes = () =>
    void navigator.clipboard
      .writeText(ADO_SCOPES.join(', '))
      .catch(() => notify('error', 'Could not copy to the clipboard.'));
  const openTokens = (e: React.MouseEvent) => {
    e.preventDefault();
    if (tokensUrl)
      void tryInvoke(
        () => api().invoke('shell:openExternal', tokensUrl),
        notify,
      );
  };
  return (
    <>
      <label htmlFor={id} className="muted">
        Personal access token
      </label>
      <div>
        <div className="connect-field">
          <input
            id={id}
            className="field mono"
            type="password"
            autoComplete="off"
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          {action}
        </div>
        <p className="small muted" data-testid="connect-scopes">
          Needs the scopes{' '}
          {ADO_SCOPES.map((s, i) => (
            <span key={s}>
              <strong>{s}</strong>
              {i < ADO_SCOPES.length - 1 ? ', ' : '. '}
            </span>
          ))}
          <button type="button" className="link" onClick={copyScopes}>
            Copy
          </button>
          {tokensUrl && (
            <>
              {' '}
              &middot;{' '}
              <a href={tokensUrl} className="link" onClick={openTokens}>
                Open the tokens page &#8599;
              </a>
            </>
          )}
        </p>
        <p className="small muted">Wiki (Read) is only needed for a brain.</p>
      </div>
    </>
  );
}
