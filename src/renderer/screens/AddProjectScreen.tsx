import { useEffect, useState } from 'react';
import { api } from '../api';
import { AddSteps } from '../components/addProject/AddSteps';
import {
  ChooseRepositories,
  type Added,
} from '../components/addProject/ChooseRepositories';
import { FindTeam } from '../components/addProject/FindTeam';
import { HowATaskGoes } from '../components/addProject/HowATaskGoes';
import { SetUpPage } from '../components/addProject/SetUpPage';
import { StartChoice } from '../components/addProject/StartChoice';
import { useStore, type Screen } from '../store';

/**
 * Add a project: does the team use Shellie for it already? Then its link, or its name in a list; else the repositories
 * it starts with. Azure DevOps goes on to its own page for now.
 */
export function AddProjectScreen() {
  const go = useStore((s) => s.go);
  const screen = useStore((s) => s.screen);
  const none = useStore((s) => s.connections.length === 0);
  const [added, setAdded] = useState<Added | null>(null);
  const [tour, setTour] = useState(false);

  // Leaving drops a sign-in under way, or one no project was made with; main ignores it when there is none.
  useEffect(
    () => () =>
      void api()
        .invoke('github:connect:cancel')
        .catch(() => undefined),
    [],
  );

  if (screen.kind !== 'add-project') return null;
  const { step, link, into: _into, ...rest } = screen;
  const start: Screen =
    screen.from === 'get-started' ? { kind: 'get-started' } : rest;
  const cancel = () =>
    go(
      screen.returnTo ??
        (none
          ? { kind: 'home' }
          : { kind: 'settings', scope: 'user', section: 'ado' }),
    );

  if (added)
    return (
      <SetUpPage title={`Setting up ${added.connection.project}`} at={1}>
        <AddSteps
          connection={added.connection}
          choice={added.repositories[0]}
          onOpen={() => {
            useStore.getState().setConnectionId(added.connection.id);
            go({ kind: 'project' });
          }}
        />
      </SetUpPage>
    );
  if (step === 'choose')
    return (
      <ChooseRepositories
        link={link}
        onAdded={setAdded}
        onBack={() => go(start)}
      />
    );
  if (step === 'find') return <FindTeam onBack={() => go(start)} />;
  if (tour) return <HowATaskGoes onStart={() => setTour(false)} />;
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
          <button type="button" className="link" onClick={() => setTour(true)}>
            see how a task goes
          </button>
          .
        </p>
      )}
    </SetUpPage>
  );
}
