import { useCallback, useEffect, useRef, useState } from 'react';
import { parseProjectLink } from '../../shared/addProject';
import { errorMessage } from '../../shared/errors';
import type { GithubAuth } from '../../shared/ipc';
import type { Connection } from '../../shared/types';
import { api } from '../api';
import {
  AddRepository,
  type Picked,
} from '../components/addProject/AddRepository';
import {
  projectOfRepository,
  RepositoryList,
} from '../components/addProject/RepositoryList';
import { useAccounts } from '../components/addProject/useAccounts';
import { BusyBar } from '../components/brain/BusyBar';
import { GithubSignInStep } from '../components/connect/GithubSignInStep';
import { useGithubForm } from '../components/connect/useGithubForm';
import { PageHeader } from '../components/ui';
import { useStore } from '../store';

/** A link is taken once the typing pauses: half an address is no answer. */
const PAUSE_MS = 300;

type Wanted = { owner: string; name: string };

/**
 * Add project: search what your sign-ins reach or paste a link, one click, and Shellie makes the project, its brain and
 * its download. Azure DevOps goes on to its own page for now.
 */
export function AddProjectScreen() {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const connections = useStore((s) => s.connections);
  const returnTo = useStore((s) =>
    s.screen.kind === 'add-project' ? s.screen.returnTo : undefined,
  );
  const { accounts, read, reload, signedIn } = useAccounts();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Picked[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The repository of a link no sign-in here reaches. */
  const [unreached, setUnreached] = useState<Wanted | null>(null);
  const [finding, setFinding] = useState<Wanted | null>(null);
  // Main holds one sign-in: this one and a Fix sign-in in the list close each other.
  const [signing, setSigning] = useGithubForm('add-project');
  const latest = useRef(0);

  // Leaving drops a sign-in under way, or one no project was made with; main ignores it when there is none.
  useEffect(
    () => () =>
      void api()
        .invoke('github:connect:cancel')
        .catch(() => undefined),
    [],
  );

  const open = useCallback(
    (connectionId: string) => {
      useStore.getState().setConnectionId(connectionId);
      go({ kind: 'project' });
    },
    [go],
  );

  const pick = useCallback((ways: Picked[]) => {
    setError(null);
    setUnreached(null);
    setPicked(ways);
  }, []);

  const link = parseProjectLink(text);
  const known = useRef(accounts);
  known.current = accounts;
  const wanted =
    link && link !== 'other' && link.kind === 'github' ? link : null;
  const wantedKey = wanted && `${wanted.owner}/${wanted.name}`;
  const ready = accounts !== null;

  /** Asks every sign-in for the repository. A public one answers all of them: the ones that may push come first. */
  const find = useCallback(
    async (w: Wanted, using: { auth: GithubAuth; login: string | null }[]) => {
      const n = ++latest.current;
      setFinding(w);
      setUnreached(null);
      setError(null);
      let why: string | null = null;
      const found = await Promise.all(
        using.map(({ auth, login }) =>
          api()
            .invoke('addProject:find', auth, w.owner, w.name)
            .then(
              (choice): Picked[] => [{ auth, login, choice }],
              (e: unknown): Picked[] => {
                why ??= errorMessage(e);
                return [];
              },
            ),
        ),
      );
      if (n !== latest.current) return;
      setFinding(null);
      const ways = found.flat();
      if (ways.length > 0)
        return pick([
          ...ways.filter((x) => x.choice.mayPush),
          ...ways.filter((x) => !x.choice.mayPush),
        ]);
      setError(why);
      setUnreached(w);
    },
    [pick],
  );

  useEffect(() => {
    latest.current++;
    setFinding(null);
    setUnreached(null);
    setError(null);
    if (!wantedKey || !ready) return;
    const [owner, name] = wantedKey.split('/');
    const t = setTimeout(
      () => void find({ owner, name }, known.current ?? []),
      PAUSE_MS,
    );
    return () => clearTimeout(t);
  }, [wantedKey, ready, find]);

  const onSignedIn = (auth: GithubAuth) => {
    setSigning(false);
    signedIn(auth);
    if (unreached) void find(unreached, [{ auth, login: null }]);
  };

  const back = () =>
    go(returnTo ?? { kind: 'settings', scope: 'user', section: 'ado' });

  if (picked)
    return (
      <div className="page">
        <PageHeader title="Add project" />
        <div className="page-body add-project">
          <AddRepository
            key={`${picked[0].choice.owner}/${picked[0].choice.name}`}
            ways={picked}
            onChange={() => {
              setPicked(null);
              setText('');
            }}
            onOpen={open}
          />
        </div>
      </div>
    );

  const alreadyThere: Connection | undefined = unreached
    ? projectOfRepository(connections, unreached)
    : undefined;
  const none = accounts !== null && accounts.length === 0;
  return (
    <div className="page">
      <PageHeader title="Add project" />
      <div className="page-body add-project">
        <input
          className="field"
          type="text"
          aria-label="Search or paste a link"
          placeholder="Search your repositories, or paste a link…"
          autoFocus
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {link === 'other' && (
          <p className="connect-warn">
            Shellie works with GitHub and Azure DevOps.
          </p>
        )}
        {link && link !== 'other' && link.kind === 'azure-devops' && (
          <div className="actions actions-start">
            <span>This is on Azure DevOps.</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                go({
                  kind: 'connect',
                  from: 'settings',
                  provider: 'azure-devops',
                  organizationUrl: link.organizationUrl,
                })
              }
            >
              Go on with {link.organizationUrl.split('/').pop()}
            </button>
          </div>
        )}
        {finding && (
          <BusyBar text={`Looking for ${finding.owner}/${finding.name}…`} />
        )}
        {unreached && (
          <section className="card add-project-sign-in">
            {alreadyThere ? (
              <p>
                {unreached.name} is a project already.{' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => open(alreadyThere.id)}
                >
                  Open {alreadyThere.project}
                </button>
              </p>
            ) : (
              <>
                <p>
                  No sign-in here can open {unreached.owner}/{unreached.name}.
                  Sign in with an account that can.
                </p>
                <GithubSignInStep
                  error={error}
                  owner={unreached.owner}
                  onSignedIn={onSignedIn}
                />
              </>
            )}
          </section>
        )}
        {!link && accounts && (
          <RepositoryList
            accounts={accounts}
            search={text}
            onPick={(way) => pick([way])}
            onOpen={open}
            onAgain={(a) => void read(a)}
            onFixed={(said) => {
              notify('info', said);
              void reload();
            }}
          />
        )}
        {!unreached && signing && (
          <section className="card add-project-sign-in">
            <GithubSignInStep
              error={null}
              onSignedIn={onSignedIn}
              footer={
                <div className="actions actions-start">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSigning(false)}
                  >
                    Cancel
                  </button>
                </div>
              }
            />
          </section>
        )}
        {!unreached && (
          <div className="actions actions-start add-project-more">
            <span className="muted">
              {none ? 'Where is your project?' : 'Not in the list?'}
            </span>
            {!signing && (
              <button
                type="button"
                className={none ? 'btn btn-primary' : 'btn btn-sm'}
                onClick={() => setSigning(true)}
              >
                Sign in to GitHub
              </button>
            )}
            <button
              type="button"
              className={none ? 'btn' : 'btn btn-sm'}
              onClick={() =>
                go({
                  kind: 'connect',
                  from: 'settings',
                  provider: 'azure-devops',
                })
              }
            >
              Sign in to Azure DevOps
            </button>
          </div>
        )}
        <div className="add-repo-actions">
          <button type="button" className="btn" onClick={back}>
            Back
          </button>
        </div>
      </div>
    </div>
  );
}
