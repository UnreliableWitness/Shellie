import { useEffect, useState } from 'react';
import type { BrainView } from '../../../../shared/brain';
import type { BrainHome } from '../../../../shared/brainShare';
import { isProblem } from '../../../../shared/setup';
import { azureOnly } from '../../../../shared/trackers';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { useSetup } from '../../setup/useSetup';
import { CopyField } from '../CopyField';
import { Guide } from '../guide/Guide';
import { ordered } from '../guide/guideSteps';
import { orgName } from '../sharing';
import { OpenSetup, ShareFooter, ShareNow, SourcesLine } from './ShareParts';
import { atWork, useShareRun, type Where } from './shareWait';
import { useStepFocus } from './useStepFocus';

/** The guide for sharing through a git repo: where it lives, a token when nothing here opens it, the check, the link. */
export function ShareGit({
  brain,
  entered,
  onClose,
  onSources,
  onBack,
  onTeams,
}: {
  brain: BrainView;
  entered: boolean;
  onClose: () => void;
  onSources: () => void;
  onBack: (() => void) | null;
  /** Null while sharing through Teams is not offered. */
  onTeams: (() => void) | null;
}) {
  const connection = useStore((s) =>
    s.connections.find((c) => c.id === brain.connectionId),
  );
  const setup = useSetup({ run: true });
  const [home, setHome] = useState<BrainHome | null | undefined>(undefined);
  const sharing = useShareRun(brain);
  const { run, under } = sharing;
  // What the share the card opened on was asked with.
  const [saved] = useState(() =>
    run?.target.way === 'git' ? run.target : undefined,
  );
  const [picked, setPicked] = useState<Where | null>(saved?.where ?? null);
  const [repoName, setRepoName] = useState(saved?.repoName ?? brain.name);
  const [repoUrl, setRepoUrl] = useState(saved?.repoUrl ?? '');
  const [repoToken, setRepoToken] = useState(saved?.repoToken ?? '');
  /** "Where the repo lives" is answered. */
  const [placed, setPlaced] = useState(saved !== undefined);

  useEffect(() => {
    let live = true;
    api()
      .invoke('brainHome:get')
      .then(
        (h) => live && setHome(h),
        () => live && setHome(null),
      );
    return () => {
      live = false;
    };
  }, []);

  // A GitHub project cannot hold a shared brain: its own repo is the way, or the company home.
  const viaProject = connection ? azureOnly(connection) : true;
  const where: Where =
    picked ?? (home ? 'company' : viaProject ? 'customer' : 'repo');
  const customerOrg = connection ? orgName(connection.organizationUrl) : '';
  const org =
    where === 'company' && home ? orgName(home.organizationUrl) : customerOrg;

  const share = () =>
    sharing.share({ way: 'git', where, repoName, repoUrl, repoToken });
  const result = run?.result ?? null;
  const shared =
    result?.status === 'shared' && 'joinLink' in result ? result : null;
  const needs = result?.status === 'needsToken' ? result : null;
  // A typed token that did not open the repo, or is tried now: the field stays, for another one.
  const trying =
    run?.target.way === 'git' &&
    run.target.where === 'repo' &&
    !!run.target.repoToken.trim() &&
    !run.opened &&
    (atWork(run) || run.error !== null);
  const asksToken = needs !== null || trying;

  const git = setup.report?.checks.find((c) => c.id === 'git');
  const looking = !setup.report && !setup.failed;
  const hasGit = git?.state === 'ok';
  const noGit = git !== undefined && isProblem(git.state);
  const steps = ordered([
    {
      id: 'git',
      title: hasGit
        ? 'Git is installed'
        : noGit
          ? "Git isn't installed"
          : looking
            ? 'Git'
            : 'Git could not be checked',
      ...(looking
        ? { note: 'Looking…' }
        : hasGit && git.detail
          ? { note: `git ${git.detail}` }
          : {}),
      ok: hasGit,
      problem: noGit,
      // Without an answer the guide goes on; and the check never hides a share under way, or its result.
      skip: (!looking && !noGit) || under || shared !== null,
    },
    { id: 'where', title: 'Where the repo lives', ok: placed },
    // The other two homes are made by Shellie: there is nothing to open before.
    ...(where === 'repo'
      ? [
          {
            id: 'opens',
            title: 'The repo opens from this computer',
            ...(run?.opened
              ? {}
              : {
                  note: 'Sign in or a token, checked before anything is sent.',
                }),
            ok: placed && !!run?.opened,
          },
        ]
      : []),
    {
      id: 'check',
      title: shared ? 'The brain is checked' : 'Check the brain',
      ...(shared ? {} : { note: 'Sync, possible secrets.' }),
      ok: shared !== null,
    },
    {
      id: 'share',
      title: 'Share, and send the join link',
      ok: shared !== null,
    },
  ]);
  const open = steps.find((s) => s.state === 'now' || s.state === 'problem');
  const { guide, pressed } = useStepFocus(
    // The token field is new to the person, as another step is.
    asksToken && open ? `${open.id}:token` : open?.id,
    entered,
    setup.checking || (!!run?.byPress && atWork(run)),
  );

  const change = (
    <button
      type="button"
      className="link small"
      onClick={() => {
        sharing.putAway();
        setPlaced(false);
        pressed();
      }}
    >
      Change where it lives
    </button>
  );
  const shareNow = (disabled: boolean) => (
    <>
      <SourcesLine onSources={onSources} />
      <ShareNow
        brain={brain}
        sharing={sharing}
        label="Share"
        disabled={disabled}
        onShare={share}
      >
        {change}
      </ShareNow>
    </>
  );
  const body = (id: string) => {
    switch (id) {
      case 'git':
        return noGit ? (
          <>
            <p className="small">
              Install git, then come back here and check again.
            </p>
            <div className="share-row">
              <OpenSetup />
              <button
                type="button"
                className="btn btn-sm"
                disabled={setup.checking}
                onClick={() => {
                  setup.again();
                  pressed();
                }}
              >
                {setup.checking ? 'Checking…' : 'Check again'}
              </button>
            </div>
          </>
        ) : null;
      case 'where':
        return (
          <>
            <fieldset className="brain-share-where">
              <legend className="small muted">Where it lives</legend>
              {home && (
                <label className="checkbox">
                  <input
                    type="radio"
                    name="share-where"
                    checked={where === 'company'}
                    onChange={() => setPicked('company')}
                  />
                  Company brain home ({orgName(home.organizationUrl)})
                </label>
              )}
              {viaProject ? (
                <label className="checkbox">
                  <input
                    type="radio"
                    name="share-where"
                    checked={where === 'customer'}
                    onChange={() => setPicked('customer')}
                  />
                  This customer project ({customerOrg}/{connection?.project})
                </label>
              ) : (
                <p className="small muted">
                  A GitHub project cannot hold a shared brain. Share it through
                  a repo you made.
                </p>
              )}
              <label className="checkbox">
                <input
                  type="radio"
                  name="share-where"
                  checked={where === 'repo'}
                  onChange={() => setPicked('repo')}
                />
                A repo I made (GitHub or another git host)
              </label>
            </fieldset>
            {where === 'repo' ? (
              <>
                <label htmlFor="share-repo-url">Repo address</label>
                <input
                  id="share-repo-url"
                  className="field mono"
                  placeholder="https://github.com/acme/project-brain"
                  value={repoUrl}
                  onChange={(e) => {
                    setRepoUrl(e.target.value);
                    // A token is for the address it was typed for.
                    setRepoToken('');
                  }}
                />
                <p className="small muted">
                  An empty private repo (made without a README). Shellie signs
                  in as git does on this machine, or as the GitHub CLI account
                  that can open the repo.
                </p>
              </>
            ) : (
              <>
                <label htmlFor="share-repo">Name</label>
                <input
                  id="share-repo"
                  className="field"
                  value={repoName}
                  onChange={(e) => setRepoName(e.target.value)}
                />
                <p className="small muted">
                  Everyone with access to {org} sees this name.
                </p>
              </>
            )}
            <div className="share-row">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={
                  home === undefined ||
                  !(where === 'repo' ? repoUrl.trim() : repoName.trim())
                }
                onClick={() => {
                  setPlaced(true);
                  pressed();
                }}
              >
                Continue
              </button>
            </div>
          </>
        );
      case 'opens':
        return (
          <>
            {asksToken && (
              <>
                <label htmlFor="share-repo-token">Token</label>
                <input
                  id="share-repo-token"
                  className="field mono"
                  type="password"
                  autoComplete="off"
                  value={repoToken}
                  disabled={under}
                  onChange={(e) => setRepoToken(e.target.value)}
                />
              </>
            )}
            {needs && (
              <p className="small" role="alert">
                Nothing on this machine can open that repo on {needs.host}.
                {needs.tried.length > 0 && ` Tried: ${needs.tried.join('; ')}.`}{' '}
                Check the address, or enter a token that can read and write it
                (for GitHub: a fine-grained personal access token with Contents:
                read and write). Shellie keeps it encrypted.
              </p>
            )}
            {shareNow(asksToken && !repoToken.trim())}
          </>
        );
      case 'check':
        return shareNow(false);
      default:
        return null;
    }
  };

  return (
    <div className="share-guide" ref={guide} tabIndex={-1}>
      <h2>Share through git</h2>
      <Guide label="Share through git" steps={steps}>
        {(s) => (
          <div className="share-step">
            {body(s.id)}
            {run?.error && (
              <p role="alert" className="conn-status-bad">
                {run.error}
              </p>
            )}
          </div>
        )}
      </Guide>
      {shared && (
        <div className="share-result">
          <p className="small">Shared. Colleagues join with this link:</p>
          <CopyField label="Join link" value={shared.joinLink} />
          {where === 'repo' && (
            <p className="small muted">
              They need access to the repo, and the project added in Shellie. If
              the link does not open Shellie, they paste it under Settings, the
              project, Brains, &quot;Join a shared brain&quot;.
            </p>
          )}
        </div>
      )}
      <ShareFooter
        sharing={sharing}
        onClose={onClose}
        onBack={onBack}
        other={onTeams && { label: 'Share through Teams instead', go: onTeams }}
      />
    </div>
  );
}
