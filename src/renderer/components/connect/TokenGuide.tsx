import { useId, useRef, useState } from 'react';
import type { TokenCheck, TokenCheckInput } from '../../../shared/ipc';
import { errorMessage } from '../../../shared/errors';
import { api, tryInvoke } from '../../api';
import { useCopied } from '../../hooks/useCopied';
import { useStore } from '../../store';
import { LinkedText } from './LinkedText';

/** GitHub fills the form in from this address. It does not promise to, so the guide says it all as well. */
const GITHUB_TOKENS_PAGE =
  'https://github.com/settings/tokens/new?scopes=repo,project,workflow,read:org&description=Shellie';

/** An Azure DevOps organization's personal access tokens page. */
const adoTokensPage = (organizationUrl: string): string =>
  `${organizationUrl.replace(/\/+$/, '')}/_usersSettings/tokens`;

const ADO_TICKS = [
  ['Work Items', 'Read & write', 'to read items and move them on'],
  ['Code', 'Read & write', 'to download, push and open pull requests'],
  ['Project and Team', 'Read', 'to list your projects'],
  ['Wiki', 'Read', "to read the team's wiki into the brain"],
  ['Build', 'Read', 'for the bot that repairs builds'],
];
const GITHUB_TICKS = [
  ['repo', '', 'to read issues, download, push and open pull requests'],
  ['project', '', 'to move issues on a board'],
  ['read:org', '', 'to list your organizations'],
  ['workflow', '', 'only when tasks change workflow files'],
];

