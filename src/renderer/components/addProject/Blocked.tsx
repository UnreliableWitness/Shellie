import { useCallback, useEffect, useRef, useState } from 'react';
import type { BlockedOwner } from '../../../shared/addProject';
import { api, tryInvoke } from '../../api';
import { useStore } from '../../store';
import { EmptyMap } from '../projectMap/ProjectMap';
import { SetUpPage } from './SetUpPage';

/** A person's apps on GitHub, where an organization's approval is asked. */
const MY_APPS = 'https://github.com/settings/applications';

/** The organizations that hide what is theirs, a line each. */
export function BlockedLines({
  blocked,
  onOpen,
}: {
  blocked: readonly BlockedOwner[];
  onOpen: (b: BlockedOwner) => void;
}) {
  return blocked.map((b) => (
    <p key={b.owner} className="muted">
      <button type="button" className="link" onClick={() => onOpen(b)}>
        {b.why === 'approval'
          ? `${b.owner} has not approved Shellie. See how to ask`
          : `${b.owner} wants your company sign-in. Go on`}
      </button>
    </p>
  ));
}

/**
 * An organization that hides its repositories: how to ask its owners to approve Shellie, or the company sign-in it
 * wants. `onCheck` looks again and leaves this page when it is solved; it answers false when it is not.
 */
export function Blocked({
  blocked,
  onCheck,
  onOwn,
  onBack,
}: {
  /** `owner` null: GitHub did not say which. */
  blocked: Omit<BlockedOwner, 'owner'> & { owner: string | null };
  onCheck: () => Promise<boolean>;
  /** To the person's own repositories; absent when they have none. */
  onOwn?: () => void;
  onBack: () => void;
}) {
  const notify = useStore((s) => s.notify);
  const [checking, setChecking] = useState(false);
  const [still, setStill] = useState(false);
  const opened = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const check = useCallback(async () => {
    setChecking(true);
    setStill(false);
    const solved = await onCheck().catch(() => false);
    if (!live.current) return;
    setChecking(false);
    setStill(!solved);
  }, [onCheck]);

  const sso = blocked.why === 'sign-in';
  // Back from the company's page: that is the moment to look.
  useEffect(() => {
    if (!sso) return;
    const back = () => {
      if (!opened.current) return;
      opened.current = false;
      void check();
    };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [sso, check]);

  const open = (url: string) => {
    opened.current = true;
    void tryInvoke(() => api().invoke('shell:openExternal', url), notify);
  };
  const who = blocked.owner ?? 'your organization';
  const again = (
    <button
      type="button"
      className="btn"
      disabled={checking}
      onClick={() => void check()}
    >
      {checking ? 'Checking…' : 'Check again'}
    </button>
  );
  const after = still && (
    <p role="status" className="connect-warn">
      GitHub still says no. It can take a minute after it was allowed.
    </p>
  );
  const back = (
    <button type="button" className="btn" onClick={onBack}>
      Back
    </button>
  );

  if (sso)
    return (
      <SetUpPage
        title={`${who} wants you to sign in with your company account`}
        sub="GitHub opens that page. Shellie goes on when you come back."
        at={0}
        map={<EmptyMap />}
        actions={back}
      >
        <div className="set-up-buttons">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              open(
                blocked.url ??
                  `https://github.com/orgs/${encodeURIComponent(who)}/sso`,
              )
            }
          >
            Go on with GitHub <span aria-hidden="true">↗</span>
          </button>
          {again}
        </div>
        {after}
      </SetUpPage>
    );
  return (
    <SetUpPage
      title={
        blocked.owner
          ? `${who} has not approved Shellie yet`
          : 'Your organization may have to approve Shellie'
      }
      sub={`Until then GitHub hides its repositories from Shellie. An owner of ${who} decides.`}
      at={0}
      map={<EmptyMap />}
      actions={back}
    >
      <section className="card set-up-box">
        <h2>How to ask</h2>
        <ol>
          <li>Open your apps on GitHub, and choose Shellie.</li>
          <li>
            Next to {who}, choose <strong>Request access</strong>, then{' '}
            <strong>Request approval from owners</strong>.
          </li>
          <li>
            An owner of {who} gets the question. Come back when they have said
            yes.
          </li>
        </ol>
        <div className="set-up-buttons">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => open(MY_APPS)}
          >
            Open my apps on GitHub <span aria-hidden="true">↗</span>
          </button>
          {again}
        </div>
        {after}
      </section>
      {onOwn && (
        <section className="card set-up-box">
          <h2>Don’t want to wait?</h2>
          <p className="muted">You can start with a repository of your own.</p>
          <div className="set-up-buttons">
            <button type="button" className="btn" onClick={onOwn}>
              Choose from my own
            </button>
          </div>
        </section>
      )}
    </SetUpPage>
  );
}
