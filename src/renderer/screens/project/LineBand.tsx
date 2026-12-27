import { useEffect, useRef, useState } from 'react';
import {
  LINE_DAYS,
  lineSummary,
  steppedIn,
  type LineItem,
  type LineStage,
} from '../../../shared/line';
import type { Connection } from '../../../shared/types';
import { api, tryInvoke } from '../../api';
import { Band } from '../../components/home/Band';
import { HelpTip } from '../../components/ui';
import { eur, plural } from '../../format';
import type { NeedRow } from '../../home/needsYou';
import { useNeeds } from '../../home/useNeeds';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useStore } from '../../store';
import { track } from '../../telemetry';

const STAGE: Record<LineStage, string> = {
  'to-size': 'To size',
  sized: 'Sized',
  building: 'Being built',
  review: 'In review',
  merged: 'Merged',
};
/** How many items the list shows before it is asked for all. */
const SHOWN = 6;

const hours = (seconds: number) => `${(seconds / 3600).toFixed(1)} h`;

/** Where a person stepped in, in words; null when nobody did. */
function stepWords(i: LineItem): string | null {
  const s = i.steps;
  if (!s || !steppedIn(s)) return null;
  return [
    s.answers > 0 && `${plural(s.answers, 'question')} answered`,
    s.triedAgain && 'tried again',
    s.tookOver && 'taken over',
    s.steered > 0 &&
      (s.steered === 1 ? 'steered' : `steered ${s.steered} times`),
    s.changes && `${plural(s.changes, 'change')} asked`,
  ]
    .filter(Boolean)
    .join(', ');
}

const needOf = (rows: readonly NeedRow[], i: LineItem): NeedRow | undefined =>
  rows.find(
    ({ to }) =>
      ((to.kind === 'task' || to.kind === 'finish') &&
        to.taskId === i.taskId) ||
      (to.kind === 'bot-run' && i.runIds.includes(to.runId)),
  );

/** What the work on an item took here, and what of it was whose. */
function Took({ i }: { i: LineItem }) {
  if (!i.took) return <span className="line-took muted small">–</span>;
  const { agentSeconds, personSeconds, costEur, unpriced, parts } = i.took;
  return (
    <span className="line-took small">
      {personSeconds ? `${hours(personSeconds)} person · ` : ''}
      {agentSeconds === null ? '' : `${hours(agentSeconds)} agents · `}
      {eur(costEur)}
      {unpriced ? ' or more' : ''}{' '}
      <HelpTip label={`What ${i.number ?? i.title} took`}>
        On this computer, since the work began.
        {parts.map((p) => (
          <span key={p.label} className="line-part">
            {p.label}:{' '}
            {p.agentSeconds === null ? '' : `${hours(p.agentSeconds)}, `}
            {eur(p.costEur)}
          </span>
        ))}
        {unpriced && (
          <span className="line-part">
            Some requests have no price, so it cost more.
          </span>
        )}
      </HelpTip>
    </span>
  );
}

function Row({ i, need }: { i: LineItem; need: NeedRow | undefined }) {
  const go = useStore((s) => s.go);
  const openTask = useStore((s) => s.openTask);
  const notify = useStore((s) => s.notify);
  // A task that was removed since has no page.
  const task = useStore((s) => s.tasks.some((t) => t.id === i.taskId));
  const runId = i.runIds[0];
  const web = (url: string) =>
    void tryInvoke(() => api().invoke('shell:openExternal', url), notify);
  const open =
    task && i.taskId
      ? () => openTask(i.taskId!)
      : runId
        ? () => go({ kind: 'bot-run', runId })
        : i.url
          ? () => web(i.url!)
          : null;
  const title = (
    <span className="project-row-title">
      {i.number ? `${i.number} ` : ''}
      {i.title}
    </span>
  );
  const steps = stepWords(i);
  return (
    <li className="line-row">
      {open ? (
        <button type="button" className="line-title" onClick={open}>
          {title}
        </button>
      ) : (
        <span className="line-title">{title}</span>
      )}
      <span className="small">{STAGE[i.stage]}</span>
      <span className="muted small">
        {i.by === 'bot' ? 'Implementer' : i.by === 'person' ? 'a person' : ''}
      </span>
      <Took i={i} />
      <span className="line-more small">
        {steps && <span className="muted">{steps}</span>}
        {need && (
          <span>
            Waits for you: {need.text}{' '}
            <button
              type="button"
              className="link small"
              onClick={() => {
                const { to } = need;
                if (to.kind === 'bot-run')
                  go({ kind: 'bot-run', runId: to.runId });
                else if (i.taskId) openTask(i.taskId);
              }}
            >
              Look
            </button>
          </span>
        )}
        {i.pull && (
          <button
            type="button"
            className="link small"
            aria-label={`Pull request ${i.pull.id}`}
            onClick={() => web(i.pull!.url)}
          >
            Pull request
          </button>
        )}
      </span>
    </li>
  );
}

