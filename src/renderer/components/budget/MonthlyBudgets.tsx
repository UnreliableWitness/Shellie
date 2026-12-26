import { useEffect, useState } from 'react';
import {
  BUDGETS,
  type BudgetSettings,
  type Vendor,
  VENDORS,
} from '../../../shared/budget';
import type { AppSettings } from '../../../shared/usage';
import { api, saveSettings, tryInvoke } from '../../api';
import { eur } from '../../format';
import { useBudgetQuery } from '../../hooks/useBudget';
import { NO_SUBSCRIBE, useLiveQuery } from '../../hooks/useLiveQuery';
import { useStore } from '../../store';
import { useCostServerStatus } from '../cost/CostServer';
import { budgetFieldId } from './budgetField';
import { Band } from '../home/Band';
import { SavedInput } from '../settings/SavedInput';
import { HelpTip } from '../ui/HelpTip';
import { Failed, Loading } from '../ui/LoadState';

const amountWrong = (name: string) => (raw: string) =>
  raw.trim() === '' || (Number.isFinite(Number(raw)) && Number(raw) > 0)
    ? null
    : `The ${name} budget must be a positive amount, or empty for none.`;
const dayWrong = (raw: string) =>
  /^\d+$/.test(raw.trim()) && Number(raw) >= 1 && Number(raw) <= 28
    ? null
    : 'Month start day must be 1 to 28.';

/** What went of the budget this month, as a bar and in words. */
function Spent({ vendor }: { vendor: Vendor }) {
  const { value: v, error } = useBudgetQuery(vendor, 0);
  if (!v || !v.scanned)
    return (
      <span className="muted small">
        {error ? 'What was spent could not be read' : 'Reading the usage…'}
      </span>
    );
  const over = v.budgetEur !== null && v.spentEur > v.budgetEur;
  const pct = v.budgetEur
    ? Math.min(100, Math.round((100 * v.spentEur) / v.budgetEur))
    : 0;
  return (
    <span className="month-budget-spent">
      {v.budgetEur !== null && (
        <span
          className={`budget-bar${over ? ' is-over' : ''}`}
          aria-hidden="true"
        >
          <i style={{ width: `${pct}%` }} />
        </span>
      )}
      <span className={over ? 'text-red' : 'muted'}>
        {`${eur(v.spentEur)} spent`}
        {v.budgetEur !== null &&
          (over
            ? `, ${eur(v.spentEur - v.budgetEur)} over`
            : `, ${eur(v.budgetEur - v.spentEur)} left`)}
      </span>
    </span>
  );
}

function BudgetRow({
  vendor,
  stored,
  set,
  onSave,
}: {
  vendor: Vendor;
  stored: BudgetSettings;
  /** What the cost server set: the amount and start day are read-only then. */
  set: { monthlyEur: number | null; monthStartDay: number } | null;
  onSave: (part: Partial<BudgetSettings>) => Promise<boolean>;
}) {
  const [more, setMore] = useState(false);
  const { name } = BUDGETS[vendor];
  const shown = set ?? stored;
  const alertBox = (key: keyof BudgetSettings['alerts'], label: string) => (
    <label className="checkbox">
      <input
        type="checkbox"
        checked={stored.alerts[key]}
        onChange={(e) =>
          void onSave({
            alerts: { ...stored.alerts, [key]: e.target.checked },
          })
        }
      />
      {label}
    </label>
  );
  return (
    <li role="group" aria-label={`${name} budget`} className="month-budget">
      <span className="today-budget-name">{name}</span>
      <span className="month-budget-amount">
        <span aria-hidden="true">€</span>
        <SavedInput
          id={budgetFieldId(vendor)}
          aria-label={`${name} budget a month, in euros`}
          type="number"
          min={1}
          step="any"
          placeholder="No budget"
          disabled={set !== null}
          value={shown.monthlyEur === null ? '' : String(shown.monthlyEur)}
          check={amountWrong(name)}
          onSave={(raw) =>
            onSave({ monthlyEur: raw.trim() === '' ? null : Number(raw) })
          }
        />
        {set && <span className="small muted">Set by your cost server</span>}
      </span>
      <Spent vendor={vendor} />
      <button
        type="button"
        className="btn btn-sm"
        aria-expanded={more}
        aria-label={`${more ? 'Less' : 'More'} about the ${name} budget`}
        onClick={() => setMore((m) => !m)}
      >
        {more ? 'Less' : 'More'}
      </button>
      {more && (
        <div className="month-budget-more">
          <span className="month-budget-amount">
            <label htmlFor={`budget-day-${vendor}`}>Month starts on day</label>
            <SavedInput
              id={`budget-day-${vendor}`}
              type="number"
              min={1}
              max={28}
              disabled={set !== null}
              value={String(shown.monthStartDay)}
              check={dayWrong}
              onSave={(raw) => onSave({ monthStartDay: Number(raw) })}
            />
          </span>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={stored.spread !== false}
              onChange={(e) => void onSave({ spread: e.target.checked })}
            />
            Spread over the month
          </label>
          {alertBox('at80', 'Warn at 80%')}
          {alertBox(
            'forecastOver',
            'Warn when the month is on pace to go over',
          )}
          {alertBox('at100', 'Warn when it, or today’s share, is used')}
        </div>
      )}
    </li>
  );
}

/** The monthly budgets, each changed where it stands. Every change saves by itself. */
export function MonthlyBudgets() {
  const notify = useStore((s) => s.notify);
  const [server] = useCostServerStatus();
  const [saved, setSaved] = useState<AppSettings | null>(null);
  const read = useLiveQuery(
    () => api().invoke('settings:get'),
    NO_SUBSCRIBE,
    [],
  );
  useEffect(() => {
    if (read.value) setSaved(read.value);
  }, [read.value]);

  /** Saves one part of a budget on top of the settings as they are. */
  const save = async (vendor: Vendor, part: Partial<BudgetSettings>) => {
    const key = BUDGETS[vendor].settingsKey;
    const next = await tryInvoke(
      () => saveSettings((fresh) => ({ [key]: { ...fresh[key], ...part } })),
      notify,
    );
    if (next) setSaved(next);
    return next !== undefined;
  };

  return (
    <Band
      title="Monthly budgets"
      aside={
        <HelpTip label="the monthly budgets">
          <p>
            Everything spent on this computer counts, your own tasks and use
            outside Shellie too.
          </p>
          <ul>
            {VENDORS.map((v) => (
              <li key={v}>
                {BUDGETS[v].name}: {BUDGETS[v].counts.replace(/,$/, '')}
              </li>
            ))}
          </ul>
          <p>
            Once a budget is used up, bots, dreams and the brain&rsquo;s own
            jobs on it wait. What you start yourself still runs.
          </p>
          <p>
            Spread over the month: today&rsquo;s share is what is left, divided
            by the days left. Once it is used, that work waits until tomorrow.
            Off: it goes on until the whole month is used up.
          </p>
        </HelpTip>
      }
    >
      {saved ? (
        <ul className="month-budgets">
          {VENDORS.map((v) => (
            <BudgetRow
              key={v}
              vendor={v}
              stored={saved[BUDGETS[v].settingsKey]}
              set={server?.budgets?.[v] ?? null}
              onSave={(part) => save(v, part)}
            />
          ))}
        </ul>
      ) : read.error ? (
        <Failed what="Your budgets could not be read." onRetry={read.reload} />
      ) : (
        <Loading text="Reading your budgets…" />
      )}
    </Band>
  );
}
