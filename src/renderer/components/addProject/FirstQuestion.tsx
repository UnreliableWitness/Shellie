import { useStore } from '../../store';
import { StartChoice } from './StartChoice';

/** What a page of the project shows while there is none: the question adding one starts with. */
export function FirstQuestion() {
  const go = useStore((s) => s.go);
  return (
    <section className="first-question" aria-label="Add your first project">
      <div>
        <h2>Is your team already using Shellie?</h2>
        <p className="muted">
          Not sure? Ask a colleague, or sign in and let Shellie look.
        </p>
      </div>
      <StartChoice />
      <p className="muted">
        First{' '}
        <button
          type="button"
          className="link"
          onClick={() =>
            go({
              kind: 'add-project',
              step: 'tour',
              returnTo: useStore.getState().screen,
            })
          }
        >
          see how a task goes
        </button>
        .
      </p>
    </section>
  );
}
