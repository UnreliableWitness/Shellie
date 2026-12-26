import { useEffect, useMemo, useState } from 'react';
import {
  allAgentSeconds,
  COST_KIND_LABEL,
  unattendedSeconds,
  type CostExport,
  type CostGroupBy,
  type CostKindTotal,
  type CostReport as Report,
  type CostReportQuery,
  type CostReportRow,
  type RunSeconds,
} from '../../../shared/costReport';
import { plural } from '../../../shared/text';
import type { PeriodTime } from '../../../shared/time';
import { api, tryInvoke } from '../../api';
import { eur } from '../../format';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useSprint } from '../../hooks/useSprint';
import { activeConnection, useStore } from '../../store';
import { track } from '../../telemetry';
import { Band } from '../home/Band';
import {
  AGENT_HOURS_INFO,
  COST_INFO,
  EXPORTS_INFO,
  KIND_INFO,
  NOT_LINKED_INFO,
  CODEX_UNCOUNTED_INFO,
  NOT_PRICED_INFO,
  PERSON_HOURS_INFO,
  REQUESTS_INFO,
  TIME_INFO,
  TOTAL_INFO,
} from './costInfo';
import { HelpTip } from '../ui/HelpTip';
import { Empty, Failed, Loading } from '../ui/LoadState';

type Period = 'week' | 'month' | 'lastMonth' | 'sprint' | 'dates';
const GROUPS: [CostGroupBy, string][] = [
  ['customer', 'Customer'],
  ['project', 'Project'],
  ['workItem', 'Work item'],
  ['task', 'Task'],
];
const LEVEL_NAME: Record<CostGroupBy, string> = {
  customer: 'Customer',
  project: 'Project',
  workItem: 'Work item',
  task: 'Task',
};

const startOfDay = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate());
const monthName = (d: Date) => d.toLocaleDateString('en-GB', { month: 'long' });

