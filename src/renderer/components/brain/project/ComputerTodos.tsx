import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { FetchState } from '../../../../shared/projectFetch';
import type { ReportLine } from '../../../../shared/projectReport';
import { isProblem } from '../../../../shared/setup';
import { useStore } from '../../../store';
import { SetupTerminal } from '../../setup/SetupTerminal';
import { fixText } from '../../setup/setupWords';
import { useSetup } from '../../setup/useSetup';
import { useSetupFix } from '../../setup/useSetupFix';
import { Loading } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { plural } from '../../../../shared/text';
import { AGAIN_FAILED, NO_REPORT, NOT_CHECKED } from './projectComputerLines';
import { useLineFix, type FixContext } from './ProjectComputerFix';
import { checkTag, heading, restOf, todosOf, type Todo } from './projectTodos';
import { useProjectReport } from './useProjectReport';

/** What Shellie checks, said once under what was checked, in the screen's words. */
const TODOS_INFO =
  "Shellie checks the tracker's sign-in, the parts and the tools it knows. It runs nothing a page names.";

/** The lead while a part is not downloaded: its tools are checked only once it is here. */
const DOWNLOAD_LEAD = 'Shellie checks what a part needs once it is downloaded.';

/** What the status line says when nothing is left to do. */
const READY = 'This computer is ready';

const checkingNow = (lines: readonly ReportLine[]) =>
  lines.some((l) => l.state === 'checking');

type Mark = 'fine' | 'unchecked' | 'yours';
const MARK_WORDS: Record<Mark, string> = {
  fine: 'Fine',
  unchecked: 'Could not check',
  yours: 'Check yourself',
};

/** A small mark for a checked line: a check, a question mark or a person-check, in the theme's colours. */
function MarkIcon({ mark, label }: { mark: Mark; label: string | null }) {
  return (
    <span className={`computer-mark computer-mark-${mark}`}>
      <svg
        viewBox="0 0 16 16"
        width="14"
        height="14"
        aria-hidden="true"
        focusable="false"
      >
        {mark === 'fine' && (
          <path
            d="M3 8.5l3.2 3L13 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {mark === 'unchecked' && (
          <>
            <path
              d="M5.8 6.2a2.3 2.3 0 1 1 3.4 2c-.8.5-1.2.9-1.2 1.8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <circle cx="8" cy="12.4" r="0.9" fill="currentColor" />
          </>
        )}
        {mark === 'yours' && (
          <>
            <circle
              cx="6"
              cy="5"
              r="2.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <path
              d="M2 13c0-2.2 1.8-3.6 4-3.6 1 0 1.9.3 2.5.8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M9.5 11.5l1.7 1.7 3-3.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
      </svg>
      {label && <span className="visually-hidden">{label} </span>}
    </span>
  );
}

/** How many cards show before "Show all N". */
const FIRST = 6;

type Props = {
  connectionId: string | null;
  brainId: string;
  /** The fetch queue's states of the connection's repositories, by identity. */
  fetches: Record<string, FetchState>;
  /** Leave out on a failed download's card: the screen's editor does it, so the map and the part follow. */
  onLeaveOut: (identity: string) => void;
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

function Todos({ connectionId, brainId, fetches, onLeaveOut }: Props) {
  const { report, failed, checking, againFailed, again } = useProjectReport(
    connectionId,
    brainId,
  );
  const go = useStore((s) => s.go);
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
  // A card that had the focus went away (its to-do is done): the focus goes to the heading or the status line, not to the page's top.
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
  // What every project needs and the report does not look at: git, and who you are in it.
  const basics = (setup.report?.checks ?? [])
    .filter((c) => c.needed && isProblem(c.state) && c.id.startsWith('git'))
    .map((c) => c.id);
  const count = todos.length + (basics.length > 0 ? 1 : 0);
  const title = report ? heading(count, lines) : NOT_CHECKED;
  // Nothing to do (and not still checking): the top is one status line, with the things to check yourself as tags.
  const status = !!report && count === 0 && !checkingNow(lines);
  const lead = !report
    ? null
    : todos.some(isDownload)
      ? DOWNLOAD_LEAD
      : count > 0
        ? `Do these and you can work on every part of ${name}.`
        : null;
  const checkedCount =
    rest.fine.length + rest.unchecked.length + rest.yours.length;
  const open = shown ?? (count === 0 && rest.unchecked.length > 0);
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
  const checked: { line: ReportLine; mark: Mark }[] = [
    ...rest.fine.map((line) => ({ line, mark: 'fine' as const })),
    ...rest.unchecked.map((line) => ({ line, mark: 'unchecked' as const })),
    ...rest.yours.map((line) => ({ line, mark: 'yours' as const })),
  ];

  return (
    <section className="computer-todos" aria-label="This computer">
      <div className="computer-todos-head">
        {report === undefined && !failed ? (
          <Loading text="Looking at this computer…" />
        ) : (
          <div className="computer-todos-words">
            {status ? (
              <h2 ref={head} tabIndex={-1} className="computer-todos-status">
                <MarkIcon
                  mark={title === READY ? 'fine' : 'unchecked'}
                  label={null}
                />
                {title === READY ? `${title} for ${name}.` : `${title}.`}
              </h2>
            ) : (
              <h2 ref={head} tabIndex={-1}>
                {title}
              </h2>
            )}
            {lead && <p className="muted">{lead}</p>}
            {status && rest.yours.length > 0 && (
              <div className="computer-todos-yours">
                <span>
                  {plural(rest.yours.length, 'thing')} to check yourself:
                </span>
                <ul className="computer-todos-tags">
                  {rest.yours.map((l) => (
                    <li key={l.id}>{checkTag(l)}</li>
                  ))}
                </ul>
              </div>
            )}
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
                {open
                  ? 'Hide what was checked'
                  : `Show what was checked (${checkedCount})`}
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
      {report && count > 0 && (
        <div className="computer-todos-grid">
          {basics.length > 0 && (
            <div role="group" aria-label="Set up git" className="computer-todo">
              <div className="computer-todo-words">
                <h3>Set up git</h3>
                <p className="muted">{fixText(setup.report!, basics)}</p>
              </div>
              <div className="computer-todo-action">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => go({ kind: 'computer', from: 'home' })}
                >
                  Fix
                </button>
              </div>
            </div>
          )}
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
              <ul
                className="computer-todos-lines"
                aria-label="What was checked"
              >
                {checked.map(({ line, mark }) => (
                  <li key={line.id}>
                    <MarkIcon mark={mark} label={MARK_WORDS[mark]} />
                    <span>{line.text}</span>
                  </li>
                ))}
              </ul>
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
  // The focus was last in this card and the person did not take it elsewhere. Chromium takes it off a button that is
  // disabled (Download, while main is asked) or goes (Download makes way for the progress) without a blur, and it is on
  // the page's top long before the card is done.
  const held = useRef(false);
  // Runs while the card is still in the page: whether it holds the focus can still be seen.
  useLayoutEffect(() => {
    const el = box.current;
    return () => {
      const at = document.activeElement;
      if (el?.contains(at) || (held.current && at === document.body))
        gone.current();
    };
  }, []);
  return (
    <div
      ref={box}
      role="group"
      aria-label={todo.title}
      className="computer-todo"
      onFocus={() => (held.current = true)}
      onBlur={(e) => {
        // A blur of a control that can no longer hold the focus is not the person leaving; nor is one that leaves
        // it where it was (the window went to the back).
        const el = e.target;
        held.current =
          document.activeElement === el ||
          !el.isConnected ||
          el.matches(':disabled');
      }}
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
