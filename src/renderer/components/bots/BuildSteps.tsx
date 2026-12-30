import { BuildLooked } from './BuildLooked';
import { useId, useState, type ReactNode } from 'react';
import type {
  BuildFindingView,
  BuildRoundView,
  BuildTestView,
  BuildView,
} from '../../../shared/buildView';
import { plural } from '../../format';
import { HelpTip } from '../ui';
import { EvidenceList, IdeaOf } from './BuildRoute';
import { inSentence } from './botLine';
import {
  buildStepRows,
  contextWords,
  isGoing,
  largestContext,
  minutesShort,
  placeOf,
  roundsNow,
  roundTook,
  STEP_SAID,
  usedWords,
  type BuildStepKey,
  type BuildStepRow,
} from './buildWords';
import { LiveLog, LiveNow } from './BuildLive';
import { stepOfNow } from './liveWords';
import { useNow } from '../../hooks/useClock';
import { useBuildLive, useChangedSoFar, useLogOpen } from './useBuildLive';

/** What the tokens and the cost of a build are made of. */
export function UsedTip({ b }: { b: BuildView }) {
  const isLater = b.rounds.length > roundsNow(b).length;
  const tidied = b.rounds.some((r) => r.tidy);
  return (
    <HelpTip label="What it used">
      <p>
        <strong>Tokens</strong> are everything the building and the reviewing
        agents read and wrote, in every round
        {isLater ? ', also before the last try' : ''}.
      </p>
      <p>
        Building{tidied && ', with the tidying up'}: {usedWords(b.used.builder)}
        . Reviewing: {usedWords(b.used.reviewer)}.
      </p>
      <p>
        <strong>Cost</strong> is those tokens at Shellie&rsquo;s own prices. It
        is left out when Shellie has no price for the model.
      </p>
      <p>The check whether the item is clear is not in it.</p>
    </HelpTip>
  );
}

/** What the largest context of a build is. */
const ContextTip = ({ b }: { b: BuildView }) => (
  <HelpTip label="Its largest context">
    <p>
      <strong>Context</strong> is all an agent has before it when it takes its
      next step: what it was told, what it read and what it did. This is the
      most it had at one moment. The fuller it gets, the easier an agent loses
      sight of what matters.
    </p>
    <p>{contextWords(b).join('. ')}.</p>
    <p>
      The helpers an agent starts have a context of their own, which is not in
      it. Nor is the look at the log of the running app.
    </p>
  </HelpTip>
);

/** What the minutes of a build are made of. */
export const MinutesTip = ({
  label,
  tidied,
}: {
  label: string;
  /** The agent tidied up its change too. */
  tidied: boolean;
}) => (
  <HelpTip label={label}>
    <p>
      <strong>Minutes</strong> are how long the building and the reviewing
      agents worked, added up{tidied && ', the tidying up too'}.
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
  tidied,
}: {
  row: BuildStepRow;
  round: number;
  tidied: boolean;
}) => {
  const isReview = row.key === 'review';
  if (row.key === 'understand')
    return (
      <HelpTip label={`the minutes of ${row.name}`}>
        <p>
          <strong>Minutes</strong> are how long the builder looked for what is
          going on before it built. The time the build waited is not in it.
        </p>
      </HelpTip>
    );
  return (
    <HelpTip label={`the minutes of ${row.name}`}>
      <p>
        <strong>Minutes</strong> are how long the{' '}
        {isReview ? 'reviewer' : 'builder'} worked in round {round}
        {tidied && !isReview && ', the tidying up too'}.
      </p>
      <p>
        {isReview
          ? 'The building before it and the time the build waited are not in it.'
          : 'The tests Shellie runs itself, the review, and the time the build waited are not in it.'}
      </p>
    </HelpTip>
  );
};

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

