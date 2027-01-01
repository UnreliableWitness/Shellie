import { botModelLabel } from '../../../../shared/agentModel';
import { insteadWords } from '../../../../shared/secondModel';
import { brainModel } from '../../../../shared/brain';
import { useState } from 'react';
import { brainJobKey } from '../../../../shared/askProgress';
import {
  isBookJob,
  type BrainJob,
  type BrainPageRow,
  type BrainSourceRow,
  type BrainView,
} from '../../../../shared/brain';
import { plural } from '../../../../shared/text';
import type { TerminalDef } from '../../../../shared/types';
import { api, tryInvoke } from '../../../api';
import { useStore } from '../../../store';
import { openBrainTerminal, trackBrain } from '../brainActions';
import { stepCount } from '../jobProgress';
import { writeLabel } from '../longReads';
import { pagesChangedBy } from '../recent';
import { activityRows, mailWords, type ActivityRow } from './activityRows';
import { JobFailure } from '../JobFailure';
import { modelLabel } from './ModelPicker';
import { loadLeftOut } from '../project/leftOut';

type Filter = 'all' | 'needs' | 'running' | 'done';

const GROUPS: { group: ActivityRow['group']; title: string; filter: Filter }[] =
  [
    { group: 'running', title: 'Just added', filter: 'running' },
    { group: 'needs', title: 'Needs you', filter: 'needs' },
    { group: 'earlier', title: 'Earlier', filter: 'done' },
  ];

