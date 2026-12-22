import { useStore } from '../../../store';
import { trackBrain } from '../brainActions';
import { NO_REPORT, NOT_CHECKED } from './projectComputerLines';
import { useProjectReport } from './useProjectReport';

/**
 * The report's summary line, for Settings › project (beside its Open the Project view) and the join screen's last step
 * (`seeMissing`: "See what is missing", which opens the Project view, when the summary is not "Ready"). Nothing while
 * it is read; one quiet sentence when the project has no page yet, or when the report could not be read.
 */
export function ComputerSummary({
  connectionId,
  brainId,
  seeMissing = false,
}: {
  connectionId: string | null;
  brainId: string;
  seeMissing?: boolean;
}) {
  const go = useStore((s) => s.go);
  const { report, failed } = useProjectReport(connectionId, brainId);
  if (failed) return <p className="small muted">{NOT_CHECKED}</p>;
  if (report === undefined) return null;
  if (report === null) return <p className="small muted">{NO_REPORT}</p>;
  const summary = report.summary;
  return (
    <div className="share-row project-computer-summary">
      <span className="small">This computer: {summary.text}</span>
      {/* Not for repositories only being fetched: the join's list above shows them. */}
      {seeMissing && summary.toLookAt && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            trackBrain('project-computer-open');
            go({ kind: 'brain', brainId, focus: 'project' });
          }}
        >
          See what is missing
        </button>
      )}
    </div>
  );
}