/** A period's start (inclusive) and end (exclusive), local time. */
function rangeOf(
  p: Period,
  now: Date,
  sprint: { start: string | null; end: string | null } | null,
  dates: { from: string; to: string },
): { from: Date; to: Date } | null {
  const today = startOfDay(now);
  switch (p) {
    case 'week': {
      const from = new Date(today);
      from.setDate(from.getDate() - ((from.getDay() + 6) % 7));
      const to = new Date(from);
      to.setDate(to.getDate() + 7);
      return { from, to };
    }
    case 'month':
      return {
        from: new Date(now.getFullYear(), now.getMonth(), 1),
        to: new Date(now.getFullYear(), now.getMonth() + 1, 1),
      };
    case 'lastMonth':
      return {
        from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
        to: new Date(now.getFullYear(), now.getMonth(), 1),
      };
    case 'sprint': {
      if (!sprint?.start || !sprint.end) return null;
      // Azure DevOps gives the sprint's days as midnight UTC: the calendar days, read as local days.
      const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`);
      const to = day(sprint.end);
      to.setDate(to.getDate() + 1);
      return { from: day(sprint.start), to };
    }
    case 'dates': {
      if (!dates.from || !dates.to) return null;
      const to = new Date(`${dates.to}T00:00:00`);
      to.setDate(to.getDate() + 1);
      return { from: new Date(`${dates.from}T00:00:00`), to };
    }
  }
}

/** A kind's runs or dreams, in words: "38 runs", "1 dream"; nothing for a kind that counts neither. */
const countOf = (k: CostKindTotal): string => {
  if (k.count === null) return '';
  const word = k.kind === 'bot' ? 'run' : 'dream';
  return ` (${k.count.toLocaleString('en-GB')} ${word}${k.count === 1 ? '' : 's'})`;
};

/** For a kind that people attend in part: how much nobody did. */
const aloneOf = ({ kind, unattendedSeconds: s }: CostKindTotal): string =>
  s && (kind === 'person' || kind === 'brain')
    ? ` (${hours(s)} unattended)`
    : '';

const hours = (seconds: number) => (seconds / 3600).toFixed(2);

/** A row's person hours and agent hours (the agents' added together); a dash each where no time is measured. */
function HourCells({
  time,
  runs,
  booked,
}: {
  time: PeriodTime | null;
  runs: RunSeconds | null;
  booked?: number;
}) {
  const agents = allAgentSeconds(time, runs);
  return (
    <>
      <td className="num">
        {time ? hours(time.activeSeconds) : '–'}
        {booked ? (
          <span className="muted small">{` + ${hours(booked)} booked`}</span>
        ) : null}
      </td>
      <td className="num">{agents === null ? '–' : hours(agents)}</td>
    </>
  );
}

/** One row of the report and, opened, the rows under it. */
function Row({
  row,
  depth,
  total,
}: {
  row: CostReportRow;
  depth: number;
  total: number;
}) {
  const [open, setOpen] = useState(false);
  const share = total > 0 ? Math.round((row.costEur / total) * 100) : 0;
  return (
    <>
      <tr className={depth > 0 ? 'cost-row is-sub' : 'cost-row'}>
        <td style={{ paddingLeft: 8 + depth * 22 }}>
          {row.children.length > 0 ? (
            <button
              type="button"
              className="cost-open"
              aria-expanded={open}
              aria-label={`${open ? 'Close' : 'Open'} ${row.label}`}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? '▾' : '▸'}
            </button>
          ) : (
            <span className="cost-open" aria-hidden="true" />
          )}
          <span className="cost-label">{row.label}</span>
        </td>
        <td className="num">{row.tasks || '–'}</td>
        <td className="num">{row.requests.toLocaleString('en-GB')}</td>
        <HourCells time={row.time} runs={row.runs} booked={row.bookedSeconds} />
        <td className="cost-share-cell">
          <span className="cost-share" aria-hidden="true">
            <i
              style={{
                // Under 1% still shows a sliver.
                width: `${row.costEur > 0 ? Math.max(2, Math.min(100, share)) : 0}%`,
              }}
            />
          </span>
          <span className="visually-hidden">{`${share}% of the total`}</span>
        </td>
        <td className="num">
          {eur(row.costEur)}
          {row.unpriced > 0 && (
            <span className="small text-warn">{` · ${row.unpriced.toLocaleString('en-GB')} not priced`}</span>
          )}
        </td>
      </tr>
      {open &&
        row.children.map((c) => (
          <Row key={c.key} row={c} depth={depth + 1} total={total} />
        ))}
    </>
  );
}

/**
 * The Cost page's invoicing report: a period, grouped by customer, project, work item or task (each row opens to
 * the next level), with the totals, what is not linked to a task and what has no price; CSV exports.
 */
export function CostReport() {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const connection = useStore(activeConnection);
  const { sprint } = useSprint(connection?.id ?? null);
  const [period, setPeriod] = useState<Period>('month');
  const [groupBy, setGroupBy] = useState<CostGroupBy>('customer');
  const [billableOnly, setBillableOnly] = useState(true);
  const [dates, setDates] = useState({ from: '', to: '' });
  const now = useMemo(() => new Date(), []);
  const it = sprint?.iteration ?? null;
  const range = rangeOf(
    period,
    now,
    it ? { start: it.startDate, end: it.finishDate } : null,
    dates,
  );
  const query: CostReportQuery | null = range
    ? {
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        groupBy,
        billableOnly,
      }
    : null;
  const key = query ? JSON.stringify(query) : null;
  const read = useLiveQuery<Report>(
    query ? () => api().invoke('cost:report', query) : null,
    (refetch) => api().on('ledger:changed', refetch),
    [key],
    { throttleMs: 5_000 },
  );
  const rep = read.value;
  /** The total without what no task holds (tasks, and a project's brain and bots). */
  const inTasksEur = rep ? rep.totals.costEur - rep.totals.notLinkedEur : 0;
  const agentSeconds = rep
    ? allAgentSeconds(rep.totals.time, rep.totals.runs)
    : null;
  // Once per report asked for, not per refresh while agents work.
  useEffect(() => {
    if (key) track('cost.report', { groupBy });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds the query
  }, [key]);
  const periods: [Period, string][] = [
    ['week', 'This week'],
    ['month', monthName(now)],
    ['lastMonth', 'Last month'],
    ...(it?.startDate && it.finishDate
      ? ([['sprint', it.name]] as [Period, string][])
      : []),
    ['dates', 'Dates'],
  ];
  const exportCsv = async (kind: CostExport) => {
    if (!query) return;
    const saved = await tryInvoke(
      () => api().invoke('cost:saveCsv', query, kind),
      notify,
      'The CSV could not be saved.',
    );
    if (!saved) return;
    const name = saved.path.split(/[\\/]/).pop() ?? saved.path;
    notify('info', `Saved ${name}`, {
      label: 'Show in folder',
      key: `csv:${saved.path}`,
      run: () => void api().invoke('shell:showInFolder', saved.path),
    });
  };

  return (
    <Band
      title="Report"
      aside={
        <span className="cost-exports">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!rep}
            onClick={() => void exportCsv('summary')}
          >
            Export summary
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!rep}
            onClick={() => void exportCsv('requests')}
          >
            Export every request
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!rep}
            onClick={() => void exportCsv('workItems')}
          >
            Export work items
          </button>
          <HelpTip label="what the exports hold">{EXPORTS_INFO}</HelpTip>
        </span>
      }
    >
      <div className="cost-controls">
        <div className="home-period" role="group" aria-label="Period">
          {periods.map(([p, label]) => (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              onClick={() => {
                setPeriod(p);
                track('cost.period', { period: p });
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {period === 'dates' && (
          <span className="cost-dates">
            <input
              type="date"
              className="field"
              aria-label="From"
              value={dates.from}
              onChange={(e) => setDates({ ...dates, from: e.target.value })}
            />
            <input
              type="date"
              className="field"
              aria-label="To"
              value={dates.to}
              onChange={(e) => setDates({ ...dates, to: e.target.value })}
            />
          </span>
        )}
        <span className="muted small">Group by</span>
        <div className="home-period" role="group" aria-label="Group by">
          {GROUPS.map(([g, label]) => (
            <button
              key={g}
              type="button"
              aria-pressed={groupBy === g}
              onClick={() => setGroupBy(g)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="checkbox small cost-billable">
          <input
            type="checkbox"
            checked={billableOnly}
            onChange={(e) => setBillableOnly(e.target.checked)}
          />
          Billable only
        </label>
      </div>

      {period === 'dates' && dates.from && dates.to && dates.to < dates.from ? (
        <p className="muted small">The last day comes before the first.</p>
      ) : !query ? (
        <p className="muted small">Pick the first and the last day.</p>
      ) : !rep ? (
        read.error ? (
          <Failed what="The report could not be read." onRetry={read.reload} />
        ) : (
          <Loading text="Reading the ledger…" />
        )
      ) : (
        <>
          <div className="cost-totals">
            <div>
              <span className="cost-caps">
                Total
                <HelpTip label="what Total counts">{TOTAL_INFO}</HelpTip>
              </span>
              <b>{eur(rep.totals.costEur)}</b>
              <span className="muted small">
                {billableOnly
                  ? `own work ${eur(rep.totals.ownWorkEur)} not included`
                  : `billable ${eur(rep.totals.billableEur)} · own work ${eur(rep.totals.ownWorkEur)}`}
              </span>
              {rep.totals.notLinkedEur > 0 && (
                <span className="muted small">
                  {`${eur(inTasksEur)} in tasks · ${eur(rep.totals.notLinkedEur)} outside`}
                </span>
              )}
            </div>
            <div>
              <span className="cost-caps">
                Time
                <HelpTip label="what Time counts">{TIME_INFO}</HelpTip>
              </span>
              {rep.totals.time && (
                <b>{`${hours(rep.totals.time.activeSeconds)} h person`}</b>
              )}
              {agentSeconds !== null && (
                <b>{`${hours(agentSeconds)} h agents`}</b>
              )}
              {agentSeconds !== null && agentSeconds > 0 && (
                <span className="muted small">
                  {`of which ${hours(unattendedSeconds(rep.totals.time, rep.totals.runs) ?? 0)} h nobody attended`}
                </span>
              )}
              {!rep.totals.time && agentSeconds === null && <b>–</b>}
            </div>
            <div>
              <span className="cost-caps">
                Requests
                <HelpTip label="what Requests counts">{REQUESTS_INFO}</HelpTip>
              </span>
              <b>{rep.totals.requests.toLocaleString('en-GB')}</b>
            </div>
            <div>
              <span className="cost-caps">
                Not priced
                <HelpTip label="what Not priced counts">
                  {NOT_PRICED_INFO}
                </HelpTip>
              </span>
              <b
                className={rep.totals.unpriced.requests > 0 ? 'text-warn' : ''}
              >
                {`${rep.totals.unpriced.requests.toLocaleString('en-GB')} requests`}
              </b>
              {rep.totals.unpriced.requests > 0 && (
                <button
                  type="button"
                  className="link small"
                  onClick={() => go({ kind: 'settings', section: 'cost' })}
                >
                  Set prices
                </button>
              )}
              {!!rep.codexUncounted && (
                <span className="small text-warn">
                  {`${plural(rep.codexUncounted, 'Codex session')} not counted`}
                  <HelpTip label="why Codex sessions are not counted">
                    {CODEX_UNCOUNTED_INFO}
                  </HelpTip>
                </span>
              )}
            </div>
            <div>
              <span className="cost-caps">
                Not linked to a task
                <HelpTip label="what Not linked to a task counts">
                  {NOT_LINKED_INFO}
                </HelpTip>
              </span>
              <b>{eur(rep.totals.notLinkedEur)}</b>
              <span className="muted small">
                outside Shellie tasks, repos only
              </span>
            </div>
          </div>
          {rep.totals.kinds.length > 0 && (
            <div className="cost-kinds" role="group" aria-label="Total by kind">
              <span>
                {rep.totals.kinds.map((k, i) => (
                  <span key={k.kind}>
                    {i > 0 && ' · '}
                    <span className="cost-kind">
                      <span className="muted">{COST_KIND_LABEL[k.kind]}</span>{' '}
                      {eur(k.costEur)}
                      {k.agentSeconds !== null &&
                        `, ${hours(k.agentSeconds)} h agents${aloneOf(k)}`}
                      <span className="muted">{countOf(k)}</span>
                    </span>
                  </span>
                ))}
              </span>
              <HelpTip label="what the kinds are">
                <p>The total above, split by who did the work.</p>
                {rep.totals.kinds.map((k) => (
                  <p key={k.kind}>
                    <b>{COST_KIND_LABEL[k.kind]}</b>: {KIND_INFO[k.kind]}
                  </p>
                ))}
              </HelpTip>
            </div>
          )}
          {/* Only when the period really has no task: no rows, and none hidden as own work. */}
          {rep.totals.notLinkedEur > 0 &&
            inTasksEur < 0.005 &&
            rep.rows.length === 0 &&
            rep.totals.ownWorkEur === 0 && (
              <p className="muted small cost-outside-only">
                All of this is AI use on this computer outside Shellie&rsquo;s
                tasks. A task&rsquo;s cost shows here once you start one.
              </p>
            )}
          {rep.rows.length === 0 && rep.totals.requests === 0 ? (
            <Empty
              title="Nothing linked to a customer in this period."
              note="Cost counts here once it comes from a Shellie task or a project's brain."
            />
          ) : (
            <table className="cost-table">
              <thead>
                <tr>
                  <th scope="col">{LEVEL_NAME[groupBy]}</th>
                  <th scope="col" className="num">
                    Tasks
                  </th>
                  <th scope="col" className="num">
                    Requests
                  </th>
                  <th scope="col" className="num">
                    Person h
                    <HelpTip label="what Person hours counts">
                      {PERSON_HOURS_INFO}
                    </HelpTip>
                  </th>
                  <th scope="col" className="num">
                    Agent h
                    <HelpTip label="what Agent hours counts">
                      {AGENT_HOURS_INFO}
                    </HelpTip>
                  </th>
                  <th scope="col" className="cost-share-cell">
                    Share
                  </th>
                  <th scope="col" className="num">
                    Cost
                    <HelpTip label="what the cost is">{COST_INFO}</HelpTip>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rep.rows.map((row) => (
                  <Row
                    key={row.key}
                    row={row}
                    depth={0}
                    total={rep.totals.costEur}
                  />
                ))}
                {rep.totals.notLinkedRequests > 0 && (
                  <tr className="cost-row is-quiet">
                    <td>
                      <span className="cost-open" aria-hidden="true" />
                      Not linked to a task
                    </td>
                    <td className="num">–</td>
                    <td className="num">
                      {rep.totals.notLinkedRequests.toLocaleString('en-GB')}
                    </td>
                    <HourCells time={null} runs={rep.totals.notLinkedRuns} />
                    <td className="cost-share-cell" />
                    <td className="num">{eur(rep.totals.notLinkedEur)}</td>
                  </tr>
                )}
                {rep.totals.unpriced.requests > 0 && (
                  <tr className="cost-row is-quiet">
                    <td>
                      <span className="cost-open" aria-hidden="true" />
                      <span className="text-warn">Not priced</span>{' '}
                      <span className="muted small">
                        {rep.totals.unpriced.models.join(', ')}
                      </span>
                    </td>
                    <td className="num">–</td>
                    <td className="num">
                      {rep.totals.unpriced.requests.toLocaleString('en-GB')}
                    </td>
                    <HourCells time={null} runs={null} />
                    <td className="cost-share-cell" />
                    <td className="num text-warn">no price</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </>
      )}
    </Band>
  );
}
