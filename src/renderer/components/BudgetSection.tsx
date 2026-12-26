import { useLiveQuery, NO_SUBSCRIBE } from '../hooks/useLiveQuery';
import { Failed, Loading } from './ui/LoadState';
import { useEffect, useState } from 'react';
import {
  BUDGETS,
  type BudgetSettings,
  type Vendor,
  VENDORS,
} from '../../shared/budget';
import { api, saveSettings, tryInvoke } from '../api';
import { type AppSettings, defaultSettings } from '../../shared/usage';
import { useStore } from '../store';
import { SavedInput } from './settings/SavedInput';
import { SettingRow, SettingsCategory } from './settings/SettingRow';
import { useCostServerStatus } from './CostServerSection';

const help = (v: Vendor) =>
  `${v === 'other' ? 'Your monthly budget for every other provider' : `Your monthly ${BUDGETS[v].name} budget`}. Home and AI and cost show the spend of ${BUDGETS[v].counts} on this computer against it. Once it is used up, bots, dreams and the brain’s own jobs on it wait; what you start yourself still runs.`;

const perBudget = <T,>(of: (v: Vendor) => T) =>
  Object.fromEntries(VENDORS.map((v) => [v, of(v)])) as Record<Vendor, T>;

const amountWrong = (name: string) => (raw: string) =>
  raw.trim() === '' || (Number.isFinite(Number(raw)) && Number(raw) > 0)
    ? null
    : `The ${name} budget must be a positive amount, or empty for none.`;
const dayWrong = (raw: string) =>
  /^\d+$/.test(raw.trim()) && Number(raw) >= 1 && Number(raw) <= 28
    ? null
    : 'Month start day must be 1 to 28.';

/** Settings: the monthly budgets, their reset days and which warnings to show. Each change saves by itself. */
export function BudgetSection({
  managed: managedProp,
}: {
  /** A budget set by the cost server: its amount and start day are read-only. Default: from the cost server status. */
  managed?: Partial<Record<Vendor, boolean>>;
}) {
  const notify = useStore((s) => s.notify);
  const go = useStore((s) => s.go);
  const [server] = useCostServerStatus();
  const tiers = server?.budgets ?? null;
  const managed = managedProp ?? perBudget((v) => Boolean(tiers?.[v]));
  const [saved, setSaved] = useState<AppSettings | null>(null);

  // Read once; a failure shows in place (with Try again), not as a notice.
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

  const defaults = defaultSettings();
  return (
    <SettingsCategory id="budgets" title="Budgets">
      {!saved &&
        (read.error ? (
          <Failed
            what="Your budgets could not be read."
            onRetry={read.reload}
          />
        ) : (
          <Loading text="Reading your budgets…" />
        ))}
      {saved && (
        <SettingRow
          id="user-budget-order"
          category="Budgets"
          title="Who does the work"
          description="Which agent and model goes first for tasks, bots and brains, which takes over when a budget is used, and whether tasks are shared between agents."
          keywords={[
            'share',
            'load',
            'balance',
            'fallback',
            'model',
            'Codex',
            'Claude Code',
            'OpenCode',
          ]}
        >
          <button
            type="button"
            className="btn"
            onClick={() => go({ kind: 'cost', tab: 'order' })}
          >
            Choose who does the work
          </button>
        </SettingRow>
      )}
      {saved &&
        VENDORS.map((vendor) => {
          const locked = managed[vendor];
          const tier = tiers?.[vendor];
          const name = BUDGETS[vendor].name;
          const stored = saved[BUDGETS[vendor].settingsKey];
          const initial = defaults[BUDGETS[vendor].settingsKey];
          // A managed budget shows the server's amount and start day, not the local ones.
          const shown = locked && tier ? tier : stored;
          const alertBox = (
            key: keyof BudgetSettings['alerts'],
            label: string,
          ) => (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={stored.alerts[key]}
                onChange={(e) =>
                  void save(vendor, {
                    alerts: { ...stored.alerts, [key]: e.target.checked },
                  })
                }
              />
              {label}
            </label>
          );
          const alertsChanged = (
            Object.keys(initial.alerts) as (keyof BudgetSettings['alerts'])[]
          ).some((k) => stored.alerts[k] !== initial.alerts[k]);
          return (
            <div key={vendor} role="group" aria-label={`${name} budget`}>
              <SettingRow
                id={`user-budget-${vendor}-amount`}
                category="Budgets"
                title={`${name} monthly budget`}
                description={help(vendor)}
                keywords={['Monthly budget', 'EUR', 'spend', 'limit']}
                modified={!locked && stored.monthlyEur !== initial.monthlyEur}
                onReset={
                  locked
                    ? undefined
                    : () =>
                        void save(vendor, { monthlyEur: initial.monthlyEur })
                }
              >
                <SavedInput
                  id={`budget-eur-${vendor}`}
                  aria-label="Monthly budget (€)"
                  type="number"
                  min={1}
                  step="any"
                  placeholder="No budget"
                  disabled={locked}
                  value={
                    shown.monthlyEur === null ? '' : String(shown.monthlyEur)
                  }
                  check={amountWrong(name)}
                  onSave={(raw) =>
                    save(vendor, {
                      monthlyEur: raw.trim() === '' ? null : Number(raw),
                    })
                  }
                />
                {locked && (
                  <>
                    {' '}
                    <span className="small muted">Set by your cost server</span>
                  </>
                )}
              </SettingRow>
              <SettingRow
                id={`user-budget-${vendor}-start`}
                category="Budgets"
                title={`${name} month start`}
                description="The day of the month the budget starts again (1 to 28)."
                keywords={['Month starts on day', 'month start day', 'reset']}
                modified={
                  !locked && stored.monthStartDay !== initial.monthStartDay
                }
                onReset={
                  locked
                    ? undefined
                    : () =>
                        void save(vendor, {
                          monthStartDay: initial.monthStartDay,
                        })
                }
              >
                <SavedInput
                  id={`budget-day-${vendor}`}
                  aria-label="Month starts on day"
                  type="number"
                  min={1}
                  max={28}
                  disabled={locked}
                  value={String(shown.monthStartDay)}
                  check={dayWrong}
                  onSave={(raw) => save(vendor, { monthStartDay: Number(raw) })}
                />
              </SettingRow>
              <SettingRow
                id={`user-budget-${vendor}-spread`}
                category="Budgets"
                title={`${name} spread over the month`}
                description="Today’s share is what is left of the budget, divided by the days left. Once it is used, bots, dreams and the brain’s own jobs wait until tomorrow. Off: they go on until the month’s budget is used up."
                keywords={['today’s share', 'per day', 'unattended work']}
                modified={stored.spread === false}
                onReset={() => void save(vendor, { spread: true })}
              >
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={stored.spread !== false}
                    onChange={(e) =>
                      void save(vendor, { spread: e.target.checked })
                    }
                  />
                  Spread over the month
                </label>
              </SettingRow>
              <SettingRow
                id={`user-budget-${vendor}-alerts`}
                category="Budgets"
                title={`${name} warnings`}
                description="Which warnings the Cost page shows for this budget."
                keywords={['alerts', '80%', 'forecast', 'used up']}
                modified={alertsChanged}
                onReset={() => void save(vendor, { alerts: initial.alerts })}
              >
                <div>
                  {alertBox('at80', 'Warn at 80% of the budget')}
                  {alertBox('forecastOver', 'Warn when the forecast goes over')}
                  {alertBox(
                    'at100',
                    'Warn when the budget, or today’s share of it, is used',
                  )}
                </div>
              </SettingRow>
            </div>
          );
        })}
    </SettingsCategory>
  );
}
