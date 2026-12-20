import { useEffect, useId, useState } from 'react';
import type {
  JoinProject,
  JoinProjectRepository,
} from '../../../../shared/brainShare';
import type { TrackerSignIn } from '../../../../shared/ipc';
import type { FetchState, FetchStep } from '../../../../shared/projectFetch';
import type {
  ProjectFacts,
  RepositoryRole,
} from '../../../../shared/projectPages';
import { plural } from '../../../../shared/text';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { AdoTokenField, adoTokensPage } from '../../connect/AdoTokenField';
import { GithubSignInStep } from '../../connect/GithubSignInStep';
import type { Check } from '../guide/guideSteps';

/**
 * The join of a brain whose project page Shellie read (`JoinPreview.projectPage`): the project, its tracker
 * connection, the repositories to fetch and, after Set up, how each fetch goes. The only place the join screen reads
 * the page's types.
 */

type Tracker = ProjectFacts['tracker'];
type Connection = NonNullable<JoinProject['connection']>;

/** The tracker as a person reads it: "Azure DevOps: contoso / Webshop", "GitHub: acme, board 3". */
export const trackerWords = (t: Tracker): string =>
  t.kind === 'azure-devops'
    ? `Azure DevOps: ${t.organization} / ${t.project}`
    : `GitHub: ${t.owner}${t.board === null ? '' : `, board ${t.board}`}`;

const KIND_WORDS: Record<Tracker['kind'], string> = {
  'azure-devops': 'Azure DevOps',
  github: 'GitHub',
};
const TRACKER_HOST: Record<Tracker['kind'], string> = {
  'azure-devops': 'dev.azure.com',
  github: 'github.com',
};
const ROLE_WORDS: Record<RepositoryRole, string> = {
  work: 'Work',
  reference: 'Reference',
  sample: 'Sample',
};
const STEP_WORDS: Record<FetchStep, string> = {
  connecting: 'Connecting',
  receiving: 'Downloading',
  'checking-out': 'Writing the files',
};

/** The host a repository is fetched from: the first part of its identity (`dev.azure.com/…`, `github.com/…`). */
const hostOf = (r: JoinProjectRepository) => r.identity.split('/')[0];

/** A repository Shellie can fetch: not here, its page fits its form and its address can be read. */
export const fetchable = (r: JoinProjectRepository): boolean =>
  !!r.identity && !r.here && r.problems.length === 0;

/** What the person chose for the page so far. */
export type ProjectChoice = {
  /** The tracker's sign-in given on this screen. */
  signIn?: TrackerSignIn;
  /** The connection picked among several. */
  picked?: string;
  /** Fetchable repositories the person unticked. */
  leftOut: ReadonlySet<string>;
};

/** The repositories Set up fetches, and those it leaves out on this computer. */
export const choiceOf = (page: JoinProject, c: ProjectChoice) => {
  const ids = page.repositories.filter(fetchable).map((r) => r.identity);
  return {
    fetch: ids.filter((id) => !c.leftOut.has(id)),
    leaveOut: ids.filter((id) => c.leftOut.has(id)),
  };
};

/** The guide's project and connection steps for a page. */
export function projectChecks(
  page: JoinProject,
  c: ProjectChoice,
  alreadyHave: { project: string } | null,
): Check[] {
  const facts = page.facts;
  const broken = page.problems.length > 0 || !facts;
  const conn = page.connection;
  const kind = facts ? KIND_WORDS[facts.tracker.kind] : null;
  return [
    {
      id: 'project',
      title: alreadyHave
        ? `The ${alreadyHave.project} project has a brain already`
        : facts
          ? `The ${facts.name} project`
          : 'The project page',
      ...(facts && !broken ? { note: trackerWords(facts.tracker) } : {}),
      ok: !broken && !alreadyHave,
      problem: broken || !!alreadyHave,
    },
    {
      id: 'connection',
      title: kind ? `Connection to ${kind}` : 'Connection',
      ...connectionNote(conn, c.picked),
      ok:
        conn?.state === 'there' ||
        conn?.state === 'made' ||
        conn?.state === 'would-be-made' ||
        (conn?.state === 'several' &&
          conn.connections.some((x) => x.id === c.picked)),
      problem: conn?.state === 'refused',
    },
  ];
}

function connectionNote(
  conn: Connection | null,
  picked: string | undefined,
): { note?: string } {
  switch (conn?.state) {
    case 'there':
    case 'made':
      return { note: 'Already on this computer' };
    case 'would-be-made':
      return {
        note: conn.note ? `Will be added. ${conn.note}` : 'Will be added',
      };
    case 'several': {
      const name = conn.connections.find((x) => x.id === picked)?.name;
      return name ? { note: name } : {};
    }
    default:
      return {};
  }
}

/** The body of a page that does not fit its form: its problems and who can fix them. */
export function ProjectProblems({ page }: { page: JoinProject }) {
  return (
    <>
      <p>The project page in this brain does not fit its form:</p>
      <ul>
        {page.problems.map((p) => (
          <li key={`${p.field}:${p.message}`}>{p.message}</li>
        ))}
      </ul>
      <p>Ask a colleague to open the Project view and fix this page.</p>
    </>
  );
}