/** The project's work from item to merged: where it stands, what it took and where a person stepped in. */
export function LineBand({ connection }: { connection: Connection }) {
  const id = connection.id;
  const [stage, setStage] = useState<LineStage | null>(null);
  const [all, setAll] = useState(false);
  const { rows: needs } = useNeeds();
  // A task that starts, ends or gets its pull request moves on the line.
  const moved = useStore((s) =>
    s.tasks
      .map((t) => `${t.id}${t.status}${t.pullRequest?.status ?? ''}`)
      .join(),
  );
  const { value, error, reload } = useLiveQuery(
    () => api().invoke('line:get', id),
    (refetch) => api().on('home:updated', refetch),
    [id],
    { throttleMs: 5_000 },
  );
  const was = useRef(moved);
  useEffect(() => {
    if (was.current === moved) return;
    was.current = moved;
    reload();
  }, [moved, reload]);
  if (!value)
    return (
      <Band title="From item to merged">
        {error ? (
          <p role="alert" className="small">
            The line could not be read.{' '}
            <button type="button" className="link" onClick={reload}>
              Try again
            </button>
          </p>
        ) : (
          <p className="muted small">Loading…</p>
        )}
      </Band>
    );
  const of = (s: LineStage) => value.items.filter((i) => i.stage === s);
  // What goes on now; when nothing does, what was merged last.
  const now = value.items.filter(
    (i) => i.stage === 'building' || i.stage === 'review',
  );
  const list = stage ? of(stage) : now.length > 0 ? now : of('merged');
  const shown = all ? list : list.slice(0, SHOWN);
  const { merged, byBot, stepped } = lineSummary(value.items);
  return (
    <Band
      title="From item to merged"
      aside={
        <span className="muted small">
          Merged in the last {LINE_DAYS.merged} days{' '}
          <HelpTip label="From item to merged">
            The stages come from the tracker and from the tasks on this
            computer. Open items count when they were made in the last{' '}
            {LINE_DAYS.items} days. Hours and euros are of what ran on this
            computer, all of it, billable or not; person hours and agent hours
            are never added together. Work of colleagues shows without figures.
            Steered: a person took over a build of the bot for a while, said or
            changed something, and handed it back.
          </HelpTip>
        </span>
      }
    >
      {value.problem && (
        <p role="status" className="small line-problem">
          Not everything could be read from the tracker: {value.problem}
        </p>
      )}
      <div className="line-stages" role="group" aria-label="Stages">
        {value.stages.map((s) => (
          <button
            key={s}
            type="button"
            className="line-stage"
            aria-pressed={stage === s}
            onClick={() => {
              track('line.stage', { stage: s });
              setAll(false);
              setStage(stage === s ? null : s);
            }}
          >
            <b>
              {of(s).length}
              {value.more.includes(s) ? '+' : ''}
            </b>
            <span>{STAGE[s]}</span>
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="muted small">
          {stage ? 'Nothing is here now.' : 'Nothing is on the line now.'}
        </p>
      ) : (
        <ul className="project-list">
          {shown.map((i) => (
            <Row key={i.key} i={i} need={needOf(needs, i)} />
          ))}
        </ul>
      )}
      {list.length > shown.length && (
        <button
          type="button"
          className="link small"
          onClick={() => setAll(true)}
        >
          Show all {list.length}
        </button>
      )}
      {byBot > 0 && (
        <p className="small muted">
          Of {merged} merged, the bot built {byBot}.{' '}
          {stepped === 0
            ? 'Nobody had to step in.'
            : `A person stepped in on ${stepped} of those.`}
        </p>
      )}
    </Band>
  );
}
