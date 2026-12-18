import { useEffect, useState } from 'react';
import type { JoinPreview } from '../../shared/brainShare';
import { errorMessage } from '../../shared/errors';
import { api } from '../api';
import { BusyBar } from '../components/brain/BusyBar';
import { GithubSignIn } from '../components/brain/GithubSignIn';
import { PageHeader } from '../components/ui';
import { nextStep, stepsFrom } from '../onboardingState';
import { useStore } from '../store';

/**
 * What a `shellie://join` link leads to: a token field first when nothing reaches the link's organization (main is
 * then asked again with it), then the brain and project, and Join. A GitHub repo nothing on the machine opens gets
 * Shellie's own sign-in first (`GithubSignIn`), with the token field behind "Other ways".
 * `via`: whether a link or the "Your team has a brain" card opened it (telemetry only).
 * `from: 'get-started'`: opened inside first-run setup. Back then replaces "Not now", a join goes on to the next
 * unfinished step (the brain's page when none is left) and "Add project" connects inside setup.
 */
export function BrainJoinScreen({
  link,
  via = 'link',
  from,
}: {
  link: string;
  via?: 'link' | 'card';
  from?: 'get-started';
}) {
  const go = useStore((s) => s.go);
  const back = useStore((s) => s.back);
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [pat, setPat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokenWay, setTokenWay] = useState(false);
  /** Counts up to ask main again: after a GitHub sign-in, an accepted invitation, "Check again". */
  const [asked, setAsked] = useState(0);
  /** Main is being asked again: the sign-in block says so instead of offering its buttons. */
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let live = true;
    // The first look shows "Loading"; a look again keeps what is on screen until the answer is there.
    if (asked === 0) setPreview(null);
    setError(null);
    setChecking(asked > 0);
    api()
      .invoke('brain:previewJoin', link)
      .then(
        (p) => live && setPreview(p),
        (e: unknown) => live && setError(errorMessage(e)),
      )
      .finally(() => live && setChecking(false));
    return () => {
      live = false;
    };
  }, [link, asked]);

  /** With a token typed: asks main again with it, which reads the brain's name and project from the repo. */
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await api().invoke('brain:previewJoin', link, pat.trim()));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const token = pat.trim() || undefined;
      const brain = await api().invoke('brain:join', link, token, via);
      const after = from
        ? nextStep(
            stepsFrom({ ...useStore.getState(), brains: [brain] }),
            'brain',
          )
        : null;
      go(
        after && after.kind !== 'home'
          ? after
          : { kind: 'brain', brainId: brain.id },
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const known = preview && !preview.needsToken ? preview : null;
  const can = known && known.connectionId !== null && !known.alreadyHave;
  /** Shellie's own GitHub sign-in is offered for this repo, and nothing opens it yet. */
  const github = preview?.needsToken ? preview.github : undefined;
  return (
    <div className="page">
      <PageHeader title="Join a brain" />
      <div className="page-body brain-join">
        {!preview && !error && <p className="muted">Loading</p>}
        {github && (
          <>
            <GithubSignIn
              github={github}
              checking={checking}
              onChanged={() => setAsked((n) => n + 1)}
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
        {known && (
          <h2>
            {known.name}, the brain for {known.project}
          </h2>
        )}
        {known?.github?.user && (
          <p className="small muted">
            Signed in to GitHub as {known.github.user}.
          </p>
        )}
        {known?.alreadyHave && (
          <p>You already have a brain for this project.</p>
        )}
        {known && known.connectionId === null && (
          <>
            <p>Add the {known.project} project in Shellie first.</p>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() =>
                  go({ kind: 'connect', from: from ?? 'settings' })
                }
              >
                Add project
              </button>
            </div>
          </>
        )}
        {can && busy && (
          <BusyBar text="Downloading the brain… A large one can take a few minutes." />
        )}
        {can && (
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void join()}
            >
              {busy ? 'Joining…' : 'Join'}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="conn-status-bad">
            {error}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => (from ? back() : go({ kind: 'home' }))}
          >
            {from ? 'Back' : 'Not now'}
          </button>
        </div>
      </div>
    </div>
  );
}
