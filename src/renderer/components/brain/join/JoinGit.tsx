import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Brain } from '../../../../shared/brain';
import { archiveFirst, type JoinPreview } from '../../../../shared/brainShare';
import { errorMessage } from '../../../../shared/errors';
import type { TrackerSignIn } from '../../../../shared/ipc';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { useSetup } from '../../setup/useSetup';
import { BusyBar } from '../BusyBar';
import { GithubSignIn } from '../GithubSignIn';
import { GitMissing, gitStep } from '../guide/gitStep';
import { Guide } from '../guide/Guide';
import { useGuideCount } from '../guide/guideCount';
import { ordered, type GuideStep } from '../guide/guideSteps';
import { OpenProjectBrains } from '../guide/TeamsParts';
import { useStepFocus } from '../share/useStepFocus';
import { JoinedBrain, joinedSteps } from './JoinedBrain';
import {
  choiceOf,
  ConnectionStep,
  ProjectAfterJoin,
  projectChecks,
  ProjectProblems,
  SetUpRows,
  type ProjectChoice,
} from './JoinProject';
import {
  dropSeenJoins,
  joinKey,
  startJoin,
  useJoinedBrain,
  useJoinRun,
  type JoinPlace,
} from './joinRun';
import { useAfterJoin } from './useAfterJoin';

/**
 * The guide for joining by a `shellie://join` link or a repo address: git, a sign-in when nothing here reaches the
 * brain (a token, which main is asked again with; for a GitHub repo Shellie's own sign-in first, `GithubSignIn`, with
 * the token field behind "Other ways"), the project, and Join.
 *
 * A brain whose project page was read (`projectPage`) is joined as one guided flow instead: the project and its
 * tracker, the connection (there, to be added, a sign-in for it, or a pick among several), the repositories to fetch,
 * and Set up, after which the screen stays to show the fetches (`JoinProject`). Nothing is made before Set up; leaving
 * before it removes the brain's clone that waited for the join.
 */
