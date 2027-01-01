import { useStore } from '../../store';
import { unfinishedSetUp } from '../../onboardingState';

/** The project whose Set up is not finished, its id; `only`: of that project. */
export const useUnfinished = (only?: string): string | null =>
  useStore((s) =>
    s.settings
      ? unfinishedSetUp(
          s.settings,
          only ? s.connections.filter((c) => c.id === only) : s.connections,
        )
      : null,
  );

/** The way back to a Set up that was left half way; nothing without one. */
export function UnfinishedBand({ only }: { only?: string }) {
  const go = useStore((s) => s.go);
  const id = useUnfinished(only);
  const name = useStore((s) => s.connections.find((c) => c.id === id)?.project);
  if (!id) return null;
  return (
    <section className="home-band" aria-label="Unfinished set-up">
      <div className="unfinished-band">
        <span>
          <strong>Setting up {name} is not finished</strong>
          <br />
          <span className="muted">
            Shellie shows what is here and what it still needs from you.
          </span>
        </span>
        <button
          type="button"
          className="btn"
          onClick={() =>
            go({ kind: 'add-project', step: 'set-up', project: id })
          }
        >
          Go on
        </button>
      </div>
    </section>
  );
}
