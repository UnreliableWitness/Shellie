import { useEffect, useRef } from 'react';
import { parseRepoJoin } from '../../../shared/brainShare';
import { api } from '../../api';
import { useStore } from '../../store';
import { JoinPicture } from '../projectMap/ProjectMap';
import { JOIN_STEPS } from './SetUpPage';
import { SignInPage } from './SignInPage';
import { joinOf } from './TeamHasIt';

const NEXT = [
  ['You sign in', 'Once, with your own account.'],
  [
    'Shellie gets everything',
    'The brain, the repositories and their settings.',
  ],
  ['You answer what is left', 'For example: may these commands run.'],
];

/** The sign-in for a colleague's link, before the join: one for the brain and for the project it makes. */
export function JoinSignIn({
  link,
  onBack,
}: {
  link: string;
  onBack: () => void;
}) {
  const go = useStore((s) => s.go);
  const from = useStore((s) =>
    s.screen.kind === 'add-project' ? s.screen.from : undefined,
  );
  const owner = parseRepoJoin(link)?.owner;
  const join = () => {
    const { via: _card, ...to } = joinOf(link, from);
    go(to);
  };
  // Signed in a page ago: straight on.
  const on = useRef(join);
  on.current = join;
  useEffect(() => {
    let live = true;
    api()
      .invoke('github:connect:held')
      .then(
        (login) => live && login && on.current(),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, []);
  return (
    <SignInPage
      title="Sign in to open the project"
      sub={
        <>
          The link leads to a project of <strong>{owner}</strong> on GitHub.
          Only people with access can open it.
        </>
      }
      owner={owner}
      steps={JOIN_STEPS}
      map={<JoinPicture />}
      about={
        <section className="card set-up-box">
          <h2>What happens next</h2>
          <ol>
            {NEXT.map(([what, how]) => (
              <li key={what}>
                <strong>{what}</strong>
                <br />
                <span className="muted">{how}</span>
              </li>
            ))}
          </ol>
        </section>
      }
      onToken={join}
      onSignedIn={join}
      onBack={onBack}
    />
  );
}
