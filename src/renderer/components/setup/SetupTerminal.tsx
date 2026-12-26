import { useEffect, useMemo, useRef } from 'react';
import {
  isProblem,
  SETUP_OWNER_ID,
  SETUP_TERMINAL_ID,
  type SetupCheckId,
  type SetupFix,
  type SetupReport,
  type SetupStep,
} from '../../../shared/setup';
import { TerminalView } from '../TerminalView';
import { ManualWay } from './ManualWay';
import { OUTCOME_TEXT, REOPEN } from './setupWords';
import type { FixRun } from './useSetupFix';

/**
 * The panel under the list where fixes run: the command line over the terminal while a step runs, then how it
 * ended with what to do next. Only Stop and Close: a fix is started again from its line or with Try again.
 */
export function SetupTerminal({
  run,
  report,
  fixes,
  tries,
  onStop,
  onClose,
  onRun,
  onCheckAgain,
}: {
  run: FixRun;
  report: SetupReport | null;
  fixes: SetupFix[];
  tries: Partial<Record<string, number>>;
  onStop: () => void;
  onClose: () => void;
  onRun: (steps: SetupStep[]) => void;
  onCheckAgain: (checkId: SetupCheckId) => void;
}) {
  const box = useRef<HTMLElement>(null);
  // Under a long list: brought into view when it opens and when its terminal shows.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [run.started]);
  const s = run.state;
  const running = s === null || s.running;
  const index = s && s.step > 0 ? s.step - 1 : 0;
  const step = run.steps[index];
  const checkId = s?.checkId ?? step?.checkId ?? null;
  const fix = fixes.find((f) => f.checkId === checkId);
  // The runner says what runs; before its first word, the planned step's.
  const commandLine = s?.commandLine ?? step?.commandLine ?? null;
  const line = report?.checks.find((c) => c.id === checkId);
  // A not-found whose line is fine by now (Check again found it) needs no words.
  const stillMissing = !line || isProblem(line.state);
  const outcome = !running ? s?.outcome : null;
  // Its props never change: the panel's own updates leave the terminal alone.
  const view = useMemo(
    () => (
      <div className="setup-terminal-view">
        <TerminalView
          terminalId={SETUP_TERMINAL_ID}
          taskId={SETUP_OWNER_ID}
          active
          exitBar={false}
        />
      </div>
    ),
    [],
  );

  return (
    <section ref={box} className="setup-terminal" aria-label="Setup terminal">
      <div className="setup-terminal-bar">
        <div className="setup-terminal-what small">
          {running && commandLine && (
            <span className="setup-terminal-command">{`Running: ${commandLine}`}</span>
          )}
          {running && s && s.total > 1 && (
            <span className="muted">{`Step ${s.step} of ${s.total}`}</span>
          )}
          {outcome === 'failed' && (
            <>
              <span>{OUTCOME_TEXT.failed}</span>
              {run.steps.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    onRun(
                      run.steps
                        .slice(index)
                        .map(({ checkId: c, wayId, again }) => ({
                          checkId: c,
                          wayId,
                          ...(again ? { again } : {}),
                        })),
                    )
                  }
                >
                  Try again
                </button>
              )}
              <ManualWay
                url={fix?.manualUrl ?? null}
                commandLine={commandLine}
              />
            </>
          )}
          {(outcome === 'not-found' || outcome === 'handed-off') &&
            stillMissing && (
              <>
                <span>{OUTCOME_TEXT[outcome]}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => checkId && onCheckAgain(checkId)}
                >
                  Check again
                </button>
                {outcome === 'not-found' &&
                  checkId &&
                  (tries[checkId] ?? 0) >= 2 && <span>{REOPEN}</span>}
              </>
            )}
          {outcome === 'cancelled' && <span>{OUTCOME_TEXT.cancelled}</span>}
        </div>
        {running ? (
          <button type="button" className="btn btn-sm" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onClose}
          >
            Close
          </button>
        )}
      </div>
      {run.started && view}
    </section>
  );
}