/**
 * The body of the connection step: a sign-in for the tracker (a token for Azure DevOps, the connect screens' GitHub
 * sign-in), a refusal as main gave it, or the pick among several connections.
 */
export function ConnectionStep({
  page,
  picked,
  busy,
  onSignIn,
  onPick,
}: {
  page: JoinProject;
  picked: string | undefined;
  busy: boolean;
  onSignIn: (s: TrackerSignIn) => void;
  onPick: (connectionId: string) => void;
}) {
  const conn = page.connection;
  const tracker = page.facts?.tracker;
  if (!conn || !tracker) return null;
  if (conn.state === 'several')
    return (
      <>
        <p>
          This computer has more than one connection to this project. Pick the
          one to use.
        </p>
        <div role="radiogroup" aria-label="Connections" className="join-picks">
          {conn.connections.map((x) => (
            <label key={x.id} className="share-folder">
              <input
                type="radio"
                name="join-connection"
                checked={picked === x.id}
                onChange={() => onPick(x.id)}
              />
              <span>{x.name}</span>
            </label>
          ))}
        </div>
      </>
    );
  if (conn.state !== 'needs-sign-in' && conn.state !== 'refused') return null;
  return (
    <>
      {conn.state === 'refused' ? (
        <p role="alert" className="conn-status-bad">
          {conn.message}
        </p>
      ) : (
        <p>
          {tracker.kind === 'github'
            ? `Sign in to GitHub for ${conn.where} to add the project.`
            : `Shellie needs a token for ${conn.where} to add the project.`}
        </p>
      )}
      {tracker.kind === 'github' ? (
        <GithubSignInStep error={null} onSignedIn={onSignIn} />
      ) : (
        <AdoToken
          organization={tracker.organization}
          busy={busy}
          onToken={(pat) => onSignIn({ pat })}
        />
      )}
    </>
  );
}

function AdoToken({
  organization,
  busy,
  onToken,
}: {
  organization: string;
  busy: boolean;
  onToken: (pat: string) => void;
}) {
  const id = useId();
  const [pat, setPat] = useState('');
  return (
    <form
      className="card connect-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (pat.trim()) onToken(pat.trim());
      }}
    >
      <AdoTokenField
        id={id}
        value={pat}
        onChange={setPat}
        tokensUrl={adoTokensPage(`https://dev.azure.com/${organization}`)}
        action={
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !pat.trim()}
          >
            Continue
          </button>
        }
      />
    </form>
  );
}

/** What Set up does, in one sentence. */
function setUpWords(page: JoinProject, c: ProjectChoice): string {
  const conn = page.connection;
  const facts = page.facts;
  const parts = ['joins the brain'];
  if (conn?.state === 'would-be-made' && facts)
    parts.push(`adds the connection ${trackerWords(facts.tracker)}`);
  const n = choiceOf(page, c).fetch.length;
  if (n > 0) parts.push(`fetches ${plural(n, 'repository', 'repositories')}`);
  const last = parts.pop();
  return `Set up ${parts.length ? `${parts.join(', ')} and ${last}` : last}.`;
}

function RepoName({ r }: { r: JoinProjectRepository }) {
  return (
    <>
      <strong>{r.name}</strong>{' '}
      <span className="join-repo-role muted">
        {r.role ? ROLE_WORDS[r.role] : 'No role yet'}
      </span>
    </>
  );
}

/** One line under a repository that is not to be fetched, or its problem. */
function standing(r: JoinProjectRepository) {
  if (r.problems.length > 0)
    return (
      <span className="join-repo-said">
        {r.problems.map((p) => (
          <span key={`${p.field}:${p.message}`} className="conn-status-bad">
            {p.message}
          </span>
        ))}
      </span>
    );
  if (r.here) return <span className="join-repo-said muted">Here already</span>;
  return null;
}

/**
 * The repositories before Set up: one ticked row per repository to fetch (its host, and said plainly when it is not
 * the tracker's), unticked "Left out on this computer"; one already here or whose page has problems is not ticked.
 */
