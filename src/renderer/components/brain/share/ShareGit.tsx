import { useEffect, useState } from 'react';
import type { BrainView } from '../../../../shared/brain';
import type { BrainHome } from '../../../../shared/brainShare';
import { azureOnly } from '../../../../shared/trackers';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { useSetup } from '../../setup/useSetup';
import { CopyField } from '../CopyField';
import { GitMissing, gitStep } from '../guide/gitStep';
import { Guide } from '../guide/Guide';
import { shareKey, useGuideCount } from '../guide/guideCount';
import { ordered } from '../guide/guideSteps';
import { ShareAccess } from './ShareAccess';
import { ShareFooter, ShareNow, SourcesLine } from './ShareParts';
import { atWork, useShareRun } from './shareWait';
import { ShareWhere, whereOf, type WherePick } from './ShareWhere';
import { useStepFocus } from './useStepFocus';

/**
 * The guide for sharing through a git repo: where it lives, a token when nothing here opens it, the check, the link,
 * and for a repo with a GitHub project who gets access to it.
 */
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
  const [pick, setPick] = useState<WherePick>(saved?.where ?? 'customer');
  const [repoName, setRepoName] = useState(saved?.repoName ?? brain.name);
  const [repoUrl, setRepoUrl] = useState(saved?.repoUrl ?? '');
  const [repoToken, setRepoToken] = useState(saved?.repoToken ?? '');
  /** "Where it lives" is answered. */
  const [placed, setPlaced] = useState(saved !== undefined);
  /** "Use a repo someone made" was pressed: the step opens at the address. */
  const [toAddress, setToAddress] = useState(false);
  /** Access is being given: the card stays until it shows how that went. */
  const [giving, setGiving] = useState(false);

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

  const where = whereOf(pick, home);
  /** The repo Shellie makes is on GitHub, where nobody comes in with the project by itself. */
  const github = where === 'customer' && !!connection && !azureOnly(connection);

  const share = () =>
    sharing.share({ way: 'git', where, repoName, repoUrl, repoToken });
  const result = run?.result ?? null;
  const shared =
    result?.status === 'shared' && 'joinLink' in result ? result : null;
  const refused = result?.status === 'cannotCreate' ? result : null;
  const asksAccess = github && shared !== null && !run?.accessOver;
  const needs = result?.status === 'needsToken' ? result : null;
  // A typed token that did not open the repo, or is tried now: the field stays, for another one.
  const trying =
    run?.target.way === 'git' &&
    run.target.where === 'repo' &&
    !!run.target.repoToken.trim() &&
    !run.opened &&
    (atWork(run) || run.error !== null);
  const asksToken = needs !== null || trying;

  const steps = ordered([
    gitStep(setup, under || shared !== null),
    { id: 'where', title: 'Where it lives', ok: placed },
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
  useGuideCount({
    way: 'git',
    kind: 'share',
    step: open?.id,
    key: shareKey(brain.id),
    under,
    over: shared !== null,
  });
  const { guide, pressed } = useStepFocus(
    // The token field is new to the person, as another step is.
    asksToken && open ? `${open.id}:token` : asksAccess ? 'access' : open?.id,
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
        return <GitMissing setup={setup} onAgain={pressed} />;
      case 'where':
        return (
          <ShareWhere
            connection={connection}
            home={home}
            pick={pick}
            onPick={(next) => {
              setPick(next);
              // The person chooses again: the address does not take the focus from the choices.
              setToAddress(false);
            }}
            repoName={repoName}
            onRepoName={setRepoName}
            repoUrl={repoUrl}
            onRepoUrl={(url) => {
              setRepoUrl(url);
              // A token is for the address it was typed for.
              setRepoToken('');
            }}
            toAddress={toAddress}
            onContinue={() => {
              setPlaced(true);
              setToAddress(false);
              pressed();
            }}
          />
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
            {refused && (
              <>
                <p role="alert" className="conn-status-bad">
                  {refused.message}
                </p>
                <div className="share-row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      sharing.putAway();
                      setPick('repo');
                      setPlaced(false);
                      // Not `pressed`: that would take the focus to the step's first choice.
                      setToAddress(true);
                    }}
                  >
                    Use a repo someone made
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </Guide>
      {shared && (
        <div className="share-result">
          <p className="small">Shared. Colleagues join with this link:</p>
          <CopyField label="Join link" value={shared.joinLink} />
          <p className="small muted">
            {where === 'repo' || github
              ? 'They need access to the repo.'
              : 'They need access to the project in Azure DevOps.'}{' '}
            When the brain describes its project, the join sets the project up
            in Shellie too. If the link does not open Shellie, they paste it
            under Get started, &quot;Join your team&apos;s project&quot;.
          </p>
        </div>
      )}
      {asksAccess && (
        <ShareAccess
          brainId={brain.id}
          onGiving={setGiving}
          onDone={() => {
            sharing.endAccess();
            pressed();
          }}
        />
      )}
      <ShareFooter
        sharing={sharing}
        stay={giving}
        onClose={onClose}
        onBack={onBack}
        other={onTeams && { label: 'Share through Teams instead', go: onTeams }}
      />
    </div>
  );
}
