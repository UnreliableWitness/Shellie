import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Brain } from '../../../../shared/brain';
import {
  archiveFirst,
  PROJECT_CHANGED,
  type JoinPreview,
} from '../../../../shared/brainShare';
import { errorMessage } from '../../../../shared/errors';
import type { TrackerSignIn } from '../../../../shared/ipc';
import { api } from '../../../api';
import { keepsSignIn } from '../../../openAddProject';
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
  followRunningJoin,
  joinKey,
  runFailed,
  startJoin,
  useJoinedBrain,
  useJoinRun,
  type JoinPlace,
} from './joinRun';
import { OwnBrain } from './OwnBrain';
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
  onProjectPage,
}: {
  link: string;
  /** Whether a link or the "Your team has a brain" card opened it (telemetry only). */
  via: 'link' | 'card';
  from?: 'get-started';
  entered: boolean;
  onBack: () => void;
  /** Null while joining through Teams is not offered. */
  onTeams: (() => void) | null;
  /** Whether the brain has a project page Shellie sets the project up from (the screen's title says so). */
  onProjectPage?: (has: boolean) => void;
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
  /** The brain this screen saw joined with a project page: the screen stays on it. */
  const [setUp, setSetUp] = useState<Brain | null>(null);
  /** What main is asked with again: the brain's typed token and the tracker's sign-in. */
  const sent = useRef<{
    pat?: string;
    signIn?: TrackerSignIn;
    /** The project picked of several: what it has already is asked about that one. */
    picked?: string;
  }>({});
  /** The brain's clone the preview on screen left waiting for this join (`JoinPreview.joinKey`). */
  const waitingKey = useRef<string | undefined>(undefined);
  /** The clone the running join was given: never abandoned by this screen. */
  const joinTook = useRef<string | undefined>(undefined);
  const mounted = useRef(true);
  /** Counts the asks of main: only the answer to the last one is shown. */
  const asks = useRef(0);
  const abandon = (key: string) =>
    void api()
      .invoke('brain:abandonJoin', key)
      .catch(() => undefined);
  /** Asks main what the link leads to, with what was given so far and the clone that waits (only what there is). */
  const look = (typed: string | undefined) => {
    const { signIn, picked } = sent.current;
    const key = waitingKey.current;
    if (picked)
      return api().invoke(
        'brain:previewJoin',
        link,
        typed,
        signIn,
        key,
        picked,
      );
    if (signIn || key)
      return api().invoke('brain:previewJoin', link, typed, signIn, key);
    return typed === undefined
      ? api().invoke('brain:previewJoin', link)
      : api().invoke('brain:previewJoin', link, typed);
  };
  /**
   * `look`, shown only when it is still the last ask of a screen still open; null when it is not. A clone an answer
   * left that is not the one on screen is abandoned at once: nothing waits for a preview nobody sees.
   */
  const lookNow = async (typed: string | undefined) => {
    const n = ++asks.current;
    const fresh = () => mounted.current && n === asks.current;
    let p: JoinPreview;
    try {
      p = await look(typed);
    } catch (e) {
      if (fresh()) throw e;
      return null;
    }
    if (!fresh()) {
      if (p.joinKey && (!mounted.current || p.joinKey !== waitingKey.current))
        abandon(p.joinKey);
      return null;
    }
    const before = waitingKey.current;
    if (p.joinKey) waitingKey.current = p.joinKey;
    if (before && p.joinKey && before !== p.joinKey) abandon(before);
    setPreview(p);
    return p;
  };
  const page = preview && !preview.needsToken ? preview.projectPage : undefined;
  const hasPage = !!page;
  useEffect(() => onProjectPage?.(hasPage), [hasPage, onProjectPage]);
  /** The join that ends now set up a project page's project: the screen stays on it rather than leading away. */
  const withPage = useRef(false);
  if (page) withPage.current = true;
  const place = useMemo((): JoinPlace => ({ way: 'git', link }), [link]);
  const joinedHere = useCallback(
    (brain: Brain) => {
      if (!withPage.current) after(brain);
      else setSetUp(brain);
    },
    [after],
  );
  const run = useJoinRun(place, joinedHere);
  /** The failed run the person pressed Look again after. */
  const [lookedAgain, setLookedAgain] = useState<typeof run>(undefined);
  const joining = run?.error === null;
  const joined = useJoinedBrain(joining ? null : place);
  /**
   * Null while main is asked whether it joins this link now; true while a join this screen did not start runs (it was
   * left and opened again): no preview is made until it ends, so no second clone of the brain.
   */
  const [waitForRun, setWaitForRun] = useState<boolean | null>(() =>
    joining ? true : null,
  );
  const joiningNow = useRef(false);
  joiningNow.current = joining;
  useEffect(() => {
    mounted.current = true;
    let live = true;
    void api()
      .invoke('brain:joinRunning', link)
      .then(
        (r) => r,
        () => null,
      )
      .then((r) => {
        if (!live) return;
        if (r?.project) withPage.current = true;
        if (r && !joiningNow.current) followRunningJoin(place, '');
        setWaitForRun(r !== null || joiningNow.current);
      });
    // Leaving (Back, another page, another link) removes the brain's clone that waited, unless the running join took
    // it; a GitHub sign-in given here, or brought along from Add a project, is let go when no join of it runs and it is of no use on the next page.
    return () => {
      live = false;
      mounted.current = false;
      const key = waitingKey.current;
      if (key && !(joiningNow.current && key === joinTook.current))
        abandon(key);
      if (!joiningNow.current && !keepsSignIn(useStore.getState().screen))
        void api()
          .invoke('github:connect:cancel')
          .catch(() => undefined);
    };
  }, [link, place]);
  // A join that ran without this screen's preview and failed: now the screen looks.
  useEffect(() => {
    if (waitForRun && run?.error != null) setWaitForRun(false);
  }, [waitForRun, run]);

  useEffect(() => {
    if (waitForRun !== false) return;
    let live = true;
    // A look again keeps what is on screen until the answer is there.
    if (asked === 0) setPreview(null);
    setError(null);
    setChecking(asked > 0);
    lookNow(sent.current.pat)
      .catch((e: unknown) => live && setError(errorMessage(e)))
      .finally(() => live && setChecking(false));
    return () => {
      live = false;
    };
  }, [link, asked, waitForRun]);
  const askAgain = () => setAsked((n) => n + 1);

  /** With a token typed: asks main again with it, which reads the brain's name and project from the repo. */
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      sent.current = { ...sent.current, pat: pat.trim() };
      await lookNow(pat.trim());
    } catch (e) {
      if (mounted.current) setError(errorMessage(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  /** The tracker's sign-in given on this screen: main is asked again with it. */
  const signInForTracker = (signIn: TrackerSignIn) => {
    sent.current = { ...sent.current, signIn };
    setChoice((c) => ({ ...c, signIn }));
    askAgain();
  };

  /**
   * After a failed join of a page's project: main removed the clone, and the page may have changed ("The project
   * changed since you looked"), so the screen looks again and shows the project as it is now. A GitHub sign-in is let
   * go by a failed join: it is asked for again.
   */
  const lookAgain = () => {
    if (!mounted.current) return;
    const key = waitingKey.current;
    waitingKey.current = undefined;
    if (key) abandon(key);
    if (sent.current.signIn && 'signIn' in sent.current.signIn) {
      sent.current = { ...sent.current, signIn: undefined };
      setChoice((c) => ({ ...c, signIn: undefined }));
    }
    askAgain();
  };

  const join = (replaces?: string) => {
    if (!known) return;
    setError(null);
    const token = pat.trim() || undefined;
    const chosen = page
      ? {
          seen: page.seen,
          ...(known.joinKey && { joinKey: known.joinKey }),
          ...(choice.signIn && { signInForTracker: choice.signIn }),
          ...(choice.picked && { connectionId: choice.picked }),
          ...(replaces && { replaces }),
          ...choiceOf(page, choice),
        }
      : // The clone the preview made is moved in, not made again.
        known.joinKey && { fetch: [], leaveOut: [], joinKey: known.joinKey };
    joinTook.current = known.joinKey;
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
    ).then(() => {
      if (page && runFailed(place)) lookAgain();
    });
  };

  const known = preview && !preview.needsToken ? preview : null;
  /** Shellie's own GitHub sign-in is offered for this repo, and nothing opens it yet. */
  const github = preview?.needsToken ? preview.github : undefined;
  // A failure the person looked again after is not shown any more.
  const failed =
    joining || joined || (run && run === lookedAgain)
      ? null
      : (run?.error ?? null);
  const looking = !preview && !error && !joining;
  // The brain that has the project already is the one joined here: no step says so as if it were unfinished.
  const theirs = !!known?.alreadyHave && !joined && !setUp;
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
          theirs && known ? { project: known.project } : null,
        )
      : [
          {
            id: 'project',
            title: !known
              ? 'The project is in Shellie'
              : theirs
                ? `The ${known.project} project has a brain already`
                : `The ${known.project} project is in Shellie`,
            ok: known !== null && known.connectionId !== null && !theirs,
            problem: theirs,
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
              onPick={(picked) => {
                setChoice((c) => ({ ...c, picked }));
                sent.current = { ...sent.current, picked };
                askAgain();
              }}
            />
          )
        );
      case 'project':
        if (page && !known?.alreadyHave) return <ProjectProblems page={page} />;
        return known?.alreadyHave ? (
          <>
            <p>
              {page?.ownBrain?.shared
                ? 'This project already has a brain that is shared with others.'
                : 'You already have a brain for this project.'}
            </p>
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
              <button
                type="button"
                className="btn btn-primary"
                disabled={checking}
                onClick={() => join()}
              >
                {page ? 'Set up' : failed !== null ? 'Try again' : 'Join'}
              </button>
            </div>
          </>
        );
    }
  };

  const own = page?.ownBrain;
  if (known && page && own && !own.shared && !joining && !joined && !setUp)
    return (
      <div ref={guide} tabIndex={-1}>
        <OwnBrain
          page={page}
          own={own}
          team={page.facts?.name ?? known.project}
          error={shownError}
          busy={checking}
          onSwitch={() => join(own.id)}
          onKeep={onBack}
        />
      </div>
    );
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
            {shownError === PROJECT_CHANGED && s.id === 'join' && (
              <div className="share-row">
                <button
                  type="button"
                  className="btn"
                  disabled={checking}
                  onClick={() => {
                    setLookedAgain(run);
                    lookAgain();
                  }}
                >
                  Look again
                </button>
              </div>
            )}
          </div>
        )}
      </Guide>
      {setUp ? (
        <>
          <JoinedBrain brainId={setUp.id}>
            {from && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => after(setUp)}
              >
                Continue
              </button>
            )}
          </JoinedBrain>
          <ProjectAfterJoin
            brainId={setUp.id}
            connectionId={setUp.connectionId}
          />
        </>
      ) : (
        joined && (
          <>
            <JoinedBrain brainId={joined.id} />
            <ProjectAfterJoin
              brainId={joined.id}
              connectionId={joined.connectionId}
              onlyWhenFetched
            />
          </>
        )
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
