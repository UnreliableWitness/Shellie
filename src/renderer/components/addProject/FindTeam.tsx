import { useId, useMemo, useState } from 'react';
import type { BlockedOwner, TeamBrain } from '../../../shared/addProject';
import { isJoinLink, parseRepoJoin } from '../../../shared/brainShare';
import { andList } from '../../../shared/text';
import { useBrains } from '../../hooks/useBrains';
import { useCopied } from '../../hooks/useCopied';
import { useStore } from '../../store';
import { useGithubForm } from '../connect/useGithubForm';
import { JoinPicture } from '../projectMap/ProjectMap';
import { AccountTrouble } from './AccountTrouble';
import { Blocked, BlockedLines } from './Blocked';
import { ChoiceSkeleton } from './ChoiceList';
import { groupsOf, identityOf, joinedAs } from './choice';
import { JOIN_STEPS, SetUpPage } from './SetUpPage';
import { SignInPage } from './SignInPage';
import { joinOf } from './TeamHasIt';
import { useAccounts } from './useAccounts';
import { useSlow } from './useSlow';
import { useTeamProjects, type Owner } from './useTeamProjects';

const ASK =
  'Can you send me the Shellie link of our project? You find it in Shellie, in the settings of the project’s brain.';

const ownerOf = (b: TeamBrain): string =>
  parseRepoJoin(b.joinLink)?.owner ?? 'GitHub';

