import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type {
  BuildFindingView,
  BuildRoundView,
  BuildTestView,
  BuildView,
} from '../../../shared/buildView';
import { HelpTip } from '../ui';
import { inSentence } from './botWords';
import {
  buildStepRows,
  isGoing,
  minutesShort,
  placeOf,
  STEP_SAID,
  type BuildStepKey,
  type BuildStepRow,
} from './buildWords';
import { useBuildLog, useFollow, useNow } from './useBuild';

/** What the minutes of a build are made of. */
export const MinutesTip = ({ label }: { label: string }) => (
  <HelpTip label={label}>
    <p>
      <strong>Minutes</strong> are how long the building and the reviewing
      agents worked, added up.
    </p>
    <p>
      The setup of the task, the tests Shellie runs itself, and the time the
      build waited are not in it.
    </p>
  </HelpTip>
);

/** What the minutes beside a step are: of that step alone, in the round it is in. */
const StepMinutesTip = ({
  row,
  round,
}: {
  row: BuildStepRow;
  round: number;
}) => {
  const isReview = row.key === 'review';
  return (
    <HelpTip label={`the minutes of ${row.name}`}>
      <p>
        <strong>Minutes</strong> are how long the{' '}
        {isReview ? 'reviewer' : 'builder'} worked in round {round}.
      </p>
      <p>
        {isReview
          ? 'The building before it and the time the build waited are not in it.'
          : 'The tests Shellie runs itself, the review, and the time the build waited are not in it.'}
      </p>
    </HelpTip>
  );
};

/** The lines of the agent that works now, or worked last; nothing when that is the agent of the other step. */
function BuildLines({
  project,
  b,
  of,
}: {
  project: string;
  b: BuildView;
  of: 'builder' | 'reviewer';
}) {
  const { log, error } = useBuildLog(
    project,
    b.id,
    of,
    `${b.rounds.length}:${b.steps.build}:${b.steps.review}`,
  );
  const box = useRef<HTMLPreElement>(null);
  const lines = log?.lines.length ?? 0;
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  if (error !== null) return <p className="muted small">{error}</p>;
  if (log === null) return <p className="muted small">Loading&hellip;</p>;
  if (lines === 0)
    return <p className="muted small">Nothing is written down yet.</p>;
  if (log.of !== null && log.of !== of) return null;
  const title = `What the ${of} did${log.going ? '' : ' last'}`;
  return (
    <section aria-label={title} className="build-part">
      <h4>{title}</h4>
      {/* Scrolls, so the keyboard must reach it. */}
      <pre ref={box} className="bot-log-text" tabIndex={0}>
        {log.lines.join('\n')}
      </pre>
    </section>
  );
}

const roundName = (r: BuildRoundView): string =>
  `Round ${r.number}${r.earlier ? ', before the last try' : ''}`;

const Failing = ({ test }: { test: BuildTestView }) => (
  <>
    {test.failing && test.failing.length > 0 && (
      <ul className="build-names">
        {test.failing.map((name, i) => (
          <li key={i}>{name}</li>
        ))}
      </ul>
    )}
    {test.output && (
      <pre className="bot-log-text" tabIndex={0} aria-label="What it printed">
        {test.output}
      </pre>
    )}
  </>
);

function TaskDetails({ b }: { b: BuildView }) {
  return (
    <>
      <ul className="build-list">
        {b.repositories.map((r) => (
          <li key={r.name}>
            <strong>{r.name}</strong>
            <span className="muted">
              {r.branch ?? 'Its worktree is not on this computer.'}
            </span>
          </li>
        ))}
      </ul>
      {b.before.map((t) => (
        <section
          key={t.repo}
          aria-label={`Tests of ${t.repo} before the change`}
          className="build-part"
        >
          <h4>Before the change, {t.repo}</h4>
          <p className="muted">{BEFORE[t.result]}</p>
          {t.result !== 'passed' && <Failing test={t} />}
        </section>
      ))}
    </>
  );
}
const BEFORE: Record<BuildTestView['result'], string> = {
  passed: 'The tests were green.',
  failed: 'The tests were red already.',
  'timed-out': 'The tests took too long and were ended.',
  'no-command': 'Shellie knows no test command here.',
  'not-run': 'The tests were not run.',
};

/** Every round, the latest first: what the builder said and what Shellie found when it looked for itself. */
function BuiltDetails({ project, b }: { project: string; b: BuildView }) {
  return (
    <>
      {b.rounds.toReversed().map((r) => (
        <section
          key={r.startedAt}
          aria-label={`Building, ${inSentence(roundName(r))}`}
          className="build-part"
        >
          <h4>{roundName(r)}</h4>
          {r.build.says && <p className="build-says">{r.build.says}</p>}
          {r.build.failed && <p>{r.build.failed}</p>}
          {/* The points hold what the last round came to. */}
          {r === b.rounds.at(-1) && b.criteria.some((c) => c.built) && (
            <ul className="build-list" aria-label="What it did for each point">
              {b.criteria.map(
                (c, i) =>
                  c.built && (
                    <li key={i}>
                      <span>{c.text}</span>
                      <span className="muted">{c.built.did}</span>
                    </li>
                  ),
              )}
            </ul>
          )}
          {!r.build.says && !r.build.failed && (
            <p className="muted">
              {r.endedAt === null && isGoing(b)
                ? 'The builder works on it.'
                : 'It ended without a report.'}
            </p>
          )}
          {r.check.found
            .filter((c) => c.came !== 'ok' || c.what === 'tests')
            .map((c, i) => (
              <div key={i} className="build-found">
                <span>
                  <strong>{c.repo}</strong>: {c.says}
                </span>
                {c.test && c.came !== 'ok' && <Failing test={c.test} />}
              </div>
            ))}
        </section>
      ))}
      {b.steps.review === 'todo' && (
        <BuildLines project={project} b={b} of="builder" />
      )}
    </>
  );
}

