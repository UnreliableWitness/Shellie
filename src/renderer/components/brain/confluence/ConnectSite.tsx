import { useId, useState, type KeyboardEvent } from 'react';
import { siteHost } from '../../../../shared/brainWiki';
import { api, tryInvoke } from '../../../api';
import { useBusyCall } from '../../../hooks/useBusyCall';
import { useStore } from '../../../store';

export type ConfluenceSite = { siteUrl: string; email: string };

const TOKEN_PAGE =
  'https://id.atlassian.com/manage-profile/security/api-tokens';

/** Signs in to a Confluence site; `site`: the one that needs a new token. Not a form: it can stand inside one. */
export function ConnectSite({
  site,
  onConnected,
  onCancel,
}: {
  site?: ConfluenceSite;
  onConnected: (site: ConfluenceSite) => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const notify = useStore((s) => s.notify);
  const [address, setAddress] = useState(site ? siteHost(site.siteUrl) : '');
  const [email, setEmail] = useState(site?.email ?? '');
  const [token, setToken] = useState('');
  const { busy, error, call } = useBusyCall();
  const ready =
    busy === null && !!address.trim() && !!email.trim() && !!token.trim();

  const connect = () =>
    call('connect', async () => {
      try {
        onConnected(
          await api().invoke('confluence:connect', {
            siteUrl: address,
            email,
            token,
          }),
        );
      } finally {
        setToken('');
      }
    });
  const onEnter = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (ready) void connect();
  };

  return (
    <div className="wiki-picker" role="group" aria-label="Connect Confluence">
      <label htmlFor={`${id}-site`}>Site address</label>
      <input
        id={`${id}-site`}
        className="field"
        placeholder="your-site.atlassian.net"
        value={address}
        // A new token is for the site there: another one is connected apart.
        readOnly={!!site}
        onChange={(e) => setAddress(e.target.value)}
        onKeyDown={onEnter}
      />
      <label htmlFor={`${id}-email`}>Email</label>
      <input
        id={`${id}-email`}
        className="field"
        type="email"
        autoComplete="off"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        onKeyDown={onEnter}
      />
      <label htmlFor={`${id}-token`}>API token</label>
      <input
        id={`${id}-token`}
        className="field mono"
        type="password"
        autoComplete="off"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        onKeyDown={onEnter}
      />
      <div className="small muted">
        <button
          type="button"
          className="link"
          onClick={() =>
            void tryInvoke(
              () => api().invoke('shell:openExternal', TOKEN_PAGE),
              notify,
            )
          }
        >
          Create a token at Atlassian
        </button>{' '}
        Shellie only reads with it, and keeps it encrypted on this computer.
      </div>
      {error ? (
        <div className="conn-status-bad" role="alert">
          {error}
        </div>
      ) : null}
      <div className="row">
        <button
          type="button"
          className="btn btn-sm"
          disabled={!ready}
          onClick={() => void connect()}
        >
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        {onCancel ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy !== null}
            onClick={onCancel}
          >
            Cancel
          </button>
        ) : null}
      </div>
    </div>
  );
}