/** The team's projects that the sign-ins here can see, to join one; or how to ask a colleague for its link. */
export function FindTeam({ onBack }: { onBack: () => void }) {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const from = useStore((s) =>
    s.screen.kind === 'add-project' ? s.screen.from : undefined,
  );
  const { accounts, read, reload, signedIn } = useAccounts();
  const [signing, setSigning] = useGithubForm('find-team');
  const [blocked, setBlocked] = useState<BlockedOwner | null>(null);
  const local = useBrains();
  const groups = useMemo(() => groupsOf(accounts ?? [], []), [accounts]);
  const cut = accounts?.some((a) => a.more) ?? false;
  const owners = useMemo(
    () =>
      groups.flatMap((g): Owner[] => {
        // A brain shows in the list by its topic; a list that was cut off may miss one.
        const r =
          g.rows.find((x) => x.choice.brain) ?? (cut ? g.rows[0] : undefined);
        return r
          ? [
              {
                owner: r.choice.owner,
                kind: r.choice.ownerKind,
                auth: r.ways[0].auth,
              },
            ]
          : [];
      }),
    [groups, cut],
  );
  const team = useTeamProjects(owners);
  const reading =
    (accounts?.some((a) => a.state === 'reading') ?? true) || team.looking;
  const slow = useSlow(reading);
  const back = (
    <button type="button" className="btn" onClick={onBack}>
      Back
    </button>
  );

  if (signing || accounts?.length === 0)
    return (
      <SignInPage
        title="Sign in to find your team’s projects"
        sub="Shellie looks for projects that are shared with you on GitHub."
        steps={JOIN_STEPS}
        map={<JoinPicture />}
        onSignedIn={(auth) => {
          setSigning(false);
          signedIn(auth);
        }}
        onBack={signing && accounts?.length ? () => setSigning(false) : onBack}
      />
    );

  const hidden = (accounts ?? []).flatMap((a) => a.blocked);
  if (blocked)
    return (
      <Blocked
        blocked={blocked}
        onCheck={async () => {
          const answers = await Promise.all((accounts ?? []).map(read));
          const solved =
            answers.some((a) => a !== null) &&
            !answers.some((a) => a?.some((b) => b.owner === blocked.owner));
          if (solved) setBlocked(null);
          return solved;
        }}
        onBack={() => setBlocked(null)}
      />
    );
  const failed = (accounts ?? []).filter((a) => a.state === 'failed');
  const trouble = (
    <>
      <BlockedLines blocked={hidden} onOpen={setBlocked} />
      {failed.map((a) => (
        <AccountTrouble
          key={a.key}
          account={a}
          onAgain={() => void read(a)}
          onFixed={(said) => {
            notify('info', said);
            void reload();
          }}
        />
      ))}
      {team.failed && (
        <section role="status" className="card set-up-box set-up-ask">
          <div className="set-up-note">
            <span>
              <strong>Shellie could not look everywhere</strong>
              <br />
              <span className="muted">
                GitHub did not answer for all of it, so a project may be
                missing.
              </span>
            </span>
            <button type="button" className="btn" onClick={team.again}>
              Try again
            </button>
          </div>
        </section>
      )}
    </>
  );
  const start = (
    <p className="muted">
      Is nobody using Shellie yet?{' '}
      <button
        type="button"
        className="link"
        onClick={() => {
          const s = useStore.getState().screen;
          go({
            ...(s.kind === 'add-project' ? s : { kind: 'add-project' }),
            step: 'choose',
          });
        }}
      >
        Start the project yourself
      </button>
    </p>
  );
  const another = (
    <button type="button" className="link" onClick={() => setSigning(true)}>
      Sign in with another account
    </button>
  );

  if (!reading && team.brains.length === 0 && !team.failed && !failed.length) {
    const names = groups.map((g) => g.owner);
    return (
      <SetUpPage
        title="Shellie did not find your team’s project"
        sub={`${names.length ? `It looked in ${andList(names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} more`] : names)}. ` : ''}${hidden.length ? 'Not everything is shown to Shellie.' : 'It may be there without being shared with you.'}`}
        at={0}
        steps={JOIN_STEPS}
        map={<JoinPicture />}
        actions={back}
      >
        <BlockedLines blocked={hidden} onOpen={setBlocked} />
        <AskForLink from={from} main />
        <p className="muted">Is it of another account? {another}</p>
        {start}
      </SetUpPage>
    );
  }

  const here = (b: TeamBrain) => joinedAs(local, identityOf(b.joinLink));
  const only = team.brains.length === 1;
  return (
    <SetUpPage
      title="Your team’s projects"
      sub="These are shared with you on GitHub. Joining changes nothing for your team."
      at={0}
      steps={JOIN_STEPS}
      map={<JoinPicture />}
      actions={back}
    >
      {trouble}
      {reading && (
        <>
          <div role="status">
            {slow
              ? 'GitHub is slow to answer. With a link from a colleague you need not wait.'
              : 'Looking for your team’s projects…'}
          </div>
          {team.brains.length === 0 && <ChoiceSkeleton />}
        </>
      )}
      {team.brains.length > 0 && (
        <ul className="card set-up-list">
          {team.brains.map((b) => {
            const mine = here(b);
            return (
              <li key={b.joinLink}>
                <span className="grow">
                  <strong>{b.project}</strong>
                  <span className="muted">
                    {mine
                      ? 'On this computer already'
                      : [ownerOf(b), andList(b.repositories.map((r) => r.name))]
                          .filter(Boolean)
                          .join(' · ')}
                  </span>
                </span>
                {mine ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      useStore.getState().setConnectionId(mine);
                      go({ kind: 'project' });
                    }}
                  >
                    Open {b.project}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={only ? 'btn btn-primary' : 'btn'}
                    onClick={() =>
                      go(joinOf(b.joinLink, from, useStore.getState().screen))
                    }
                  >
                    Join {b.project}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <details className="choice-more">
        <summary>Not here? Ask a colleague for the link</summary>
        <div className="set-up-more">
          <AskForLink from={from} />
          <p className="muted">Is it of another account? {another}</p>
          {start}
        </div>
      </details>
    </SetUpPage>
  );
}

/** What to send a colleague, ready to copy, and the box for what comes back. */
function AskForLink({
  from,
  main = false,
}: {
  from?: 'get-started';
  /** Nothing else on the page is the main button. */
  main?: boolean;
}) {
  const go = useStore((s) => s.go);
  const id = useId();
  const { copied, copy } = useCopied();
  const [link, setLink] = useState('');
  const good = isJoinLink(link);
  return (
    <section className="card set-up-box">
      <h2>Ask your colleague for the link</h2>
      <blockquote className="set-up-message">{ASK}</blockquote>
      <div className="set-up-buttons">
        <button
          type="button"
          className={good || !main ? 'btn' : 'btn btn-primary'}
          onClick={() => void copy(ASK)}
        >
          {copied === null ? 'Copy message' : 'Copied'}
        </button>
      </div>
      <form
        className="start-link"
        onSubmit={(e) => {
          e.preventDefault();
          if (good) go(joinOf(link.trim(), from, useStore.getState().screen));
        }}
      >
        <input
          className={`field${link.trim() && !good ? ' is-wrong' : ''}`}
          type="text"
          aria-label="Link from a colleague"
          aria-describedby={id}
          placeholder="Paste the link here when you have it"
          autoComplete="off"
          spellCheck={false}
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        <button
          type="submit"
          className={good ? 'btn btn-primary' : 'btn'}
          disabled={!good}
        >
          Join
        </button>
      </form>
      {link.trim() && !good && (
        <p id={id} role="status" className="connect-warn">
          This is not a link Shellie knows. It starts with shellie://join.
        </p>
      )}
    </section>
  );
}