function Ticks({ rows }: { rows: string[][] }) {
  return (
    <table className="token-ticks" aria-label="What to tick">
      <tbody>
        {rows.map((r) => (
          <tr key={r[0]}>
            <td>{r[0]}</td>
            <td>{r[1]}</td>
            <td className="muted">{r[2]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const MARK = { ok: '✓', 'read-only-checked': '✓', missing: '✗', unknown: '?' };

/** A line the person should read before the token is used. */
const isDoubt = (l: TokenCheck['lines'][number]): boolean =>
  l.state === 'missing' || l.state === 'unknown';

/** What a check found: who the token is, then a line per permission. */
function Lines({ found }: { found: TokenCheck }) {
  return (
    <ul className="token-lines small" data-testid="token-lines">
      {found.user && (
        <li>
          <span className="conn-status-ok">✓</span> Signed in as {found.user}
        </li>
      )}
      {found.lines.map((l) => (
        <li key={l.permission}>
          <span
            className={
              l.state === 'missing'
                ? 'conn-status-bad'
                : l.state === 'unknown'
                  ? 'muted'
                  : 'conn-status-ok'
            }
          >
            {MARK[l.state]}
          </span>{' '}
          {l.permission}
          {l.say && `: ${l.say}`}
        </li>
      ))}
    </ul>
  );
}

type Props = {
  /** A person's first token: the steps are open. */
  first?: boolean;
  busy?: boolean;
  /** A checked token, or one the person uses anyway. */
  onToken: (pat: string) => void;
  /** The text changed: what was made of the last token no longer holds. */
  onEdit?: () => void;
} & (
  | {
      host: 'azure-devops';
      /** Null until the person filled it in. */
      organizationUrl: string | null;
      /** The project the token is for; without it the check reads the organization's first. */
      project?: string;
    }
  | { host: 'github'; owner?: string }
);

/**
 * How to make a personal access token, step by step, and the field for it. Check says what the token can do before
 * anything is saved. The token is never shown back.
 */
export function TokenGuide(p: Props) {
  const { first = false, busy = false, onToken, onEdit } = p;
  const id = useId();
  const notify = useStore((s) => s.notify);
  const { copied, copy } = useCopied();
  const [pat, setPat] = useState('');
  const [found, setFound] = useState<TokenCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const latest = useRef(0);

  const ado = p.host === 'azure-devops';
  const organizationUrl = ado ? p.organizationUrl : null;
  const page = ado
    ? organizationUrl && adoTokensPage(organizationUrl)
    : GITHUB_TOKENS_PAGE;
  const organization = organizationUrl
    ?.replace(/^https?:\/\/(dev\.azure\.com\/)?/i, '')
    .split(/[/.]/)[0];

  const run = async () => {
    const token = pat.trim();
    const input: TokenCheckInput | null = !ado
      ? { host: 'github', pat: token, ...(p.owner && { owner: p.owner }) }
      : organizationUrl
        ? {
            host: 'azure-devops',
            organizationUrl,
            pat: token,
            ...(p.project && { project: p.project }),
          }
        : null;
    if (!token || !input) return;
    const n = ++latest.current;
    setChecking(true);
    setFound(null);
    setError(null);
    try {
      const r = await api().invoke('token:check', input);
      if (n !== latest.current) return;
      setFound(r);
      setError(r.problem);
      if (r.ok && !r.lines.some(isDoubt)) onToken(token);
    } catch (e) {
      if (n === latest.current)
        setError(errorMessage(e).split(token).join('***'));
    } finally {
      if (n === latest.current) setChecking(false);
    }
  };

  const doubts =
    found !== null &&
    found.problem === null &&
    (!found.ok || found.lines.some(isDoubt));

  return (
    <div className="token-guide connect-wide">
      <details open={first} role="group">
        <summary>
          {ado
            ? `Make a token for ${organization ?? 'your organization'}`
            : 'Make a token on GitHub'}
          <span className="small muted">about 2 minutes</span>
        </summary>
        {ado && !organizationUrl && (
          <p className="connect-warn small">Fill in the organization first.</p>
        )}
        <ol>
          <li>
            Open the tokens page{' '}
            <button
              type="button"
              className="btn btn-sm"
              disabled={!page}
              onClick={() =>
                page &&
                void tryInvoke(
                  () => api().invoke('shell:openExternal', page),
                  notify,
                )
              }
            >
              {ado ? 'Open Azure DevOps' : 'Open GitHub'} &#8599;
            </button>
          </li>
          <li>
            {ado
              ? 'Choose + New Token. Fill in:'
              : 'It must be a classic token. Fill in:'}
            <dl className="token-fill">
              <dt>{ado ? 'Name' : 'Note'}</dt>
              <dd>
                Shellie{' '}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void copy('Shellie')}
                >
                  {copied === null ? 'Copy' : 'Copied'}
                </button>
              </dd>
              {ado && (
                <>
                  <dt>Organization</dt>
                  <dd>
                    {organization ?? 'your organization'}
                    <span className="muted">
                      , not &quot;All accessible organizations&quot;
                    </span>
                  </dd>
                </>
              )}
              <dt>Expiration</dt>
              <dd>the latest date your company allows</dd>
            </dl>
          </li>
          <li>
            Tick these, and nothing else:
            <Ticks rows={ado ? ADO_TICKS : GITHUB_TICKS} />
          </li>
          <li>
            {ado
              ? 'Choose Create and copy the token. Azure DevOps shows it only once.'
              : 'Choose Generate token and copy it. GitHub shows it only once.'}
          </li>
        </ol>
      </details>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label htmlFor={id} className="muted">
          Personal access token
        </label>
        <div className="connect-field">
          <input
            id={id}
            className="field mono"
            type="password"
            autoComplete="off"
            value={pat}
            onChange={(e) => {
              latest.current++;
              setPat(e.target.value);
              setFound(null);
              setError(null);
              setChecking(false);
              onEdit?.();
            }}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={
              busy || checking || !pat.trim() || (ado && !organizationUrl)
            }
          >
            Check
          </button>
        </div>
      </form>
      {error && (
        <p className="connect-error" role="alert">
          <LinkedText text={error} />
        </p>
      )}
      {found && found.problem === null && <Lines found={found} />}
      {doubts && (
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => onToken(pat.trim())}
        >
          Use it anyway
        </button>
      )}
    </div>
  );
}
