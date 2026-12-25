import { formatDuration } from '../../../shared/time';
import { HelpTip } from '../ui/HelpTip';
import { useBudget } from '../../hooks/useBudget';
import { eur } from '../../format';
import type { HomeStats } from '../../../shared/home';
import { forecastWords } from '../cost/unattendedWords';
import { useUnattended } from '../../hooks/useUnattended';
import { useHomeStats } from '../../hooks/useHomeStats';
import { useProjectBrains } from '../../hooks/useProjectBrains';
import { activeConnection, useStore } from '../../store';
import { track } from '../../telemetry';
import { placeLine } from '../bots/botWords';
import { useBotsState } from '../bots/useBots';
import { useDreamsState } from '../dreams/useDreams';
import { navLine, waitingCount } from '../dreams/dreamWords';
import { plural } from '../../../shared/text';
import { hasSprints } from '../../../shared/trackers';

const VENDORS = [
  { vendor: 'claude', name: 'Claude budget' },
  { vendor: 'copilot', name: 'Copilot budget' },
] as const;

/** This month's budget per vendor, kept up to date (`budget:changed`); a vendor with no budget set is left out. */
function useBudgets(): { name: string; pct: number }[] {
  const views = [useBudget('claude', 0), useBudget('copilot', 0)];
  return VENDORS.flatMap(({ name }, i) => {
    const v = views[i];
    return v && v.budgetEur
      ? [{ name, pct: Math.round((v.spentEur / v.budgetEur) * 100) }]
      : [];
  });
}

