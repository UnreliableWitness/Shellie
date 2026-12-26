import { nextStep, startsOn } from '../../../shared/roomToday';
import { stepLabel } from '../../../shared/taskOrder';
import { useStartChoice } from '../../hooks/useRoomToday';
import { StartsOn } from './StartsOn';
import { BUDGETS } from '../../../shared/budget';
import type { BudgetToday } from '../../../shared/budgetToday';
import { eur } from '../../format';
import { useBudgetsToday } from '../../hooks/useBudgetsToday';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import { Band } from '../home/Band';
import { HelpTip } from '../ui/HelpTip';
import { BudgetBar, usedPct } from './BudgetBar';

function Row({ budget: b }: { budget: BudgetToday }) {
  const name = `${BUDGETS[b.vendor].name} budget`;
  const reading = b.state === 'reading';
  return (
    <li aria-label={name} className="today-budget">
      <span className="today-budget-name">{BUDGETS[b.vendor].name}</span>
      <span
        role="meter"
        aria-label={`${name}, today’s share`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={usedPct(b)}
        aria-valuetext={
          reading
            ? 'Reading the usage'
            : b.state === 'over'
              ? 'This month’s budget is used'
              : `${eur(b.todayEur)} of ${eur(b.shareEur)}`
        }
      >
        <BudgetBar budget={b} />
      </span>
      {reading ? (
        <span className="muted">Reading the usage…</span>
      ) : (
        <>
          <span className={`today-budget-left is-${b.state}`}>
            {b.state === 'over'
              ? 'This month’s budget is used'
              : b.state === 'used'
                ? 'Today’s share is used'
                : `${eur(b.leftEur)} left today`}
          </span>
          <span className="muted">
            {b.state === 'over'
              ? `${eur(b.todayEur)} today`
              : `${eur(b.todayEur)} of ${eur(b.shareEur)}`}
          </span>
          <span
            className={
              b.state === 'over'
                ? 'text-red'
                : b.forecastEur !== null && b.forecastEur > b.budgetEur
                  ? 'text-warn'
                  : 'muted'
            }
          >
            {`month ${eur(b.spentEur)} of ${eur(b.budgetEur)}`}
            {b.forecastEur !== null && `, on pace for ${eur(b.forecastEur)}`}
          </span>
          {b.holds && (
            <span className="today-budget-note muted small">
              Bots, dreams and the brain&rsquo;s own jobs on it wait until
              tomorrow.
            </span>
          )}
          {b.unpriced && (
            <span className="today-budget-note muted small">
              Some use has no price, so more is used.
            </span>
          )}
        </>
      )}
    </li>
  );
}

/** Which agent a new task starts on now, and which one after it. */
function NewTasksGo() {
  const s = useStartChoice();
  if (!s) return null;
  if (s.choice.moved || s.choice.noRoom) return <StartsOn choice={s.choice} />;
  const now = startsOn(s.choice, s.room.order);
  const next = nextStep(s.room, s.ticked);
  if (!now || !next) return null;
  return (
    <p className="muted small starts-on">
      {s.room.share
        ? `New tasks go to the agent with the most left today, now ${stepLabel(now)}.`
        : `New tasks go to ${stepLabel(now)}. When its share is used: ${stepLabel(next)}.`}
    </p>
  );
}

/** Home's band on the monthly budgets: what is left of each today, and how the month goes. */
export function TodayBudgets({
  here = false,
}: {
  /** On the page where budgets are set, right above it: no links that lead there. */
  here?: boolean;
}) {
  const go = useStore((s) => s.go);
  const budgets = useBudgetsToday();
  if (!budgets) return null;
  const open = (to: Parameters<typeof go>[0]) => () => {
    track('home.clicked', { band: 'budget-today' });
    go(to);
  };
  const settings = { kind: 'cost', tab: 'budgets' } as const;
  if (budgets.length === 0)
    return (
      <>
        <NewTasksGo />
        {!here && (
          <p className="muted small today-budgets-none">
            No budgets set, so Shellie does not say what is left today.{' '}
            <button type="button" className="link" onClick={open(settings)}>
              Set one
            </button>
          </p>
        )}
      </>
    );
  return (
    <Band
      title="Today’s budget"
      aside={
        <span className="today-budgets-aside small">
          <HelpTip label="today’s budget">
            <p>
              Today&rsquo;s share is what was left of a monthly budget this
              morning, spread over the days left, today included. A day that
              uses less leaves more for the next.
            </p>
            <p>
              All use on this computer counts, your own tasks and use outside
              Shellie too, at the prices the Cost page uses. Once it is used,
              unattended work waits until tomorrow, unless you switched that off
              for the budget. Nothing you start yourself is stopped by it.
            </p>
          </HelpTip>
          <button
            type="button"
            className="link"
            onClick={open({ kind: 'cost', tab: 'order' })}
          >
            Who does the work
          </button>
          {!here && (
            <button type="button" className="link" onClick={open(settings)}>
              Change
            </button>
          )}
        </span>
      }
    >
      <NewTasksGo />
      <ul className="today-budgets">
        {budgets.map((b) => (
          <Row key={b.vendor} budget={b} />
        ))}
      </ul>
    </Band>
  );
}
