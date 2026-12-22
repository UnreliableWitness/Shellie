import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { FetchState } from '../../../../shared/projectFetch';
import type { ReportLine } from '../../../../shared/projectReport';
import { useStore } from '../../../store';
import { SetupTerminal } from '../../setup/SetupTerminal';
import { useSetup } from '../../setup/useSetup';
import { useSetupFix } from '../../setup/useSetupFix';
import { Loading } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { AGAIN_FAILED, NO_REPORT, NOT_CHECKED } from './projectComputerLines';
import { useLineFix, type FixContext } from './ProjectComputerFix';
import { heading, restOf, todosOf, type Todo } from './projectTodos';
import { useProjectReport } from './useProjectReport';

/** What Shellie checks, said once under what was checked, in the screen's words. */
export const TODOS_INFO =
  "Shellie checks the tracker's sign-in, the parts and the tools it knows. It runs nothing a page names.";

/** The lead while a part is not downloaded: its tools are checked only once it is here. */
export const DOWNLOAD_LEAD =
  'Shellie checks what a part needs once it is downloaded.';

/** How many cards show before "Show all N". */
const FIRST = 6;

type Props = {
  connectionId: string | null;
  brainId: string;
  /** The fetch queue's states of the connection's repositories, by identity. */
  fetches: Record<string, FetchState>;
  /** Leave out on a failed download's card: the screen's editor does it, so the map and the part follow. */
  onLeaveOut: (identity: string) => void;
  /** The project is still being set up (the first time): a ready computer does not invite a task yet. */
  settingUp?: boolean;
};

/**
 * The top of the Project screen: what is left to set up on this computer, one card per to-do with its one button
 * (`todosOf` makes them from main's report), "Show what was checked" for the lines that are fine, could not be checked
 * or are the person's to check, and Check again, which keeps the old answers until the fresh ones arrive. An install
 * opens its terminal under the cards. Bots are never a to-do: "good to know" says them. `connectionId` null: nothing
 * is read (the view is hidden). Its state starts anew per connection.
 */
export function ComputerTodos(props: Props) {
  return <Todos key={props.connectionId ?? ''} {...props} />;
}

/** A download: a part that is not here, being downloaded, or whose download failed (not a fork's question). */
const isDownload = (t: Todo) =>
  t.lines[0].about === 'repository' && t.lines[0].fix?.kind !== 'confirm-fork';

function Todos({
  connectionId,
  brainId,
  fetches,
  onLeaveOut,
  settingUp = false,
}: Props) {
  const { report, failed, checking, againFailed, again } = useProjectReport(
    connectionId,
    brainId,
  );
  const setup = useSetup({ run: false });
  const setupFix = useSetupFix(setup.report);
  const project = useStore(
    (s) => s.connections.find((c) => c.id === connectionId)?.project,
  );
  // The person's Show or Hide, for as long as the view is open; null follows the report.
  const [shown, setShown] = useState<boolean | null>(null);
  const [all, setAll] = useState(false);
  const restId = useId();
  const head = useRef<HTMLHeadingElement>(null);
  // A card that had the focus went away (its to-do is done): the focus goes to the heading, not to the page's top.
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    head.current?.focus();
  });

  if (!connectionId) return null;
  if (report === null)
    return <p className="brain-project-note muted small">{NO_REPORT}</p>;
  const lines = report?.lines ?? [];
  const todos = report ? todosOf(lines, fetches) : [];
  const rest = restOf(lines);
  const name = project ?? 'this project';
  const title = report ? heading(todos.length, lines) : NOT_CHECKED;
  const lead = !report
    ? null
    : todos.some(isDownload)
      ? DOWNLOAD_LEAD
      : todos.length > 0
        ? `Do these and you can work on every part of ${name}.`
        : title === 'This computer is ready' && !settingUp
          ? `You can start a task on ${name}.`
          : null;
  const open =
    shown ??
    (todos.length === 0 && rest.yours.length + rest.unchecked.length > 0);
  const visible = all ? todos : todos.slice(0, FIRST);
  const ctx: FixContext = {
    connectionId,
    brainId,
    fetches,
    setup: setupFix,
    card: { leaveOut: onLeaveOut },
  };
  const checkAgain = () => {
    trackBrain('project-computer-again');
    again();
  };
  const group = (label: string, ls: ReportLine[]) =>
    ls.length > 0 && (
      <div role="group" aria-label={label} className="computer-todos-rest">
        <h3 className="small muted">{label}</h3>
        <ul>
          {ls.map((l) => (
            <li key={l.id}>{l.text}</li>
          ))}
        </ul>
      </div>
    );

  return (
    <section className="computer-todos" aria-label="This computer">
      <div className="computer-todos-head">
        {report === undefined && !failed ? (
          <Loading text="Looking at this computer…" />
        ) : (
          <div className="computer-todos-words">
            <h2 ref={head} tabIndex={-1}>
              {title}
            </h2>
            {lead && <p className="muted">{lead}</p>}
          </div>
        )}
        {(report || failed) && (
          <div className="computer-todos-actions">
            {report && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-expanded={open}
                aria-controls={restId}
                onClick={() => setShown(!open)}
              >
                {open ? 'Hide what was checked' : 'Show what was checked'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={checking}
              onClick={checkAgain}
            >
              {checking ? 'Checking…' : 'Check again'}
            </button>
          </div>
        )}
      </div>
      {againFailed && report && (
        <p className="brain-project-note muted small">{AGAIN_FAILED}</p>
      )}
      {visible.length > 0 && (
        <div className="computer-todos-grid">
          {visible.map((t) => (
            <Card
              key={t.id}
              todo={t}
              ctx={ctx}
              onGone={() => (refocus.current = true)}
            />
          ))}
        </div>
      )}
      {!all && todos.length > FIRST && (
        <button
          type="button"
          className="btn btn-ghost btn-sm computer-todos-all"
          onClick={() => setAll(true)}
        >
          Show all {todos.length}
        </button>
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
      {report && (
        <div id={restId} className="computer-todos-checked" hidden={!open}>
          {open && (
            <>
              {group('Ready', rest.fine)}
              {group('Shellie could not check these', rest.unchecked)}
              {group('Check these yourself', rest.yours)}
              <p className="muted small">{TODOS_INFO}</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** One to-do: what to do, why, and its one fix (`useLineFix` on the first line, with the card's look). */
function Card({
  todo,
  ctx,
  onGone,
}: {
  todo: Todo;
  ctx: FixContext;
  onGone: () => void;
}) {
  const { action, below } = useLineFix(todo.lines[0], ctx);
  const box = useRef<HTMLDivElement>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  // Runs while the card is still in the page: whether it holds the focus can still be seen.
  useLayoutEffect(() => {
    const el = box.current;
    return () => {
      if (el?.contains(document.activeElement)) gone.current();
    };
  }, []);
  return (
    <div
      ref={box}
      role="group"
      aria-label={todo.title}
      className="computer-todo"
    >
      <div className="computer-todo-words">
        <h3>{todo.title}</h3>
        <p className="muted">{todo.why}</p>
      </div>
      {below}
      {action && <div className="computer-todo-action">{action}</div>}
    </div>
  );
}
