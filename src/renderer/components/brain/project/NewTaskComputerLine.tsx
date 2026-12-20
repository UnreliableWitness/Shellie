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
  const go = useStore((s) => s.go);
  const note = newTaskComputerNote(report, repoId);
  if (!note || !report) return null;
  // The brain the report was built from: "See what is missing" shows the same lines.
  const brainId = report.brainId;
  return (
    <p className="muted small form-grid-full" data-testid="nt-computer-line">
      {note.text}{' '}
      <button
        type="button"
        className="link"
        onClick={() => go({ kind: 'brain', brainId, focus: 'project' })}
      >
        See what is missing
      </button>
    </p>
  );
}
