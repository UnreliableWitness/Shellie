import { useEffect, useId, useState } from 'react';
import type { ConfluenceWiki } from '../../../../shared/brain';
import { siteHost } from '../../../../shared/brainWiki';
import { errorMessage } from '../../../../shared/errors';
import { api } from '../../../api';
import { Failed } from '../../ui/LoadState';
import { ConnectSite, type ConfluenceSite } from './ConnectSite';
import { SearchList } from './SearchList';

type Asked<T> = { value: T | null; error: string | null };

/** Asks main again whenever `key` changes; null asks nothing. An answer to an earlier key is dropped. */
function useAsked<T>(key: string | null, ask: () => Promise<T>): Asked<T> {
  const [got, setGot] = useState<(Asked<T> & { key: string }) | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    ask().then(
      (value) => live && setGot({ key, value, error: null }),
      (e) => live && setGot({ key, value: null, error: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
    // `ask` is what `key` says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return got && got.key === key ? got : { value: null, error: null };
}

const WHOLE = 'whole';

/** Which part of Confluence a brain follows: a site this computer is signed in to, a space, all of it or one page. */
export function ConfluencePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: ConfluenceWiki | null;
  onChange: (choice: ConfluenceWiki | null) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [tries, setTries] = useState(0);
  const [pageTries, setPageTries] = useState(0);
  const sites = useAsked(`${tries}`, () => api().invoke('confluence:sites'));
  const [picked, setPicked] = useState<string | null>(null);
  /** The sign-in form: for another site, or for a new token of the one shown. */
  const [connecting, setConnecting] = useState<'another' | 'token' | null>(
    null,
  );
  const site =
    sites.value?.find((s) => s.siteUrl === picked) ?? sites.value?.[0] ?? null;
  const siteUrl = site?.siteUrl ?? null;
  const spaces = useAsked(siteUrl && `${siteUrl} ${tries}`, () =>
    api().invoke('confluence:spaces', siteUrl!),
  );
  const spaceId = value?.spaceId ?? null;
  const pages = useAsked(
    siteUrl && spaceId && `${siteUrl} ${spaceId} ${tries} ${pageTries}`,
    () => api().invoke('confluence:pages', siteUrl!, spaceId!),
  );

  const again = () => setTries((n) => n + 1);
  const chooseSite = (url: string) => {
    setPicked(url);
    if (value && value.siteUrl !== url) onChange(null);
  };
  const connected = (s: ConfluenceSite) => {
    setConnecting(null);
    chooseSite(s.siteUrl);
    again();
  };
  const failed = (what: string, why: string, retry: () => void) => (
    <div>
      <Failed what={what} note={why} onRetry={retry} />
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => setConnecting('token')}
      >
        Enter a new token
      </button>
    </div>
  );

  if (sites.error)
    return (
      <Failed
        what="The Confluence sites could not be read."
        note={sites.error}
        onRetry={again}
      />
    );
  if (!sites.value)
    return <div className="small muted">Looking for Confluence…</div>;
  if (!site || connecting)
    return (
      <ConnectSite
        site={connecting === 'token' && site ? site : undefined}
        onConnected={connected}
        onCancel={site ? () => setConnecting(null) : undefined}
      />
    );
  return (
    <div className="wiki-picker">
      <label htmlFor={`${id}-site`}>Site</label>
      <div className="row">
        <select
          id={`${id}-site`}
          className="field grow"
          value={site.siteUrl}
          disabled={disabled}
          onChange={(e) => chooseSite(e.target.value)}
        >
          {sites.value.map((s) => (
            <option key={s.siteUrl} value={s.siteUrl}>
              {siteHost(s.siteUrl)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={disabled}
          onClick={() => setConnecting('another')}
        >
          Connect another site
        </button>
      </div>
      {spaces.error ? (
        failed('The spaces could not be read.', spaces.error, again)
      ) : !spaces.value ? (
        <div className="small muted">Loading spaces…</div>
      ) : (
        <SearchList
          key={site.siteUrl}
          label="Space"
          listLabel="Spaces"
          placeholder="Search spaces"
          items={spaces.value.map((s) => ({
            id: s.id,
            label: s.name,
            // A person's own space has a long number for a key.
            detail: s.key.startsWith('~') ? undefined : s.key,
          }))}
          value={spaceId}
          disabled={disabled}
          onChange={(chosen) => {
            const s = spaces.value?.find((x) => x.id === chosen);
            if (s)
              onChange({
                kind: 'confluence',
                siteUrl: site.siteUrl,
                spaceId: s.id,
                spaceKey: s.key,
                spaceName: s.name,
                rootPageId: null,
                rootTitle: null,
              });
          }}
        />
      )}
      {!value ? null : pages.error ? (
        failed('The pages could not be read.', pages.error, () =>
          setPageTries((n) => n + 1),
        )
      ) : !pages.value ? (
        <div className="small muted">Loading pages…</div>
      ) : (
        <SearchList
          key={`${site.siteUrl} ${value.spaceId}`}
          label="Start at"
          listLabel="Pages"
          placeholder="Search pages"
          first={{ id: WHOLE, label: 'Whole space' }}
          items={pages.value.map((p) => ({
            id: p.id,
            label: p.title,
            depth: p.depth,
          }))}
          value={value.rootPageId ?? WHOLE}
          disabled={disabled}
          onChange={(chosen) => {
            const p = pages.value?.find((x) => x.id === chosen);
            onChange({
              ...value,
              rootPageId: p?.id ?? null,
              rootTitle: p?.title ?? null,
            });
          }}
        />
      )}
    </div>
  );
}
