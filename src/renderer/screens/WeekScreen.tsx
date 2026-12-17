import { local } from '../localStorage';
import {
  bookedText,
  timesheet,
  timesheetCsv,
  timesheetTsv,
} from '../timesheet';
import { Failed, Loading } from '../components/ui/LoadState';
import {
  ChevronLeft16Regular,
  ChevronRight16Regular,
} from '@fluentui/react-icons';
import {
  type CSSProperties,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { dayKey, type WeekRow, type WeekTime } from '../../shared/time';
import { api, tryInvoke } from '../api';
import { eur } from '../format';
import { PageHeader } from '../components/ui';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useStore } from '../store';
import { track } from '../telemetry';
import { readWeekAsWorked, writeWeekAsWorked } from '../uiPrefs';
import {
  dayBlocks,
  hourHeight,
  scaleHours,
  slotHeights,
  taskSlots,
} from '../weekColumns';
import { plural } from '../../shared/text';

/** Time changes arrive every ~10 s while an agent runs; the page refetches at most this often. */
const TIME_REFRESH_MS = 5_000;

const DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** The gap under a card, out of its slot in the column. */
const GAP_PX = 2;
/** A card this tall has room for its hours above its title; a lower one shows both on one line. */
const TWO_LINES_PX = 43;

const dateOf = (weekStart: string, plusDays = 0) => {
  const [y, m, d] = weekStart.split('-').map(Number);
  return new Date(y, m - 1, d + plusDays);
};

/** The local Monday (YYYY-MM-DD) of the week `d` falls in; weeks start on Monday. */
export const mondayOf = (d: Date): string =>
  dayKey(
    new Date(
      d.getFullYear(),
      d.getMonth(),
      d.getDate() - ((d.getDay() + 6) % 7),
    ),
  );

/** The Monday `weeks` weeks from `weekStart`. */
export const shiftWeek = (weekStart: string, weeks: number): string =>
  dayKey(dateOf(weekStart, weeks * 7));

/** Hours in quarter steps, like the time booked on a work item. */
const quarters = (seconds: number) => Math.round(seconds / 900) / 4;