export function SetUpRows({
  page,
  choice,
  onTick,
}: {
  page: JoinProject;
  choice: ProjectChoice;
  onTick: (identity: string, fetch: boolean) => void;
}) {
  const home = page.facts ? TRACKER_HOST[page.facts.tracker.kind] : null;
  return (
    <>
      {page.differs && <p className="small">{page.differs}</p>}
      <ul className="join-repos" aria-label="Repositories">
        {page.repositories.map((r, i) => {
          const key = r.identity || `page-${i}`;
          if (!fetchable(r))
            return (
              <li key={key} className="join-repo">
                <span>
                  <RepoName r={r} />
                </span>
                {standing(r)}
              </li>
            );
          const ticked = !choice.leftOut.has(r.identity);
          const host = hostOf(r);
          const elsewhere = home !== null && host !== home;
          return (
            <li key={key}>
              <label className="share-folder join-repo">
                <input
                  type="checkbox"
                  checked={ticked}
                  onChange={(e) => onTick(r.identity, e.target.checked)}
                />
                <span>
                  <RepoName r={r} />
                  <span
                    className={
                      ticked && elsewhere
                        ? 'join-repo-said join-repo-elsewhere'
                        : 'join-repo-said muted'
                    }
                  >
                    {!ticked
                      ? 'Left out on this computer'
                      : elsewhere
                        ? `Will be fetched from ${host}, another host than the project's`
                        : `Will be fetched from ${host}`}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {page.bots > 0 && (
        <p className="small muted">
          {plural(page.bots, 'bot is', 'bots are')} set up for this project.
          Nothing is switched on; you can look at them after the join.
        </p>
      )}
      <p>{setUpWords(page, choice)}</p>
    </>
  );
}

/** How each repository's fetch goes, for a connection: asked again on every `project:fetchChanged` of it. */
function useFetchStates(connectionId: string): Record<string, FetchState> {
  const [states, setStates] = useState<Record<string, FetchState>>({});
  useEffect(() => {
    let live = true;
    const load = () =>
      void api()
        .invoke('project:fetchStates', connectionId)
        .then(
          (s) => live && setStates(s),
          () => undefined,
        );
    load();
    const off = api().on('project:fetchChanged', (e) => {
      if (e.connectionId === connectionId) load();
    });
    return () => {
      live = false;
      off();
    };
  }, [connectionId]);
  return states;
}

function FetchRow({
  r,
  s,
  connectionId,
}: {
  r: JoinProjectRepository;
  s: FetchState;
  connectionId: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const ask = (call: () => Promise<void>) => {
    setError(null);
    void call().catch((e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  };
  const cancel = (
    <button
      type="button"
      className="btn btn-sm"
      aria-label={`Cancel fetching ${r.name}`}
      onClick={() =>
        ask(() => api().invoke('project:fetchCancel', connectionId, r.identity))
      }
    >
      Cancel
    </button>
  );
  const again = (
    <button
      type="button"
      className="btn btn-sm"
      aria-label={`Try again to fetch ${r.name}`}
      onClick={() =>
        ask(() => api().invoke('project:fetch', connectionId, [r.identity]))
      }
    >
      Try again
    </button>
  );
  const body = () => {
    switch (s.state) {
      case 'waiting':
        return (
          <>
            <span className="muted">Waiting</span>
            {cancel}
          </>
        );
      case 'fetching':
        return (
          <>
            <span className="muted">
              {STEP_WORDS[s.step]}
              {s.percent === null ? '' : ` ${s.percent}%`}
            </span>
            {cancel}
          </>
        );
      case 'done':
        return <span className="muted">Fetched</span>;
      case 'failed':
        return (
          <>
            <span className="conn-status-bad">{s.message}</span>
            {again}
          </>
        );
      case 'cancelled':
        return (
          <>
            <span className="muted">Cancelled</span>
            {again}
          </>
        );
    }
  };
  return (
    <li className="join-repo">
      <span>
        <RepoName r={r} />
      </span>
      <span className="join-repo-state">{body()}</span>
      {s.state === 'done' && s.note && (
        <span className="join-repo-said small muted">{s.note}</span>
      )}
      {error && (
        <span role="alert" className="join-repo-said conn-status-bad">
          {error}
        </span>
      )}
    </li>
  );
}

/**
 * After Set up: each repository as it stands, the fetches with their state, Cancel and Try again (they go on when
 * the person leaves), and the bots with the way to them.
 */
export function ProjectAfterJoin({
  page,
  connectionId,
  fetched,
}: {
  page: JoinProject;
  connectionId: string;
  /** The identities Set up asked to fetch. */
  fetched: readonly string[];
}) {
  const states = useFetchStates(connectionId);
  const setConnectionId = useStore((s) => s.setConnectionId);
  const go = useStore((s) => s.go);
  return (
    <>
      <ul className="join-repos" aria-label="Repositories">
        {page.repositories.map((r, i) => {
          const key = r.identity || `page-${i}`;
          if (fetched.includes(r.identity))
            return (
              <FetchRow
                key={key}
                r={r}
                s={states[r.identity] ?? { state: 'waiting' }}
                connectionId={connectionId}
              />
            );
          return (
            <li key={key} className="join-repo">
              <span>
                <RepoName r={r} />
              </span>
              {standing(r) ?? (
                <span className="join-repo-said muted">
                  Left out on this computer
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {fetched.length > 0 && (
        <p className="small muted">
          Fetching goes on when you leave this page.
        </p>
      )}
      {page.bots > 0 && (
        <div className="share-row">
          <span>
            {plural(page.bots, 'bot is', 'bots are')} set up for this project.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setConnectionId(connectionId);
              go({ kind: 'bot-setup' });
            }}
          >
            Look at them
          </button>
        </div>
      )}
    </>
  );
}
