import { useState } from 'react';
import type { GithubAuth } from '../../../shared/ipc';
import { useStore } from '../../store';
import { GithubSignInStep } from '../connect/GithubSignInStep';
import { SetUpPage } from './SetUpPage';
import type { ReactNode } from 'react';

/** Signing in on the way to a project: what GitHub will ask and why, then the code. */
export function SignInPage({
  title = 'Where is your code?',
  sub = 'Sign in once, and choose from your own repositories.',
  error = null,
  owner,
  steps,
  map,
  about,
  onToken,
  onSignedIn,
  onBack,
}: {
  title?: string;
  sub?: ReactNode;
  error?: string | null;
  owner?: string;
  steps?: string[];
  map: ReactNode;
  /** In place of what signing in asks: the page is then only for GitHub. */
  about?: ReactNode;
  /** Takes the person to where a token is typed; absent: typed here. */
  onToken?: () => void;
  onSignedIn: (auth: GithubAuth) => void;
  onBack: () => void;
}) {
  const go = useStore((s) => s.go);
  const from = useStore((s) =>
    s.screen.kind === 'add-project' ? s.screen.from : undefined,
  );
  const [code, setCode] = useState(false);
  return (
    <SetUpPage
      title={code ? 'Paste this code on GitHub' : title}
      sub={code ? 'Then choose Authorize. Shellie goes on by itself.' : sub}
      at={0}
      steps={steps}
      map={map}
      actions={
        !code && (
          <button type="button" className="btn" onClick={onBack}>
            Back
          </button>
        )
      }
    >
      <GithubSignInStep
        error={error}
        owner={owner}
        onSignedIn={onSignedIn}
        onCode={setCode}
        onTokenWay={onToken}
        beside={
          about ? undefined : (
            <button
              type="button"
              className="btn"
              onClick={() =>
                go({
                  kind: 'connect',
                  from: from ?? 'settings',
                  provider: 'azure-devops',
                })
              }
            >
              Azure DevOps
            </button>
          )
        }
        about={
          about ?? (
            <section className="card set-up-box">
              <ul>
                <li>
                  <strong>Signing in downloads nothing.</strong>{' '}
                  <span className="muted">
                    You choose the repositories next.
                  </span>
                </li>
                <li>
                  <strong>
                    GitHub will ask for access to your repositories and boards.
                  </strong>{' '}
                  <span className="muted">
                    Shellie changes something there only for what you start or
                    turn on.
                  </span>
                </li>
                <li>
                  <strong>Your sign-in stays on this computer,</strong>{' '}
                  <span className="muted">encrypted.</span>
                </li>
              </ul>
            </section>
          )
        }
        footer={
          about ? undefined : (
            <p className="muted">
              Code somewhere else? Shellie works with GitHub and Azure DevOps
              only.
            </p>
          )
        }
      />
    </SetUpPage>
  );
}