const fileName = (path: string) => path.replace(/^sources\//, '');

type Notify = (level: 'error', message: string) => void;

/** Queues a capture of one source, on `model` when given (Try again keeps the failed capture's model). */
const captureSource = (
  brainId: string,
  path: string,
  model: string | null,
  notify: Notify,
) =>
  tryInvoke(
    () =>
      model
        ? api().invoke('brain:run', brainId, 'capture', path, model)
        : api().invoke('brain:run', brainId, 'capture', path),
    notify,
  );

/** Capture all: queues a capture for every source under Needs you, one after another. Returns how many it queued. */
export const captureWaiting = async (
  brainId: string,
  rows: ActivityRow[],
  notify: Notify,
): Promise<number> => {
  let queued = 0;
  for (const r of rows)
    if (r.group === 'needs' && r.source) {
      await captureSource(brainId, r.source, r.job?.model ?? null, notify);
      queued++;
    }
  return queued;
};

/**
 * What happened to what was added: captures and other jobs that run, the sources that need you (the Add badge's
 * number) and what finished, newest first, each with its actions.
 */
export function Activity({
  brain,
  sources,
  rows: pages,
  log,
  onTerminal,
  onOpenPage,
  conflicts = 0,
  parkedConflicts = 0,
  answers = [],
  onSettle,
}: {
  brain: BrainView;
  sources: BrainSourceRow[];
  rows: BrainPageRow[];
  log: string;
  onTerminal?: (def: TerminalDef) => void;
  onOpenPage: (path: string) => void;
  /** Open conflicts to settle: one row under Needs you. */
  conflicts?: number;
  /** Conflicts waiting on someone: the row stays (to come back with the answer) but they are not counted. */
  parkedConflicts?: number;
  /** Answer sources a settle will read: not waiting for a capture. */
  answers?: string[];
  /** Opens the Settle view. */
  onSettle?: () => void;
}) {
  const notify = useStore((s) => s.notify);
  const [filter, setFilter] = useState<Filter>('all');
  const rows = activityRows(
    brain.jobs,
    sources,
    brain.health?.queuePaused ?? null,
    answers,
  );
  const count = (g: ActivityRow['group']) =>
    rows.filter((r) => r.group === g).length;
  const settleRow = conflicts + parkedConflicts > 0 && onSettle !== undefined;
  const needs = count('needs') + (settleRow ? conflicts : 0);
  const running = count('running');

  const capture = (path: string, model: string | null) =>
    captureSource(brain.id, path, model, notify);
  const captureAll = async () => {
    trackBrain('capture');
    await captureWaiting(brain.id, rows, notify);
  };

  const tabs: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'needs', label: `Needs you · ${needs}` },
    { id: 'running', label: `Running · ${running}` },
    { id: 'done', label: 'Done' },
  ];

  return (
    <section
      className="brain-card brain-activity"
      aria-labelledby="brain-activity-h"
    >
      <div className="brain-card-head">
        <h2 id="brain-activity-h">Activity</h2>
        {needs > 0 && <span className="brain-count">Needs you · {needs}</span>}
        <span className="grow" />
        {(rows.length > 0 || settleRow) && (
          <div
            className="brain-filters"
            role="tablist"
            aria-label="Filter activity"
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={filter === t.id}
                className={filter === t.id ? 'is-on' : undefined}
                onClick={() => setFilter(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {rows.length === 0 && !settleRow && (
        <p className="muted small">Nothing added yet.</p>
      )}
      {GROUPS.filter((g) => filter === 'all' || filter === g.filter).map(
        (g) => {
          const list = rows.filter((r) => r.group === g.group);
          const withSettle = g.group === 'needs' && settleRow;
          if (list.length === 0 && !withSettle) return null;
          return (
            <div key={g.group} className="brain-activity-group">
              <div className="brain-activity-group-head">
                <h3 id={`brain-activity-${g.group}`}>{g.title}</h3>
                {g.group === 'needs' && list.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void captureAll()}
                  >
                    Capture all
                  </button>
                )}
              </div>
              <ul
                className="list brain-jobs"
                aria-labelledby={`brain-activity-${g.group}`}
              >
                {withSettle && (
                  <li className="list-row brain-job">
                    <span className="brain-status small">conflicts</span>
                    <span className="grow">
                      {conflicts > 0
                        ? `Conflicts to settle · ${conflicts}`
                        : `Conflicts waiting on someone · ${parkedConflicts}`}
                    </span>
                    <button
                      type="button"
                      className={
                        conflicts > 0 ? 'btn btn-sm btn-primary' : 'btn btn-sm'
                      }
                      onClick={onSettle}
                    >
                      {conflicts > 0 ? 'Settle' : 'Open'}
                    </button>
                  </li>
                )}
                {list.map((r) => (
                  <ActivityLine
                    key={r.key}
                    brain={brain}
                    row={r}
                    sources={sources}
                    changed={r.job ? pagesChangedBy(r.job, log, pages) : []}
                    onCapture={(path, model) => {
                      trackBrain(r.job ? 'retry' : 'capture');
                      void capture(path, model);
                    }}
                    onTerminal={onTerminal}
                    onOpenPage={onOpenPage}
                  />
                ))}
              </ul>
            </div>
          );
        },
      )}
    </section>
  );
}

function ActivityLine({
  brain,
  row,
  sources,
  changed,
  onCapture,
  onTerminal,
  onOpenPage,
}: {
  brain: BrainView;
  row: ActivityRow;
  /** Every source, to name the mail an attachment came with. */
  sources: BrainSourceRow[];
  /** The pages a done capture changed, from log.md. */
  changed: { label: string; path: string | null }[];
  onCapture(path: string, model: string | null): void;
  onTerminal?: (def: TerminalDef) => void;
  onOpenPage: (path: string) => void;
}) {
  const notify = useStore((s) => s.notify);
  const { job, source, reason, sourceRow } = row;
  const mail = sourceRow
    ? mailWords(sourceRow, sources)
    : { title: null, attachmentOf: null };
  const first = changed.find((p) => p.path)?.path;
  const status = job?.status ?? 'waiting';
  const retry = () => {
    if (!job) return;
    if (job.kind === 'capture' && job.source) {
      onCapture(job.source, job.model);
      return;
    }
    trackBrain('retry');
    const kind = job.kind;
    if (kind === 'settle') {
      void tryInvoke(
        () => api().invoke('brain:settleRetry', brain.id, job.conflict ?? ''),
        notify,
      );
      return;
    }
    // A write runs again on what it was for: its chapter, its topic or the long read it updates.
    if (kind === 'write') {
      void tryInvoke(
        () => api().invoke('brain:write', brain.id, job.target ?? ''),
        notify,
      );
      return;
    }
    // No Try again is offered for these; this only narrows the kind.
    if (
      kind === 'ontology' ||
      kind === 'link' ||
      kind === 'ways' ||
      kind === 'steps'
    )
      return;
    // A relate pass is asked for again with the repositories as they are now.
    if (kind === 'relate') {
      void tryInvoke(
        async () =>
          api().invoke('brain:project:relate', brain.id, [
            ...(await loadLeftOut(brain.id)),
          ]),
        notify,
      );
      return;
    }
    void tryInvoke(
      () =>
        job.source
          ? api().invoke('brain:run', brain.id, kind, job.source)
          : api().invoke('brain:run', brain.id, kind),
      notify,
    );
  };
  const resume = async () => {
    if (!job) return;
    trackBrain('continue');
    // A job that ran on another agent than the brain's continues on its own agent.
    const def = await openBrainTerminal(
      brain.id,
      notify,
      job.sessionId,
      undefined,
      job.agent === brain.options.agent ? undefined : job.agent,
    );
    if (def) onTerminal?.(def);
  };
  // Said when it is not the brain's own: a choice for this add, or for its kind of work.
  const model = job?.ranOn ?? job?.model;
  const ranOn = model && model !== brainModel(brain) ? model : null;
  const failed = job?.status === 'failed';
  const stopped = job?.status === 'stopped';
  // A job waiting or under way can be stopped; the book's sync and background passes run to their end.
  const stoppable =
    !!job &&
    !isBookJob(job) &&
    !job.background &&
    (job.status === 'queued' ||
      job.status === 'running' ||
      job.status === 'paused');
  const stop = () => {
    if (!job) return;
    trackBrain('stop-job');
    void tryInvoke(
      () => api().invoke('brain:stopJob', brain.id, job.id),
      notify,
    );
  };
  return (
    <li className="list-row brain-job">
      <span className={`brain-status brain-status-${status} small`}>
        {reason?.kind === 'failed' ? 'failed' : (reason?.text ?? status)}
      </span>
      <div className="grow">
        <span>
          {source ? (
            (mail.title ?? fileName(source))
          ) : (
            <strong>{job && jobTitle(job)}</strong>
          )}
          {source && job && job.kind !== 'capture' && (
            <span className="muted"> · {job.kind}</span>
          )}
          {job?.kind === 'write' && job.target && (
            <span className="muted"> · {writeLabel(job.target)}</span>
          )}
          {/* A mail's row already says Mail from: its type would say it twice. */}
          {sourceRow && !mail.title && (
            <span className="muted small"> · {sourceRow.type}</span>
          )}
          {ranOn && <span className="muted small"> · {modelLabel(ranOn)}</span>}
          {job?.instead && (
            <span className="muted small">
              {' '}
              · {insteadWords(job.instead, botModelLabel)}
            </span>
          )}
        </span>
        {mail.attachmentOf && (
          <span className="muted small brain-contents">
            {mail.attachmentOf}
          </span>
        )}
        {job?.status === 'running' && <LiveStep jobId={job.id} />}
        {failed && job && <JobFailure job={job} inActivity />}
        {stopped && <span className="muted small">Nothing was changed.</span>}
        {sourceRow?.contents && (
          <span className="muted small brain-contents">
            {sourceRow.contents}
          </span>
        )}
        {job?.status === 'done' && job.result && (
          <details className="brain-takeaways small">
            <summary>Takeaways</summary>
            <p>{job.result}</p>
          </details>
        )}
      </div>
      {first && (
        <button
          type="button"
          className="link small"
          onClick={() => onOpenPage(first)}
        >
          {changed.length === 1
            ? '1 page changed'
            : `${changed.length} pages changed`}
        </button>
      )}
      {/* A paused job runs again on Resume (Health); a failed or stopped one is retried, never the book's: a retry would be a full sync. */}
      {stoppable && (
        <button type="button" className="btn btn-sm" onClick={stop}>
          Stop
        </button>
      )}
      {(failed || stopped) &&
        job &&
        !isBookJob(job) &&
        job.kind !== 'ontology' &&
        job.kind !== 'ways' &&
        job.kind !== 'steps' && (
          <button type="button" className="btn btn-sm" onClick={retry}>
            Try again
          </button>
        )}
      {!job && source && (
        <button
          type="button"
          className="btn btn-sm"
          aria-label={`Capture ${source}`}
          onClick={() => onCapture(source, null)}
        >
          Capture
        </button>
      )}
      {/* The session of a job that runs is the job's own, and one on Codex has only Shellie's tools. */}
      {job?.sessionId && job.status !== 'running' && job.agent !== 'codex' && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void resume()}
        >
          Continue in terminal
        </button>
      )}
    </li>
  );
}

/** The newest step of a running job's agent, and how many it took so far. */
function LiveStep({ jobId }: { jobId: string }) {
  const p = useStore((s) => s.askProgress[brainJobKey(jobId)]);
  const last = p?.steps.at(-1);
  if (!p || !last) return null;
  return (
    <span className="muted small" role="status">
      {plural(stepCount(p), 'step')} · {last.label}
    </span>
  );
}

/** What a row without a source is called: its kind, or for an ontology job what it does. */
function jobTitle(job: BrainJob): string {
  if (job.kind === 'relate') return 'Working out how repositories relate';
  if (job.kind === 'link') return 'Connecting pages to the parts';
  if (job.kind === 'ways') return 'Looking for ways of working';
  if (job.kind === 'steps') return 'Designing the live view';
  if (job.kind !== 'ontology') return job.kind;
  return job.target === 'apply' ? 'Tagging pages' : 'Proposing an ontology';
}