/** The exact time as h:mm, for the hover. */
const hmm = (seconds: number) => {
  const m = Math.round(seconds / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};

/** A cell of the table: hours to the quarter, blank for none, the exact time on hover. */
function Hours({ seconds }: { seconds: number }) {
  return (
    <td className="week-hours" title={seconds ? hmm(seconds) : undefined}>
      {seconds ? quarters(seconds) : ''}
    </td>
  );
}

/** A task as its cards and the table name it: the work item id before the title. */
const nameOf = (r: WeekRow) =>
  r.workItem ? `${r.workItem.id} ${r.title}` : r.title;

/** The colour of a task's cards and swatch: its slot's series, or the shared one once the colours ran out. */
const seriesOf = (slot: number | null | undefined) =>
  slot == null ? 'other' : String(slot + 1);

function TaskName({ row }: { row: WeekRow }) {
  return (
    <>
      {row.workItem && <span className="mono">{row.workItem.id}</span>}
      {row.workItem && ' '}
      {row.title}
    </>
  );
}

/**
 * The week as seven columns, Monday to Sunday, on a scale of hours worked (not of the clock): each day's work is
 * stacked from the top as cards, as tall as the time it took but never lower than a line of text: one per task
 * with its day's total, or (`asWorked`) one per task per stretch, in the order worked. The scale ends at the
 * week's longest day and the columns take the height the page has; a week too long for that scrolls.
 * Under the columns, the tasks with their week totals.
 */
function WeekColumns({
  weekStart,
  rows,
  dayTotals,
  asWorked,
}: {
  weekStart: string;
  rows: WeekRow[];
  dayTotals: number[];
  asWorked: boolean;
}) {
  const notify = useStore((s) => s.notify);
  const blocks = useMemo(() => dayBlocks(rows, !asWorked), [rows, asWorked]);
  const slots = useMemo(() => taskSlots(rows), [rows]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.taskId, r])), [rows]);
  // The scale takes what is drawn: booked-only time too, which the measured day totals leave out.
  const scale = scaleHours(
    blocks.map((day) => day.reduce((n, b) => n + b.seconds, 0)),
  );
  // The height the page has for the columns: its own, less its padding and what the chart draws around them.
  const chartRef = useRef<HTMLElement>(null);
  const axisRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const chart = chartRef.current;
    const axis = axisRef.current;
    const page = chart?.parentElement;
    if (!chart || !axis || !page) return;
    const measure = () => {
      const style = getComputedStyle(page);
      const padding =
        (parseFloat(style.paddingTop) || 0) +
        (parseFloat(style.paddingBottom) || 0);
      setRoom(
        page.clientHeight - padding - (chart.offsetHeight - axis.offsetHeight),
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  }, []);
  const hourPx = hourHeight(
    blocks.map((day) => day.length),
    scale,
    room,
  );
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => notify('info', `Copied: ${text}`),
      () => notify('error', 'Could not copy to the clipboard.'),
    );
  return (
    <>
      <section
        ref={chartRef}
        className="week-chart"
        aria-label="Hours per day, by task"
      >
        <div className="week-grid">
          <span />
          {DAYS.map((day, i) => (
            <div
              key={day}
              className={i > 4 ? 'week-day is-weekend' : 'week-day'}
              aria-hidden="true"
            >
              <span>
                {day.slice(0, 3)}{' '}
                <span className="muted">{dateOf(weekStart, i).getDate()}</span>
              </span>
              <span
                className={dayTotals[i] ? 'week-day-total mono' : 'muted'}
                title={dayTotals[i] ? hmm(dayTotals[i]) : undefined}
              >
                {dayTotals[i]
                  ? quarters(dayTotals[i])
                  : blocks[i].length
                    ? 'booked'
                    : 'none'}
              </span>
            </div>
          ))}
          <div
            ref={axisRef}
            className="week-axis mono"
            data-testid="week-axis"
            aria-hidden="true"
            style={{ height: scale * hourPx }}
          >
            {/* 0 at the bottom, where the cards stand; the top value first. */}
            {Array.from({ length: scale + 1 }, (_, i) => scale - i).map((h) => (
              <span
                key={h}
                className={h === 8 ? 'is-day' : undefined}
                style={{ top: (scale - h) * hourPx }}
              >
                {h} h
              </span>
            ))}
          </div>
          {DAYS.map((day, i) => {
            const total = quarters(dayTotals[i]);
            const heights = slotHeights(
              blocks[i].map((b) => b.seconds),
              hourPx,
            );
            return (
              <div
                key={day}
                role="group"
                aria-label={`${day} ${dateOf(weekStart, i).getDate()}, ${
                  dayTotals[i]
                    ? `${plural(total, 'hour')}`
                    : blocks[i].length
                      ? 'booked time only'
                      : 'no time'
                }`}
                className="week-col"
                style={
                  {
                    height: scale * hourPx,
                    '--week-hour': `${hourPx}px`,
                  } as CSSProperties
                }
              >
                {blocks[i].map((b, n) => {
                  const row = byId.get(b.taskId);
                  if (!row) return null;
                  const height = heights[n] - GAP_PX;
                  // Under a quarter the hours round to none: such a card gives its minutes.
                  const worked = quarters(b.seconds);
                  const minutes = Math.max(1, Math.round(b.seconds / 60));
                  const name = nameOf(row);
                  return (
                    <button
                      key={n}
                      type="button"
                      className="week-card"
                      data-series={seriesOf(slots.get(b.taskId))}
                      data-size={height >= TWO_LINES_PX ? 'l' : 's'}
                      style={
                        {
                          height,
                          // The title's lines under the hours: 10 px of padding, 17 px for the hours, 16 px a line.
                          '--week-lines': Math.max(
                            1,
                            Math.floor((height - 27) / 16),
                          ),
                        } as CSSProperties
                      }
                      data-booked={b.booked ? 'true' : undefined}
                      aria-label={`${name}, ${day}, ${
                        worked
                          ? `${plural(worked, 'hour')}`
                          : `${plural(minutes, 'minute')}`
                      }${b.booked ? ' booked' : ''}. Copy to the clipboard`}
                      title={`${name}\n${day}: ${hmm(b.seconds)}${b.booked ? ' booked at Finish' : ''}\nClick to copy`}
                      onClick={() => copy(name)}
                    >
                      <span className="week-card-hours mono">
                        {worked ? `${worked} h` : `${minutes} min`}
                        {b.booked ? ' booked' : ''}
                      </span>
                      <span className="week-card-title">
                        <TaskName row={row} />
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </section>
      {/* The exact numbers, for a timesheet: each task's hours per day, which the cards only round and stack. */}
      <table className="week-table" aria-label="Tasks this week">
        <thead>
          <tr>
            <th>Task</th>
            <th>Project</th>
            {DAYS.map((day, i) => (
              <th key={day} className="week-hours">
                {day.slice(0, 3)} {dateOf(weekStart, i).getDate()}
              </th>
            ))}
            <th className="week-hours">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.taskId}>
              <td>
                <span
                  className="week-swatch"
                  data-series={seriesOf(slots.get(r.taskId))}
                  aria-hidden="true"
                />
                {r.workItem && (
                  <span className="mono muted">{r.workItem.id}</span>
                )}
                {r.workItem && ' '}
                <span>{r.title}</span>
              </td>
              <td className="muted">{r.project ?? ''}</td>
              {r.perDay.map((sec, i) => (
                <Hours key={i} seconds={sec} />
              ))}
              <Hours seconds={r.totalSeconds} />
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td />
            {dayTotals.map((sec, i) => (
              <Hours key={i} seconds={sec} />
            ))}
            <Hours seconds={dayTotals.reduce((n, sec) => n + sec, 0)} />
          </tr>
        </tfoot>
      </table>
    </>
  );
}

/** Whether Week shows the day cards or the timesheet. */
const VIEW_KEY = 'shellie.week.view';

/** The week as a timesheet: a row per work item, hours per day in quarters, measured and booked, AI cost. */
function TimesheetView({ week }: { week: WeekTime }) {
  const notify = useStore((s) => s.notify);
  const t = timesheet(week);
  const copy = () => {
    track('week.copy');
    if (!navigator.clipboard) {
      notify('error', 'The hours could not be copied.');
      return;
    }
    void navigator.clipboard
      .writeText(timesheetTsv(t))
      .then(() => notify('info', 'Hours copied: paste them in a timesheet.'))
      .catch(() => notify('error', 'The hours could not be copied.'));
  };
  const save = async () => {
    track('week.export');
    const saved = await tryInvoke(
      () =>
        api().invoke(
          'file:saveCsv',
          `shellie-week-${week.weekStart}.csv`,
          timesheetCsv(t),
        ),
      notify,
      'The CSV could not be saved.',
    );
    if (!saved) return;
    notify('info', `Saved ${saved.path.split(/[\\/]/).pop()}`, {
      label: 'Show in folder',
      key: `csv:${saved.path}`,
      run: () => void api().invoke('shell:showInFolder', saved.path),
    });
  };
  const days = Array.from({ length: 7 }, (_, i) =>
    dateOf(week.weekStart, i).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
    }),
  );
  const h = (n: number) => (n === 0 ? '–' : String(n));
  return (
    <div className="timesheet">
      <div className="timesheet-actions">
        <button type="button" className="btn" onClick={copy}>
          Copy hours
        </button>
        <button type="button" className="btn" onClick={() => void save()}>
          Export CSV
        </button>
      </div>
      <div className="timesheet-scroll">
        <table className="timesheet-table" aria-label="Timesheet">
          <thead>
            <tr>
              <th scope="col">Work item</th>
              {days.map((d) => (
                <th key={d} scope="col" className="num">
                  {d}
                </th>
              ))}
              <th scope="col" className="num">
                Measured
              </th>
              <th scope="col" className="num">
                Booked
              </th>
              <th scope="col" className="num">
                AI cost
              </th>
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">
                  <div className="timesheet-item">
                    <span>{r.label}</span>
                    <span className="muted small">
                      {[r.project, r.tasks > 1 ? `${r.tasks} tasks` : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                </th>
                {r.days.map((n, i) => (
                  <td key={i} className="num">
                    {h(n)}
                  </td>
                ))}
                <td className="num">{r.measured}</td>
                <td className={r.open ? 'num text-warn' : 'num'}>
                  {bookedText(r)}
                </td>
                <td className="num">{r.aiEur > 0 ? eur(r.aiEur) : '–'}</td>
              </tr>
            ))}
            <tr className="timesheet-total">
              <th scope="row">Total</th>
              {t.totals.days.map((n, i) => (
                <td key={i} className="num">
                  {h(n)}
                </td>
              ))}
              <td className="num">{t.totals.measured}</td>
              <td className="num">{h(t.totals.booked)}</td>
              <td className="num">{eur(t.totals.aiEur)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted week-note">
        Measured is what Shellie saw this week (you, and agents alone, overlap
        once). Booked is the time you chose at Finish: a task's whole time,
        counted in the week it was finished. Hours in quarters; the totals add
        the rounded hours.
      </p>
    </div>
  );
}

/** Every task worked on in a week, across all projects, with its time per day: for filling in timesheets. */
export function WeekScreen() {
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const thisWeek = mondayOf(new Date());
  const [asWorked, setAsWorked] = useState(readWeekAsWorked);
  // Days (the cards) or Timesheet (a row per work item), remembered.
  const [view, setView] = useState<'days' | 'sheet'>(() =>
    local()?.getItem(VIEW_KEY) === 'sheet' ? 'sheet' : 'days',
  );
  const choose = (v: 'days' | 'sheet') => {
    setView(v);
    try {
      local()?.setItem(VIEW_KEY, v);
    } catch {
      // Not kept: Days comes back next time.
    }
  };
  const show = (worked: boolean) => {
    setAsWorked(worked);
    writeWeekAsWorked(worked);
  };
  const {
    value: week,
    error,
    reload,
  } = useLiveQuery(
    () => api().invoke('time:week', weekStart),
    (refetch) => {
      const offs = [
        api().on('time:changed', refetch),
        // AI cost comes from the ledger: its load, new records, price changes.
        api().on('ledger:changed', refetch),
      ];
      return () => offs.forEach((off) => off());
    },
    [weekStart],
    { throttleMs: TIME_REFRESH_MS },
  );

  const first = dateOf(weekStart);
  const last = dateOf(weekStart, 6);
  const range = `${first.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${last.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;

  return (
    <div className="page page-week">
      <PageHeader
        title="Week"
        after={
          <>
            <span className="muted">{range}</span>
            {week && week.totalSeconds > 0 && (
              <span className="week-total mono" title={hmm(week.totalSeconds)}>
                {quarters(week.totalSeconds)} h
              </span>
            )}
          </>
        }
        inline
        commands={
          <>
            <div className="week-mode" role="group" aria-label="View">
              <button
                type="button"
                aria-pressed={view === 'days'}
                onClick={() => choose('days')}
              >
                Days
              </button>
              <button
                type="button"
                aria-pressed={view === 'sheet'}
                onClick={() => choose('sheet')}
              >
                Timesheet
              </button>
            </div>
            {view === 'days' && (
              <div className="week-mode" role="group" aria-label="Cards">
                <button
                  type="button"
                  aria-pressed={!asWorked}
                  title="One card per task a day, with the day's total"
                  onClick={() => show(false)}
                >
                  Per task
                </button>
                <button
                  type="button"
                  aria-pressed={asWorked}
                  title="A card for each stretch of work, in the order worked"
                  onClick={() => show(true)}
                >
                  As worked
                </button>
              </div>
            )}
            <button
              type="button"
              className="btn"
              aria-label="Previous week"
              title="Previous week"
              onClick={() => setWeekStart(shiftWeek(weekStart, -1))}
            >
              <ChevronLeft16Regular aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn"
              disabled={weekStart === thisWeek}
              onClick={() => setWeekStart(thisWeek)}
            >
              This week
            </button>
            <button
              type="button"
              className="btn"
              aria-label="Next week"
              title="Next week"
              disabled={weekStart >= thisWeek}
              onClick={() => setWeekStart(shiftWeek(weekStart, 1))}
            >
              <ChevronRight16Regular aria-hidden="true" />
            </button>
          </>
        }
      />
      <div className="week-body">
        {!week && error ? (
          <Failed what="This week’s time could not be read." onRetry={reload} />
        ) : !week ? (
          <Loading text="Reading the week…" />
        ) : week.rows.length === 0 ? (
          <div className="empty">
            <p>No time measured in this week.</p>
            <p className="small">
              Time counts while a task is open in Shellie with the window in
              front and you are at the keyboard, and while a task's agent is
              working.
            </p>
          </div>
        ) : view === 'sheet' ? (
          <TimesheetView week={week} />
        ) : (
          <>
            <WeekColumns
              weekStart={weekStart}
              rows={week.rows}
              dayTotals={week.dayTotals}
              asWorked={asWorked}
            />
            <p className="muted week-note">
              Time in Shellie and agent time, overlap counted once, in hours
              rounded to the quarter, each number on its own, so rounded numbers
              need not add up. Hover a card or a number for the exact time;
              click a card to copy its task. A lighter, striped card is time you
              booked at Finish for a task with no measured time this week; it
              stands in the day it was booked.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
