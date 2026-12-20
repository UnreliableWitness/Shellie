import { useActiveBrains } from '../../../hooks/useBrains';
import { useStore } from '../../../store';
import { newTaskComputerNote } from './projectComputerLines';
import { useKeptProjectReport } from './useKeptProjectReport';

/**
 * One quiet line on the New task screen when this computer lacks something for the repository the task starts in. It
 * reads the report main has kept and never builds or waits for one; it never blocks Start.
 */
export function NewTaskComputerLine({
  connectionId,
  repoId,
}: {
  connectionId: string | null;
  repoId: string;
}) {
  const report = useKeptProjectReport(connectionId);
  const brains = useActiveBrains();
  const go = useStore((s) => s.go);
  const note = newTaskComputerNote(report, repoId);
  const brain = brains.find((b) => b.connectionId === connectionId);
  if (!note || !brain) return null;
  return (
    <p className="muted small form-grid-full" data-testid="nt-computer-line">
      {note.text}{' '}
      <button
        type="button"
        className="link"
        onClick={() =>
          go({ kind: 'brain', brainId: brain.id, focus: 'project' })
        }
      >
        See what is missing
      </button>
    </p>
  );
}