/** What it found before it built, what shows that, and its plan; the plan alone when that came with a direction. */
function UnderstoodDetails({ b }: { b: BuildView }) {
  const u = b.understanding;
  if (!u) return null;
  return (
    <>
      {u.cause && (
        <>
          <p className="build-says">{u.cause}</p>
          <section aria-label="What it ran and saw" className="build-part">
            <h4>What it ran and saw</h4>
            <EvidenceList of={u.saw} />
          </section>
        </>
      )}
      {u.plan.length > 0 && (
        <section aria-label="Its plan" className="build-part">
          <h4>Its plan</h4>
          <ol className="build-list">
            {u.plan.map((p, i) => (
              <li key={i}>
                <span>{p.do}</span>
                <IdeaOf idea={p.idea} />
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

/** Every round, the latest first: what the builder said and what Shellie found when it looked for itself. */
function BuiltDetails({ b }: { b: BuildView }) {
  return (
    <>
      {b.rounds.toReversed().map((r) => (
        <section
          key={r.startedAt}
          aria-label={`Building, ${inSentence(roundName(r))}`}
          className="build-part"
        >
          <h4>{[roundName(r), roundTook(r)].filter(Boolean).join(' · ')}</h4>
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
          {r.tidy?.says && <p>{r.tidy.says}.</p>}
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

function Step({
  row,
  b,
  now,
  live,
  children,
}: {
  row: BuildStepRow;
  b: BuildView;
  now: number;
  /** What goes on in it; null for a step nothing goes on in. */
  live: ReactNode;
  /** What the row opens; null when there is nothing more to say. */
  children: ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const id = useId();
  const word = isOpen ? 'Close' : 'Open';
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
          {[row.says, row.took].filter(Boolean).join(' · ')}
          {row.workedMs !== null && row.workedMs + running > 0 && (
            <>
              {' · '}
              <span className="build-minutes">
                {minutesShort(row.workedMs + running)}{' '}
                <StepMinutesTip
                  row={row}
                  round={b.round.now}
                  tidied={!!b.rounds.at(-1)?.tidy}
                />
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
      {live}
      {isOpen && children && (
        <div id={id} className="build-more">
          {children}
        </div>
      )}
    </li>
  );
}

/** What was done so far: what the agents used, and what is changed in the task's folders. */
function SoFar({ b, hasUse }: { b: BuildView; hasUse: boolean }) {
  const isWorking = isGoing(b) && b.waits === null;
  const { used, taskId } = b;
  const now = useNow(used.since !== null);
  const changed = useChangedSoFar(
    b.rounds.length > 0 ? taskId : null,
    `${b.state}:${b.rounds.length}:${Object.values(b.steps).join()}:${b.rounds.at(-1)?.check.state}`,
    isWorking,
  );
  const workedMs =
    used.workedMs +
    (used.since ? Math.max(0, now - Date.parse(used.since)) : 0);
  if (b.rounds.length === 0) return null;
  const context = largestContext(b);
  return (
    <p className="build-so-far">
      <strong>{isGoing(b) ? 'So far' : 'In all'}</strong>
      {hasUse && (
        <>
          <span>
            {usedWords(used)} <UsedTip b={b} />
          </span>
          <span>
            {minutesShort(workedMs)}{' '}
            <MinutesTip
              label="How long it worked"
              tidied={b.rounds.some((r) => r.tidy)}
            />
          </span>
        </>
      )}
      {context && (
        <span>
          {context} <ContextTip b={b} />
        </span>
      )}
      {changed && (
        <span>
          {changed.files === 0
            ? 'no files changed yet'
            : `${plural(changed.files, 'file')} changed, +${changed.added} −${changed.removed}`}
        </span>
      )}
    </p>
  );
}

/**
 * The steps of a build with what goes on now, and the log of it, on its run's page and in its task. While this is
 * on screen, what goes on comes in by itself.
 */
export function BuildSteps({
  project,
  b,
  clear,
  isOpening = false,
  hasUse = false,
}: {
  project: string;
  b: BuildView;
  /** What the check found, behind the first step. */
  clear: ReactNode;
  /** The pull requests are being opened, which a person asked for. */
  isOpening?: boolean;
  /** Says what the agents used too, where the page does not. */
  hasUse?: boolean;
}) {
  const isWorking = isGoing(b) && b.waits === null;
  const follows = isWorking || isOpening;
  const [isLogOpen, setLogOpen] = useLogOpen(b.id, isGoing(b));
  const { live, error } = useBuildLive(project, b.id, {
    wants: follows || isLogOpen,
    follows,
    stamp: `${b.state}:${b.rounds.length}`,
  });
  const now = useNow(b.used.since !== null);
  const liveStep = follows ? stepOfNow(b, live?.now ?? null) : null;
  const more: Record<BuildStepKey, ReactNode> = {
    clear,
    task: b.steps.task === 'done' ? <TaskDetails b={b} /> : null,
    understand:
      b.looked || b.understanding?.cause || b.understanding?.plan.length ? (
        <>
          <BuildLooked b={b} />
          <UnderstoodDetails b={b} />
        </>
      ) : null,
    build:
      b.rounds.length > 0 && b.steps.build !== 'todo' ? (
        <BuiltDetails b={b} />
      ) : null,
    review: b.rounds.some((r) => r.review.finished) ? (
      <ReviewedDetails b={b} />
    ) : null,
    pullRequest: null,
  };
  return (
    <>
      <section aria-label="The steps" className="card build-steps">
        <ol>
          {buildStepRows(b).map((row) => (
            <Step
              key={row.key}
              row={row}
              b={b}
              now={now}
              live={
                live && row.key === liveStep ? (
                  <LiveNow live={live} taskId={b.taskId} />
                ) : null
              }
            >
              {more[row.key]}
            </Step>
          ))}
        </ol>
        <SoFar b={b} hasUse={hasUse} />
      </section>
      <LiveLog
        live={live}
        error={error}
        isOpen={isLogOpen}
        onOpen={setLogOpen}
      />
    </>
  );
}
