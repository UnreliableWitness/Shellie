import { useEffect } from 'react';
import { api } from '../api';
import { ChooseRepositories } from '../components/addProject/ChooseRepositories';
import { FindTeam } from '../components/addProject/FindTeam';
import { HowATaskGoes } from '../components/addProject/HowATaskGoes';
import { JoinSignIn } from '../components/addProject/JoinSignIn';
import { ProjectMade } from '../components/addProject/ProjectMade';
import { SetUpPage } from '../components/addProject/SetUpPage';
import { SetUpProject } from '../components/addProject/SetUpProject';
import { StartChoice } from '../components/addProject/StartChoice';
import { keepsSignIn } from '../openAddProject';
import { useStore, type Screen } from '../store';

/**
 * Add a project: does the team use Shellie for it already? Then its link, or its name in a list; else the repositories
 * it starts with. Azure DevOps goes on to its own page for now.
 */
export function AddProjectScreen() {
  const go = useStore((s) => s.go);
  const screen = useStore((s) => s.screen);
  const none = useStore((s) => s.connections.length === 0);
  const made = useStore((s) => {
    const id = s.screen.kind === 'add-project' ? s.screen.project : undefined;
    return s.connections.find((c) => c.id === id);
  });
  const to = useStore((s) => {
    const id = s.screen.kind === 'add-project' ? s.screen.into : undefined;
    return s.connections.find((c) => c.id === id && c.github);
  });

  // Leaving drops a sign-in under way, or one no project was made with; main ignores it when there is none. A
  // step back, or on to a join, keeps it: nobody signs in twice.
  useEffect(
    () => () => {
      if (keepsSignIn(useStore.getState().screen)) return;
      void api()
        .invoke('github:connect:cancel')
        .catch(() => undefined);
    },
    [],
  );

  if (screen.kind !== 'add-project') return null;
  const { step, link, into: _into, project: _project, ...rest } = screen;
  const start: Screen =
    screen.from === 'get-started' ? { kind: 'get-started' } : rest;
  const cancel = () =>
    go(
      screen.returnTo ??
        (none
          ? { kind: 'home' }
          : { kind: 'settings', scope: 'user', section: 'ado' }),
    );

  if (made && step === 'set-up')
    return <SetUpProject key={made.id} connection={made} />;
  if (made && step === 'ready')
    return <ProjectMade key={made.id} connection={made} />;
  if (to && step === 'choose') {
    const back = () => {
      useStore.getState().setConnectionId(to.id);
      go(screen.returnTo ?? { kind: 'project' });
    };
    return (
      <ChooseRepositories
        key={to.id}
        to={to}
        link={link}
        onAdded={back}
        onBack={back}
      />
    );
  }
  if (step === 'choose')
    return (
      <ChooseRepositories
        link={link}
        onAdded={(connection) =>
          go({ kind: 'add-project', step: 'set-up', project: connection.id })
        }
        onBack={() => go(start)}
      />
    );
  if (step === 'find') return <FindTeam onBack={() => go(start)} />;
  if (step === 'join' && link)
    return <JoinSignIn link={link} onBack={() => go(start)} />;
  if (step === 'tour')
    return (
      <HowATaskGoes
        onStart={() => go(start)}
        onBack={() => go(screen.returnTo ?? start)}
      />
    );
  return (
    <SetUpPage
      title="Add a project"
      sub="Is your team already using Shellie for it?"
      actions={
        <button type="button" className="btn" onClick={cancel}>
          Cancel
        </button>
      }
    >
      <StartChoice />
      {none && (
        <p className="muted">
          First{' '}
          <button
            type="button"
            className="link"
            onClick={() => go({ ...rest, step: 'tour' })}
          >
            see how a task goes
          </button>
          .
        </p>
      )}
    </SetUpPage>
  );
}
