import { projectBrainOf, projectReady } from '../../../../shared/brain';
import type { Connection } from '../../../../shared/types';
import { ComputerSummary } from '../../../components/brain/project/ComputerSummary';
import { useActiveBrains } from '../../../hooks/useBrains';
import { newBrain } from '../../../newBrain';
import { useStore } from '../../../store';

/** What these settings are not: the project itself, which the brain defines for everyone. With the way there. */
export function ProjectHead({
  connection,
  active,
}: {
  connection: Connection;
  active: boolean;
}) {
  const go = useStore((s) => s.go);
  // The project's brain, by the one rule the New task screen and the project report use.
  const brain = projectBrainOf(
    useActiveBrains(),
    connection.id,
    connection.project,
  );
  return (
    <div className="settings-project-head">
      <div>
        <strong>{connection.project}</strong>
        <p className="small muted">
          {brain
            ? 'The brain says what this project is, for everyone. These settings are for this computer only.'
            : 'These settings are for this computer only. What the project is, for everyone, goes in its brain, and it has none here yet.'}
        </p>
        {brain && projectReady(brain) && (
          <ComputerSummary
            connectionId={active ? connection.id : null}
            brainId={brain.id}
          />
        )}
      </div>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() =>
          go(
            brain
              ? { kind: 'brain', brainId: brain.id, focus: 'project' }
              : newBrain(connection.id),
          )
        }
      >
        {brain ? 'Open in the brain' : 'Make a brain'}
      </button>
    </div>
  );
}
