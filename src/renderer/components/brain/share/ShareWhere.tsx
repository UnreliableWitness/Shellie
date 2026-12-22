import { useEffect, useState } from 'react';
import type { BrainHome, BrainReaders } from '../../../../shared/brainShare';
import { githubRepoName } from '../../../../shared/githubRepoName';
import { azureOnly } from '../../../../shared/trackers';
import type { Connection } from '../../../../shared/types';
import { api } from '../../../api';
import { orgName } from '../sharing';
import type { Where } from './shareWait';

/** What was picked; `elsewhere`: "Somewhere else", with nothing picked under it yet. */
export type WherePick = Where | 'elsewhere';

/** Where a pick shares to: "Somewhere else" starts at the company's home, when there is one. */
export const whereOf = (
  pick: WherePick,
  home: BrainHome | null | undefined,
): Where => (pick === 'elsewhere' ? (home ? 'company' : 'repo') : pick);

const ownerOf = (c: Connection): string =>
  c.github?.owner ?? orgName(c.organizationUrl);

const azureReaders = (organizationUrl: string, project: string) =>
  `Everyone with access to ${orgName(organizationUrl)}/${project} in Azure DevOps can read it.`;

function githubReaders(r: BrainReaders): string {
  if ('everyone' in r) return `Everyone in ${r.everyone} can read it.`;
  if ('unknown' in r && r.unknown)
    return `People you give access can read it, and anyone ${r.unknown} lets read all its repos.`;
  return 'People you give access can read it.';
}

/**
 * Who can read a brain with this GitHub project, asked once while the step is open: while that is asked, or when it
 * fails, that it is not known. Null for no GitHub project.
 */
function useGithubReaders(connection: Connection | null): string | null {
  const id = connection?.id;
  const [readers, setReaders] = useState<BrainReaders | null>(null);
  useEffect(() => {
    let live = true;
    setReaders(null);
    if (id === undefined) return;
    api()
      .invoke('brain:readers', id)
      .then(
        (r) => live && setReaders(r),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [id]);
  return (
    connection && githubReaders(readers ?? { unknown: ownerOf(connection) })
  );
}

/** The step "Where it lives": with the project, or somewhere else; the repo's name or address; who can read it. */
export function ShareWhere({
  connection,
  home,
  pick,
  onPick,
  repoName,
  onRepoName,
  repoUrl,
  onRepoUrl,
  toAddress,
  onContinue,
}: {
  connection: Connection | undefined;
  /** Undefined while it is read. */
  home: BrainHome | null | undefined;
  pick: WherePick;
  onPick: (pick: WherePick) => void;
  repoName: string;
  onRepoName: (name: string) => void;
  repoUrl: string;
  onRepoUrl: (url: string) => void;
  /** The person pressed a button that leads to the address: the focus starts there. */
  toAddress: boolean;
  onContinue: () => void;
}) {
  const where = whereOf(pick, home);
  const elsewhere = where !== 'customer';
  const github = !!connection && !azureOnly(connection);
  const onProject = useGithubReaders(github ? connection : null);
  const readers =
    where === 'company' && home
      ? azureReaders(home.organizationUrl, home.project)
      : (onProject ??
        (connection
          ? azureReaders(connection.organizationUrl, connection.project)
          : null));
  // Shown before the press: GitHub would change the name by itself otherwise.
  const onGithub =
    where === 'customer' && github ? githubRepoName(repoName) : null;
  const answered =
    where === 'repo' ? repoUrl.trim() : (onGithub ?? repoName.trim());
  const radio = (at: WherePick, checked: boolean, group: string) => (
    <input
      type="radio"
      name={group}
      checked={checked}
      onChange={() => onPick(at)}
    />
  );
  return (
    <>
      <fieldset className="brain-share-where">
        <legend className="visually-hidden">Where it lives</legend>
        <label className="checkbox">
          {radio('customer', !elsewhere, 'share-where')}
          <span className="share-choice">
            <span>With the project</span>{' '}
            {connection && (
              <span className="muted">
                {github
                  ? `github.com/${ownerOf(connection)}`
                  : `${orgName(connection.organizationUrl)}/${connection.project}`}
              </span>
            )}{' '}
            <span className="small muted">
              {github ? 'Shellie makes a private repo' : 'Shellie makes a repo'}
            </span>
          </span>
        </label>
        <label className="checkbox">
          {radio('elsewhere', elsewhere, 'share-where')}
          Somewhere else
        </label>
        {/* Not before the company's home is known: the pick would change under the person. */}
        {elsewhere && home !== undefined && (
          <fieldset className="brain-share-where brain-share-elsewhere">
            <legend className="visually-hidden">Somewhere else</legend>
            {home && (
              <label className="checkbox">
                {radio('company', where === 'company', 'share-elsewhere')}
                Company brain home ({orgName(home.organizationUrl)})
              </label>
            )}
            <label className="checkbox">
              {radio('repo', where === 'repo', 'share-elsewhere')}A repo I made
              (GitHub or another git host)
            </label>
          </fieldset>
        )}
      </fieldset>
      {where !== 'repo' ? (
        <>
          <label htmlFor="share-repo">Name</label>
          {/* The keys: a field of its own, not the other one with another name and value. */}
          <input
            key="name"
            id="share-repo"
            className="field"
            value={repoName}
            onChange={(e) => onRepoName(e.target.value)}
          />
          {onGithub && onGithub !== repoName.trim() && (
            <p className="small">It will be called {onGithub}.</p>
          )}
          {readers && <p className="small muted">{readers}</p>}
        </>
      ) : (
        home !== undefined && (
          <>
            <label htmlFor="share-repo-url">Repo address</label>
            <input
              key="address"
              id="share-repo-url"
              className="field mono"
              placeholder="https://github.com/acme/project-brain"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- only after the person's own press
              autoFocus={toAddress}
              value={repoUrl}
              onChange={(e) => onRepoUrl(e.target.value)}
            />
            <p className="small muted">
              An empty private repo (made without a README). Shellie signs in as
              git does on this machine, or as the GitHub CLI account that can
              open the repo.
            </p>
          </>
        )
      )}
      <div className="share-row">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!answered || (elsewhere && home === undefined)}
          onClick={onContinue}
        >
          Continue
        </button>
      </div>
    </>
  );
}