export function JoinGit({
  link,
  via,
  from,
  entered,
  onBack,
  onTeams,
}: {
  link: string;
  /** Whether a link or the "Your team has a brain" card opened it (telemetry only). */
  via: 'link' | 'card';
  from?: 'get-started';
  entered: boolean;
  onBack: () => void;
  /** Null while joining through Teams is not offered. */
  onTeams: (() => void) | null;
}) {
  const go = useStore((s) => s.go);
  const after = useAfterJoin(from);
  const setup = useSetup({ run: true });
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [pat, setPat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokenWay, setTokenWay] = useState(false);
  /** Counts up to ask main again: after a GitHub sign-in, an accepted invitation, "Check again". */
  const [asked, setAsked] = useState(0);
  /** Main is being asked again: the sign-in block says so instead of offering its buttons. */
  const [checking, setChecking] = useState(false);
  useState(dropSeenJoins);
  /** The project page's choices: the tracker's sign-in, the connection picked, the repositories left out. */
  const [choice, setChoice] = useState<ProjectChoice>({ leftOut: new Set() });
  /** The joined brain and what Set up fetched: the screen stays on it. */
  const [setUp, setSetUp] = useState<{
    brain: Brain;
    fetched: string[];
  } | null>(null);
  const asking = useRef<{ fetched: string[] }>({ fetched: [] });
  /** What main is asked with again: the brain's typed token and the tracker's sign-in. */
  const sent = useRef<{ pat?: string; signIn?: TrackerSignIn }>({});
  /** The brain's clone a preview left waiting for this join (`JoinPreview.joinKey`). */
  const waitingKey = useRef<string | undefined>(undefined);
  const previewed = (p: JoinPreview) => {
    if (p.joinKey) waitingKey.current = p.joinKey;
    setPreview(p);
  };
  /** Asks main what the link leads to, with what was given so far and the clone that waits (only what there is). */
  const look = (typed: string | undefined) => {
    const { signIn } = sent.current;
    const key = waitingKey.current;
    if (signIn || key)
      return api().invoke('brain:previewJoin', link, typed, signIn, key);
    return typed === undefined
      ? api().invoke('brain:previewJoin', link)
      : api().invoke('brain:previewJoin', link, typed);
  };
  const page = preview && !preview.needsToken ? preview.projectPage : undefined;
  const withPage = useRef(false);
  withPage.current = !!page;
  const place = useMemo((): JoinPlace => ({ way: 'git', link }), [link]);
  const joinedHere = useCallback(
    (brain: Brain) => {
      if (!withPage.current) after(brain);
      else setSetUp({ brain, fetched: asking.current.fetched });
    },
    [after],
  );
  const run = useJoinRun(place, joinedHere);
  const joining = run?.error === null;
  const joined = useJoinedBrain(joining ? null : place);
  const joiningNow = useRef(false);
  joiningNow.current = joining;
  // Leaving before the join (Back, another page, another link) removes the brain's clone that waited for it.
  useEffect(
    () => () => {
      const key = waitingKey.current;
      if (key && !joiningNow.current)
        void api()
          .invoke('brain:abandonJoin', key)
          .catch(() => undefined);
    },
    [link],
  );

  useEffect(() => {
    let live = true;
    // A look again keeps what is on screen until the answer is there.
    if (asked === 0) setPreview(null);
    setError(null);
    setChecking(asked > 0);
    look(sent.current.pat)
      .then(
        (p) => live && previewed(p),
        (e: unknown) => live && setError(errorMessage(e)),
      )
      .finally(() => live && setChecking(false));
    return () => {
      live = false;
    };
  }, [link, asked]);
  const askAgain = () => setAsked((n) => n + 1);

  /** With a token typed: asks main again with it, which reads the brain's name and project from the repo. */
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      sent.current = { ...sent.current, pat: pat.trim() };
      previewed(await look(pat.trim()));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  /** The tracker's sign-in given on this screen: main is asked again with it. */
  const signInForTracker = (signIn: TrackerSignIn) => {
    sent.current = { ...sent.current, signIn };
    setChoice((c) => ({ ...c, signIn }));
    askAgain();
  };

  const join = () => {
    if (!known) return;
    setError(null);
    const token = pat.trim() || undefined;
    const chosen = page && {
      seen: page.seen,
      ...(known.joinKey && { joinKey: known.joinKey }),
      ...(choice.signIn && { signInForTracker: choice.signIn }),
      ...(page.connection?.state === 'several' &&
        choice.picked && { connectionId: choice.picked }),
      ...choiceOf(page, choice),
    };
    asking.current = { fetched: chosen ? chosen.fetch : [] };
    void startJoin(
      place,
      known.name,
      known.connectionId
        ? { connectionId: known.connectionId, project: known.project }
        : null,
      () =>
        chosen
          ? api().invoke('brain:join', link, token, via, chosen)
          : api().invoke('brain:join', link, token, via),
    );
  };

  const known = preview && !preview.needsToken ? preview : null;
  /** Shellie's own GitHub sign-in is offered for this repo, and nothing opens it yet. */
  const github = preview?.needsToken ? preview.github : undefined;
  const failed = joining || joined ? null : (run?.error ?? null);
  const looking = !preview && !error;
  const checked = ordered([
    // A repo address is opened with git: one that was read proves it works. Another link is asked of Azure DevOps.
    gitStep(setup, joining, known?.own === true),
    {
      id: 'signin',
      title: 'Sign in',
      ...(looking ? { note: 'Looking…' } : {}),
      ok: known !== null,
    },
    ...(page
      ? projectChecks(
          page,
          choice,
          known?.alreadyHave ? { project: known.project } : null,
        )
      : [
          {
            id: 'project',
            title: !known
              ? 'The project is in Shellie'
              : known.alreadyHave
                ? `The ${known.project} project has a brain already`
                : `The ${known.project} project is in Shellie`,
            ok:
              known !== null &&
              known.connectionId !== null &&
              !known.alreadyHave,
            problem: known?.alreadyHave,
          },
        ]),
    { id: 'join', title: page ? 'Set up' : 'Join', ok: false },
  ]);
  // A join under way, or how it ended before the preview answers, is not hidden by what is looked at meanwhile.
  const steps =
    joined || setUp
      ? joinedSteps(checked)
      : joining || (failed !== null && looking)
        ? checked.map((s): GuideStep => ({
            id: s.id,
            title: s.title,
            state:
              s.state === 'done' ? 'done' : s.id === 'join' ? 'now' : 'todo',
          }))
        : checked;
  const open = steps.find((s) => s.state === 'now' || s.state === 'problem');
  useGuideCount({
    way: 'git',
    kind: 'join',
    step: open?.id,
    key: place && joinKey(place),
    under: joining,
    over: joined !== undefined,
  });
  const { guide, pressed } = useStepFocus(
    open && `${open.id}${looking ? ':looking' : ''}`,
    entered,
    busy || joining || checking || setup.checking || (entered && looking),
  );

  const shownError = joining ? null : (error ?? failed);

  const body = (id: string) => {
    switch (id) {
      case 'git':
        return (
          <GitMissing
            setup={setup}
            onAgain={() => {
              // What was asked without git has no answer yet.
              if (!preview) askAgain();
              pressed();
            }}
          />
        );
      case 'signin':
        return (
          <>
            {github && (
              <>
                <GithubSignIn
                  github={github}
                  checking={checking}
                  onChanged={askAgain}
                />
                {!tokenWay && (
                  <div className="actions actions-start">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setTokenWay(true)}
                    >
                      Other ways: enter a token
                    </button>
                  </div>
                )}
              </>
            )}
            {preview?.needsToken && (!github || tokenWay) && (
              <form
                className="conn-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void check();
                }}
              >
                <label htmlFor="join-token">Token</label>
                <input
                  id="join-token"
                  className="field mono"
                  type="password"
                  autoComplete="off"
                  value={pat}
                  onChange={(e) => setPat(e.target.value)}
                />
                <span />
                <span className="small muted">
                  {preview.own
                    ? `Nothing on this machine can open the repo at ${preview.organizationUrl}.${preview.tried?.length ? ` Tried: ${preview.tried.join('; ')}.` : ''} Check the address and that your account has access (an invitation to accept on GitHub), sign in with "gh auth login" and try again, or enter a token that can read and write it (for GitHub: a classic token with the repo scope; a fine-grained token only works when the repo's owner is you or an organization). Shellie keeps it encrypted.`
                    : `A token for ${preview.organizationUrl}, with Code read and write. Shellie keeps it encrypted.`}
                </span>
                <span />
                <div className="actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy || !pat.trim()}
                  >
                    Continue
                  </button>
                </div>
              </form>
            )}
            {!preview && error && (
              <div className="share-row">
                <button type="button" className="btn btn-sm" onClick={askAgain}>
                  Try again
                </button>
              </div>
            )}
          </>
        );
      case 'connection':
        return (
          page && (
            <ConnectionStep
              page={page}
              picked={choice.picked}
              busy={checking}
              onSignIn={signInForTracker}
              onPick={(picked) => setChoice((c) => ({ ...c, picked }))}
            />
          )
        );
      case 'project':
        if (page && !known?.alreadyHave) return <ProjectProblems page={page} />;
        return known?.alreadyHave ? (
          <>
            <p>You already have a brain for this project.</p>
            <p>{archiveFirst(known.project)}</p>
            {known.connectionId && (
              <OpenProjectBrains connectionId={known.connectionId} />
            )}
          </>
        ) : (
          known && (
            <>
              <p>Add the {known.project} project in Shellie first.</p>
              {page === null && (
                <p className="small muted">
                  This brain does not describe its project yet, so Shellie
                  cannot set the project up for you. A colleague&apos;s Shellie
                  adds that once it updates the brain.
                </p>
              )}
              <div className="share-row">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    go({
                      kind: 'connect',
                      from: from ?? 'settings',
                      returnTo: {
                        kind: 'brain-join',
                        link,
                        ...(via === 'card' && { via }),
                        ...(from && { from }),
                      },
                    })
                  }
                >
                  Add project
                </button>
              </div>
            </>
          )
        );
      default:
        return joining ? (
          <BusyBar text="Downloading the brain… A large one can take a few minutes." />
        ) : (
          <>
            {page && (
              <SetUpRows
                page={page}
                choice={choice}
                onTick={(identity, fetch) =>
                  setChoice((c) => {
                    const leftOut = new Set(c.leftOut);
                    if (fetch) leftOut.delete(identity);
                    else leftOut.add(identity);
                    return { ...c, leftOut };
                  })
                }
              />
            )}
            <div className="share-row">
              <button type="button" className="btn btn-primary" onClick={join}>
                {failed !== null ? 'Try again' : page ? 'Set up' : 'Join'}
              </button>
            </div>
          </>
        );
    }
  };

  return (
    <div className="share-guide" ref={guide} tabIndex={-1}>
      {known && (
        <h2>
          {known.name}, the brain for {page?.facts?.name ?? known.project}
        </h2>
      )}
      {known?.github?.user && (
        <p className="small muted">
          Signed in to GitHub as {known.github.user}.
        </p>
      )}
      <Guide label="Join through git" steps={steps} ownStatus>
        {(s) => (
          <div className="share-step">
            {body(s.id)}
            {shownError && (
              <p role="alert" className="conn-status-bad">
                {shownError}
              </p>
            )}
          </div>
        )}
      </Guide>
      {setUp && page ? (
        <>
          <JoinedBrain brainId={setUp.brain.id}>
            {from && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => after(setUp.brain)}
              >
                Continue
              </button>
            )}
          </JoinedBrain>
          <ProjectAfterJoin
            page={page}
            connectionId={setUp.brain.connectionId}
            fetched={setUp.fetched}
          />
        </>
      ) : (
        joined && <JoinedBrain brainId={joined.id} />
      )}
      <div className="share-row">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          {joining ? 'Leave' : from ? 'Back' : 'Not now'}
        </button>
        {joining ? (
          <span className="small muted">The join goes on.</span>
        ) : (
          onTeams && (
            <button type="button" className="link small" onClick={onTeams}>
              Join through Teams instead
            </button>
          )
        )}
      </div>
    </div>
  );
}
