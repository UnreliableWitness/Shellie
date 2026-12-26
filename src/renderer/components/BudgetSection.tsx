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
import { SettingRow, SettingsCategory } from './settings/SettingRow';
import { useCostServerStatus } from './CostServerSection';

type Draft = {
  monthlyEur: string;
  monthStartDay: string;
  alerts: BudgetSettings['alerts'];
  spread: boolean;
};
type Drafts = Record<Vendor, Draft>;

const help = (v: Vendor) =>
  `${v === 'other' ? 'Your monthly budget for every other provider' : `Your monthly ${BUDGETS[v].name} budget`}. Home and AI and cost show the spend of ${BUDGETS[v].counts} on this computer against it. Once it is used up, bots, dreams and the brain’s own jobs on it wait; what you start yourself still runs.`;

const perBudget = <T,>(of: (v: Vendor) => T) =>
  Object.fromEntries(VENDORS.map((v) => [v, of(v)])) as Record<Vendor, T>;

const toDraft = (b: BudgetSettings): Draft => ({
  monthlyEur: b.monthlyEur === null ? '' : String(b.monthlyEur),
  monthStartDay: String(b.monthStartDay),
  alerts: b.alerts,
  spread: b.spread !== false,
});

/** Settings: the monthly budgets, their reset days and which warnings to show. */
export function BudgetSection({
  managed: managedProp,
}: {
  /** A budget set by the cost server: its amount and start day are read-only. Default: from the cost server status. */
  managed?: Partial<Record<Vendor, boolean>>;
}) {
  const notify = useStore((s) => s.notify);
  const [server] = useCostServerStatus();
  const tiers = server?.budgets ?? null;
  const managed = managedProp ?? perBudget((v) => Boolean(tiers?.[v]));
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const [saved, setSaved] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read once; a failure shows in place (with Try again), not as a notice.
  const read = useLiveQuery(
    () => api().invoke('settings:get'),
    NO_SUBSCRIBE,
    [],
  );
  useEffect(() => {
    const s = read.value;
    if (!s) return;
    setSaved(s);
    setDrafts(perBudget((v) => toDraft(s[BUDGETS[v].settingsKey])));
  }, [read.value]);

  const save = async () => {
    if (!drafts) return;
    const patch: Partial<
      Record<(typeof BUDGETS)[Vendor]['settingsKey'], BudgetSettings>
    > = {};
    for (const vendor of VENDORS) {
      const draft = drafts[vendor];
      const raw = draft.monthlyEur.trim();
      const monthlyEur = raw === '' ? null : Number(raw);
      if (managed[vendor]) {
        // The server sets the amount and start day: keep the local ones as they were, save the alerts.
        patch[BUDGETS[vendor].settingsKey] = {
          monthlyEur,
          monthStartDay: Number(draft.monthStartDay),
          alerts: draft.alerts,
          spread: draft.spread,
        };
        continue;
      }
      if (
        monthlyEur !== null &&
        !(Number.isFinite(monthlyEur) && monthlyEur > 0)
      ) {
        setError(
          `The ${BUDGETS[vendor].name} budget must be a positive amount, or empty for none.`,
        );
        return;
      }
      const day = Number(draft.monthStartDay);
      if (!/^\d+$/.test(draft.monthStartDay.trim()) || day < 1 || day > 28) {
        setError('Month start day must be 1 to 28.');
        return;
      }
      patch[BUDGETS[vendor].settingsKey] = {
        monthlyEur,
        monthStartDay: day,
        alerts: draft.alerts,
        spread: draft.spread,
      };
    }
    setError(null);
    const next = await tryInvoke(() => saveSettings(patch), notify);
    if (next) {
      setSaved(next);
      notify('info', 'Settings saved');
    }
  };

  const update = (vendor: Vendor, next: Partial<Draft>) =>
    setDrafts((d) => d && { ...d, [vendor]: { ...d[vendor], ...next } });

  /** Puts one part of a budget back to its default in the form and saves only that part. */
  const reset = async (
    vendor: Vendor,
    part: Partial<BudgetSettings>,
    form: Partial<Draft>,
  ) => {
    update(vendor, form);
    setError(null);
    const next = await tryInvoke(
      () =>
        saveSettings((fresh) => ({
          [BUDGETS[vendor].settingsKey]: {
            ...fresh[BUDGETS[vendor].settingsKey],
            ...part,
          },
        })),
      notify,
    );
    if (next) setSaved(next);
  };

  /** Saved at once: it is no part of the form. */
  const shareTasks = async (on: boolean) => {
    const next = await tryInvoke(
      () => saveSettings({ shareTasks: on }),
      notify,
    );
    if (next) setSaved(next);
  };

  const alertBox = (
    vendor: Vendor,
    key: keyof Draft['alerts'],
    label: string,
  ) =>
    drafts && (
      <label className="checkbox">
        <input
          type="checkbox"
          checked={drafts[vendor].alerts[key]}
          onChange={(e) =>
            update(vendor, {
              alerts: { ...drafts[vendor].alerts, [key]: e.target.checked },
            })
          }
        />
        {label}
      </label>
    );

  const defaults = defaultSettings();
  return (
    <SettingsCategory id="budgets" title="Budgets">
      {!drafts &&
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
          id="user-budget-share-tasks"
          category="Budgets"
          title="Share tasks between agents"
          description="Each new task goes to the agent whose budget has the most left today. Off: a new task goes to another agent only when today’s share of your own is used. An agent you pick yourself is never changed."
          keywords={['load', 'balance', 'Codex', 'Claude Code', 'OpenCode']}
          modified={saved.shareTasks}
          onReset={() => void shareTasks(false)}
        >
          <label className="checkbox">
            <input
              type="checkbox"
              checked={saved.shareTasks}
              onChange={(e) => void shareTasks(e.target.checked)}
            />
            Share tasks between agents
          </label>
        </SettingRow>
      )}
      {drafts &&
        saved &&
        VENDORS.map((vendor) => {
          const locked = managed[vendor];
          const tier = tiers?.[vendor];
          const name = BUDGETS[vendor].name;
          const stored = saved[BUDGETS[vendor].settingsKey];
          const initial = defaults[BUDGETS[vendor].settingsKey];
          // A managed budget shows the server's amount and start day, not the local ones.
          const d =
            locked && tier
              ? {
                  ...drafts[vendor],
                  monthlyEur: String(tier.monthlyEur),
                  monthStartDay: String(tier.monthStartDay),
                }
              : drafts[vendor];
          const alertsChanged = (
            Object.keys(initial.alerts) as (keyof Draft['alerts'])[]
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
                        void reset(
                          vendor,
                          { monthlyEur: initial.monthlyEur },
                          { monthlyEur: toDraft(initial).monthlyEur },
                        )
                }
              >
                <input
                  id={`budget-eur-${vendor}`}
                  aria-label="Monthly budget (€)"
                  className="field mono"
                  type="number"
                  min={1}
                  step="any"
                  placeholder="No budget"
                  disabled={locked}
                  value={d.monthlyEur}
                  onChange={(e) =>
                    update(vendor, { monthlyEur: e.target.value })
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
                        void reset(
                          vendor,
                          { monthStartDay: initial.monthStartDay },
                          { monthStartDay: toDraft(initial).monthStartDay },
                        )
                }
              >
                <input
                  id={`budget-day-${vendor}`}
                  aria-label="Month starts on day"
                  className="field mono"
                  type="number"
                  min={1}
                  max={28}
                  disabled={locked}
                  value={d.monthStartDay}
                  onChange={(e) =>
                    update(vendor, { monthStartDay: e.target.value })
                  }
                />
              </SettingRow>
              <SettingRow
                id={`user-budget-${vendor}-spread`}
                category="Budgets"
                title={`${name} spread over the month`}
                description="Today’s share is what is left of the budget, divided by the days left. Once it is used, bots, dreams and the brain’s own jobs wait until tomorrow. Off: they go on until the month’s budget is used up."
                keywords={['today’s share', 'per day', 'unattended work']}
                modified={stored.spread === false}
                onReset={() =>
                  void reset(vendor, { spread: true }, { spread: true })
                }
              >
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={d.spread}
                    onChange={(e) =>
                      update(vendor, { spread: e.target.checked })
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
                onReset={() =>
                  void reset(
                    vendor,
                    { alerts: initial.alerts },
                    { alerts: initial.alerts },
                  )
                }
              >
                <div>
                  {alertBox(vendor, 'at80', 'Warn at 80% of the budget')}
                  {alertBox(
                    vendor,
                    'forecastOver',
                    'Warn when the forecast goes over',
                  )}
                  {alertBox(
                    vendor,
                    'at100',
                    'Warn when the budget, or today’s share of it, is used',
                  )}
                </div>
              </SettingRow>
            </div>
          );
        })}
      {drafts && saved && (
        <div className="settings-actions">
          <button type="button" className="btn btn-primary" onClick={save}>
            Save
          </button>
          {error && (
            <div role="alert" className="conn-status-bad">
              {error}
            </div>
          )}
        </div>
      )}
    </SettingsCategory>
  );
}