const FoundItem = ({ f }: { f: BuildFindingView }) => {
  const place = placeOf(f);
  return (
    <li>
      <span>
        <strong>{f.kind === 'must-fix' ? 'To fix' : 'Note'}</strong>: {f.says}
      </span>
      {place && (
        <span className="muted small">
          {f.repo ? `${f.repo}, ` : ''}
          {place}
        </span>
      )}
      {f.answer && (
        <span className="muted">The builder&rsquo;s answer: {f.answer}</span>
      )}
    </li>
  );
};

function ReviewedDetails({ b }: { b: BuildView }) {
  return b.rounds
    .filter((r) => r.review.finished)
    .toReversed()
    .map((r) => (
      <section
        key={r.startedAt}
        aria-label={`Review, ${inSentence(roundName(r))}`}
        className="build-part"
      >
        <h4>{roundName(r)}</h4>
        {r.review.findings.length === 0 ? (
          <p className="muted">The review had nothing to say.</p>
        ) : (
          <ul className="build-findings">
            {r.review.findings.map((f) => (
              <FoundItem key={f.id} f={f} />
            ))}
          </ul>
        )}
      </section>
    ));
}

/** What the agent does now and did right before. */
const Doing = ({ b }: { b: BuildView }) =>
  b.doing && (
    <div className="build-doing">
      <p>{b.doing.says}</p>
      {b.doing.before.length > 0 && (
        <p className="muted small">
          Before that: {b.doing.before.map(inSentence).join(' · ')}
        </p>
      )}
    </div>
  );

function Step({
  row,
  b,
  now,
  children,
}: {
  row: BuildStepRow;
  b: BuildView;
  now: number;
  /** What the row opens; null when there is nothing more to say. */
  children: ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const id = useId();
  const isLive =
    row.state === 'busy' && (row.key === 'build' || row.key === 'review');
  const word = isOpen ? 'Close' : isLive ? 'Run log' : 'Open';
  const running =
    row.state === 'busy' && b.used.since
      ? Math.max(0, now - Date.parse(b.used.since))
      : 0;
  return (
    <li className="build-step">
      <div className="build-step-row">
        <span className={`build-dot is-${row.state}`} aria-hidden="true" />
        <h3>
          {row.name}
          <span className="visually-hidden">, {STEP_SAID[row.state]}</span>
        </h3>
        <span className="muted build-step-says">
          {row.says}
          {row.workedMs !== null && row.workedMs + running > 0 && (
            <>
              {' · '}
              <span className="build-minutes">
                {minutesShort(row.workedMs + running)}{' '}
                <StepMinutesTip row={row} round={b.round.now} />
              </span>
            </>
          )}
        </span>
        {children && (
          <button
            type="button"
            className="btn"
            aria-expanded={isOpen}
            aria-controls={isOpen ? id : undefined}
            aria-label={`${word} ${row.name}`}
            onClick={() => setOpen(!isOpen)}
          >
            {word}
          </button>
        )}
      </div>
      {row.state === 'busy' && <Doing b={b} />}
      {isOpen && children && (
        <div id={id} className="build-more">
          {children}
        </div>
      )}
    </li>
  );
}

/**
 * The five steps of a build, on its run's page and in its task. While this is on screen the lines of the agent come
 * in by themselves.
 */
export function BuildSteps({
  project,
  b,
  clear,
}: {
  project: string;
  b: BuildView;
  /** What the check found, behind the first step. */
  clear: ReactNode;
}) {
  useFollow(project, b);
  const now = useNow(b.used.since !== null);
  const more: Record<BuildStepKey, ReactNode> = {
    clear,
    task: b.steps.task === 'done' ? <TaskDetails b={b} /> : null,
    build:
      b.rounds.length > 0 ? <BuiltDetails project={project} b={b} /> : null,
    review:
      // Once it began, the lines are the reviewer's.
      b.steps.review !== 'todo' ? (
        <>
          <ReviewedDetails b={b} />
          <BuildLines project={project} b={b} of="reviewer" />
        </>
      ) : b.rounds.some((r) => r.review.finished) ? (
        <ReviewedDetails b={b} />
      ) : null,
    pullRequest: null,
  };
  return (
    <section aria-label="The steps" className="card build-steps">
      <ol>
        {buildStepRows(b).map((row) => (
          <Step key={row.key} row={row} b={b} now={now}>
            {more[row.key]}
          </Step>
        ))}
      </ol>
    </section>
  );
}
