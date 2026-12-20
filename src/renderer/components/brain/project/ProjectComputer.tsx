import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { FetchState } from '../../../../shared/projectFetch';
import type { ReportLine } from '../../../../shared/projectReport';
import { useStore } from '../../../store';
import { SetupTerminal } from '../../setup/SetupTerminal';
import { useSetup } from '../../setup/useSetup';
import { useSetupFix } from '../../setup/useSetupFix';
import { Loading } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import {
  AGAIN_FAILED,
  COMPUTER_INFO,
  groupLines,
  markOf,
  NO_REPORT,
  NOT_CHECKED,
  stateWord,
} from './projectComputerLines';
import { useLineFix, type FixContext } from './ProjectComputerFix';
import { useProjectReport } from './useProjectReport';

const MARK: Record<ReturnType<typeof markOf>, [string, string]> = {
  ok: ['setup-mark is-ok', '✓'],
  problem: ['setup-mark is-problem', '!'],
  ring: ['setup-mark', ''],
  self: ['setup-mark is-self', '?'],
  quiet: ['setup-mark is-self', ''],
};

/** One line: its mark with the state in words for a screen reader, main's sentence, and its fix. */
function Line({ line, ctx }: { line: ReportLine; ctx: FixContext }) {
  const { action, below } = useLineFix(line, ctx);
  const kind = markOf(line);
  const [className, glyph] = MARK[kind];
  return (
    <li className={kind === 'problem' ? 'setup-line is-problem' : 'setup-line'}>
      <span className={className} aria-hidden="true">
        {glyph}
      </span>
      <div className="setup-line-body">
        <div>
          <span className="visually-hidden">{stateWord(line)}: </span>
          <span>{line.text}</span>
        </div>
        {below}
      </div>
      {action}
    </li>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    // A group, not a region: the Project view's own cards are the regions named Project and Repository ….
    <div role="group" aria-label={name} className="setup-group">
      <h4 className="setup-group-title small muted">{name}</h4>
      <ul className="setup-lines">{children}</ul>
    </div>
  );
}

type Props = {
  connectionId: string | null;
  brainId: string;
  fetches: Record<string, FetchState>;
};

/**
 * "This computer" at the top of the Project view: what this computer still lacks to work on the project, from the
 * report main builds. One summary line, folded when everything is ready and open otherwise (the person can fold and
 * unfold it; not remembered); the lines in groups, each with its fix; Check again reads everything fresh while the old
 * lines stay. `connectionId` null: nothing is read yet (the view is hidden). Its state starts anew per connection.
 */
export function ProjectComputer(props: Props) {
  return <Section key={props.connectionId ?? ''} {...props} />;
}

function Section({ connectionId, brainId, fetches }: Props) {
  const { report, failed, checking, againFailed, again } = useProjectReport(
    connectionId,
    brainId,
  );
  const setup = useSetup({ run: false });
  const setupFix = useSetupFix(setup.report);
  // The person's fold, for as long as the view is open; null follows the summary.
  const [folded, setFolded] = useState<boolean | null>(null);
  const linesId = useId();
  // A fix run from this card ended and the setup check looked again: the report looks again too (the tools fresh).
  const seenSetup = useRef(setup.report);
  const fixDone = setupFix.run !== null && !setupFix.busy;
  useEffect(() => {
    if (setup.report === seenSetup.current) return;
    seenSetup.current = setup.report;
    if (fixDone) again();
  }, [setup.report, fixDone, again]);
  if (!connectionId) return null;
  if (report === null)
    return <p className="brain-project-note muted small">{NO_REPORT}</p>;
  const checkAgain = () => {
    trackBrain('project-computer-again');
    again();
  };
  const summary = report ? report.summary : null;
  const open = folded === null ? !!summary?.open : !folded;
  const ctx: FixContext = { connectionId, brainId, fetches, setup: setupFix };
  const g = report ? groupLines(report.lines) : null;
  const lines = (ls: ReportLine[]) =>
    ls.map((l) => <Line key={l.id} line={l} ctx={ctx} />);
  return (
    <section
      className="brain-project-card project-computer"
      aria-label="This computer"
    >
      <div className="brain-project-card-head">
        <h3>This computer</h3>
        <span className="small">
          {summary ? summary.text : failed ? NOT_CHECKED : null}
        </span>
        <span className="brain-project-spacer" />
        {summary && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-expanded={open}
            aria-controls={linesId}
            onClick={() => setFolded(open)}
          >
            {open ? 'Hide what was checked' : 'Show what was checked'}
          </button>
        )}
        {(report || failed) && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={checking}
            onClick={checkAgain}
          >
            {checking ? 'Checking…' : 'Check again'}
          </button>
        )}
      </div>
      {againFailed && report && (
        <p className="brain-project-note muted small">{AGAIN_FAILED}</p>
      )}
      {report === undefined && !failed && (
        <Loading text="Looking at this computer…" />
      )}
      {g && (
        <div className="project-computer-lines" id={linesId} hidden={!open}>
          {open && (
            <>
              {g.project.length > 0 && (
                <Group name="Project">{lines(g.project)}</Group>
              )}
              {g.repositories.length > 0 && (
                <Group name="Repositories">
                  {g.repositories.map((r) => (
                    <li key={r.key} className="project-computer-repository">
                      <ul className="project-computer-needs">
                        {r.line && <Line line={r.line} ctx={ctx} />}
                        {lines(r.needs)}
                      </ul>
                    </li>
                  ))}
                </Group>
              )}
              {g.agent.length > 0 && (
                <Group name="Agent">{lines(g.agent)}</Group>
              )}
              {g.bots.length > 0 && <Group name="Bots">{lines(g.bots)}</Group>}
              <p className="muted small">{COMPUTER_INFO}</p>
            </>
          )}
        </div>
      )}
      {setupFix.run && (
        <SetupTerminal
          run={setupFix.run}
          report={setup.report}
          fixes={setupFix.fixes}
          tries={setupFix.tries}
          onStop={setupFix.stop}
          onClose={setupFix.close}
          onRun={setupFix.start}
          onCheckAgain={(id) => {
            setupFix.checkAgain(id);
            setup.again();
          }}
        />
      )}
    </section>
  );
}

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