/** Home's side column: the month's AI cost and budgets, today's time, and the places, each one click from its page. */
export function HomeSide({ today }: { today: HomeStats | null }) {
  const go = useStore((s) => s.go);
  const month = useHomeStats('month');
  const budgets = useBudgets();
  const unattended = useUnattended();
  const connection = useStore(activeConnection);
  const sprint = useStore((s) =>
    connection ? s.sprints[connection.id]?.sprint.iteration?.name : undefined,
  );
  const { brains, toRead } = useProjectBrains();
  const firstSteps = useStore(
    (s) => s.settings?.onboarding.dismissedAt === null,
  );
  const { view, project } = useDreamsState();
  const waiting = view ? waitingCount(view) : 0;
  const { view: bots } = useBotsState();
  const open = (place: string, to: () => void) => () => {
    track('home.clicked', { band: `place-${place}` });
    to();
  };
  const places: { key: string; name: string; line?: string; go: () => void }[] =
    [
      {
        key: 'sprint',
        // A GitHub project whose board has no sprints: the page lists its open issues.
        name: connection && !hasSprints(connection) ? 'Issues' : 'Sprint',
        line: sprint,
        go: () => go({ kind: 'sprint' }),
      },
      {
        key: 'week',
        name: 'Week',
        line: 'Time per task',
        go: () => go({ kind: 'week' }),
      },
      {
        key: 'cost',
        name: 'Cost',
        line: 'AI cost and hours, to export',
        go: () => go({ kind: 'cost' }),
      },
      ...brains.map((b) => ({
        key: `brain-${b.id}`,
        name: b.name,
        line: toRead.has(b.id) ? 'Something to read' : 'Brain',
        go: () => go({ kind: 'brain', brainId: b.id }),
      })),
      ...(project !== null
        ? [
            {
              key: 'dreams',
              name: 'Dreams',
              line:
                waiting > 0
                  ? `${plural(waiting, 'dream')} to review`
                  : view
                    ? navLine(view).line
                    : undefined,
              go: () => go({ kind: 'dreams' }),
            },
          ]
        : []),
      ...(connection
        ? [
            {
              key: 'bots',
              name: 'Bots',
              line: bots ? placeLine(bots) : undefined,
              go: () => go({ kind: 'bots' }),
            },
            {
              key: 'project',
              name: 'Overview',
              line: connection.project,
              go: () => {
                go({ kind: 'project' });
                track('project.open', { from: 'home' });
              },
            },
          ]
        : []),
      { key: 'secrets', name: 'Secrets', go: () => go({ kind: 'secrets' }) },
      { key: 'settings', name: 'Settings', go: () => go({ kind: 'settings' }) },
      // Until the first steps are done or put away.
      ...(firstSteps
        ? [
            {
              key: 'get-started',
              name: 'Get started',
              go: () => go({ kind: 'get-started' }),
            },
          ]
        : []),
    ];

  return (
    <div className="home-side">
      <section aria-label="AI cost" className="home-side-card">
        <div className="home-side-head">
          <h2 className="home-side-title">AI cost · this month</h2>
          <button
            type="button"
            className="link small"
            onClick={open('cost', () => go({ kind: 'cost' }))}
          >
            Open Cost
          </button>
        </div>
        <p className="home-side-figure">
          <span className="home-side-big">
            {month ? eur(month.costEur) : '–'}
          </span>
          <span className="muted small">tasks, bots and dreams</span>
          <HelpTip label="what AI cost this month counts">
            <p>
              The billable AI cost of this calendar month on this computer: your
              tasks, the bots’ runs and the dreams, at the prices the Cost page
              uses.
            </p>
            <p>
              Not in it: the brain’s own jobs, use that is marked not billable
              and what you use outside Shellie. The Cost page shows those too.
            </p>
          </HelpTip>
        </p>
        {unattended &&
          (unattended.spentEur > 0 || unattended.aboutEur !== null) && (
            <p className="muted small">
              Unattended work: {eur(unattended.spentEur)}.{' '}
              {forecastWords(unattended)}.{' '}
              <HelpTip label="what unattended work counts">
                <p>
                  What bots, dreams and the brain cost on this computer in the
                  budget&rsquo;s period, and what they may still cost. The Cost
                  page says how the forecast is made.
                </p>
              </HelpTip>
            </p>
          )}
        {budgets.map((b) => (
          <div key={b.name} className="home-side-budget">
            <div className="home-side-budget-line small">
              <span>{b.name}</span>
              <span
                className={
                  b.pct > 100
                    ? 'text-red mono'
                    : b.pct > 90
                      ? 'text-warn mono'
                      : 'mono'
                }
              >
                {`${b.pct}%`}
              </span>
            </div>
            <div
              role="meter"
              aria-label={b.name}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, b.pct)}
              aria-valuetext={`${b.pct}% of the budget`}
              className={
                b.pct > 100 ? 'home-side-bar is-over' : 'home-side-bar'
              }
            >
              <div style={{ width: `${Math.min(100, b.pct)}%` }} />
            </div>
          </div>
        ))}
        {budgets.length > 0 && (
          <p className="muted small home-side-note">
            Budgets count all use in their own month, outside Shellie too
          </p>
        )}
      </section>
      <section aria-label="Time today" className="home-side-card">
        <div className="home-side-head">
          <h2 className="home-side-title">Time · today</h2>
          <button
            type="button"
            className="link small"
            onClick={open('week', () => go({ kind: 'week' }))}
          >
            Open Week
          </button>
        </div>
        <p className="home-side-figure">
          <span className="home-side-big">
            {today ? formatDuration(today.activeSeconds) : '–'}
          </span>
          {today && (
            <span className="muted small">
              {`you · ${formatDuration(today.agentSeconds)} agents`}
            </span>
          )}
        </p>
      </section>
      <nav aria-label="Places" className="home-side-card home-side-places">
        <h2 className="home-side-title">Places</h2>
        <ul>
          {places.map((p) => (
            <li key={p.key}>
              <button
                type="button"
                onClick={open(
                  p.key.startsWith('brain-') ? 'brain' : p.key,
                  p.go,
                )}
              >
                <span>{p.name}</span>
                {p.line && <span className="muted small">{p.line}</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
