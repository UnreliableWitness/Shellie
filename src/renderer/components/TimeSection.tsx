import { useLiveQuery, NO_SUBSCRIBE } from '../hooks/useLiveQuery';
import { Failed, Loading } from './ui/LoadState';
import { useEffect, useState } from 'react';
import { api, saveSettings, tryInvoke } from '../api';
import { useStore } from '../store';
import { minutesOf } from '../../shared/time';
import { type AppSettings, defaultSettings } from '../../shared/usage';
import { SavedInput, SavedNote } from './settings/SavedInput';
import { useSavedField } from './settings/useSavedField';
import { SettingRow, SettingsCategory } from './settings/SettingRow';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type Hours = Pick<AppSettings['workHours'], 'start' | 'end'>;
const hoursWrong = (h: Hours) =>
  h.start && h.end && minutesOf(h.end) > minutesOf(h.start)
    ? null
    : 'Working hours must end after they start';
const idleWrong = (raw: string) =>
  /^\d+$/.test(raw.trim()) && Number(raw) >= 1 && Number(raw) <= 60
    ? null
    : 'Idle minutes must be a whole number from 1 to 60';

const sameDays = (a: number[], b: number[]) =>
  [...a].sort().join(',') === [...b].sort().join(',');

/** Start and end are kept together: a new start may only be right with its new end. */
function HoursField({
  value,
  onSave,
}: {
  value: Hours;
  onSave: (hours: Hours) => Promise<boolean>;
}) {
  const { draft, set, commit, error, kept } = useSavedField({
    saved: value,
    check: hoursWrong,
    save: onSave,
  });
  const field = (key: keyof Hours, label: string) => (
    <>
      <label htmlFor={`time-${key}`}>{label}</label>
      <input
        id={`time-${key}`}
        className="field mono"
        type="time"
        value={draft[key]}
        onChange={(e) => set({ ...draft, [key]: e.target.value })}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </>
  );
  return (
    <div
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) commit();
      }}
    >
      <div className="conn-form">
        {field('start', 'Working hours start')}
        {field('end', 'Working hours end')}
      </div>
      <SavedNote error={error} kept={kept} />
    </div>
  );
}

/** Settings: working hours, idle timeout and which days count. Each change saves by itself. */
export function TimeSection() {
  const notify = useStore((s) => s.notify);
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

  const save = async (patch: Parameters<typeof saveSettings>[0]) => {
    const next = await tryInvoke(() => saveSettings(patch), notify);
    if (next) setSaved(next);
    return next !== undefined;
  };
  const saveHours = (hours: Partial<AppSettings['workHours']>) =>
    save((fresh) => ({ workHours: { ...fresh.workHours, ...hours } }));

  const defaults = defaultSettings();
  return (
    <SettingsCategory id="time" title="Time tracking">
      {!saved &&
        (read.error ? (
          <Failed
            what="Your time settings could not be read."
            onRetry={read.reload}
          />
        ) : (
          <Loading text="Reading your time settings…" />
        ))}
      {saved && (
        <>
          <SettingRow
            id="user-time-hours"
            category="Time tracking"
            title="Working hours"
            description="Wall clock time counts within these hours only."
            keywords={[
              'Working hours start',
              'Working hours end',
              'wall clock',
            ]}
            modified={
              saved.workHours.start !== defaults.workHours.start ||
              saved.workHours.end !== defaults.workHours.end
            }
            onReset={() =>
              void saveHours({
                start: defaults.workHours.start,
                end: defaults.workHours.end,
              })
            }
          >
            <HoursField
              value={{
                start: saved.workHours.start,
                end: saved.workHours.end,
              }}
              onSave={saveHours}
            />
          </SettingRow>
          <SettingRow
            id="user-time-days"
            category="Time tracking"
            title="Working days"
            description="The days of the week that count as working days."
            keywords={DAYS}
            modified={!sameDays(saved.workHours.days, defaults.workHours.days)}
            onReset={() => void saveHours({ days: defaults.workHours.days })}
          >
            <div>
              {DAYS.map((d, i) => (
                <label key={d} className="checkbox">
                  <input
                    type="checkbox"
                    checked={saved.workHours.days.includes(i)}
                    onChange={(e) => {
                      const on = e.target.checked;
                      void save(({ workHours }) => ({
                        workHours: {
                          ...workHours,
                          days: [
                            ...workHours.days.filter((x) => x !== i),
                            ...(on ? [i] : []),
                          ].sort(),
                        },
                      }));
                    }}
                  />
                  {d}
                </label>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            id="user-time-idle"
            category="Time tracking"
            title="Idle minutes"
            description="Shellie time stops counting after this many minutes without input (1 to 60)."
            keywords={['timeout', 'away']}
            modified={saved.idleMinutes !== defaults.idleMinutes}
            onReset={() => void save({ idleMinutes: defaults.idleMinutes })}
          >
            <SavedInput
              id="time-idle"
              aria-label="Idle minutes"
              type="number"
              min={1}
              max={60}
              value={String(saved.idleMinutes)}
              check={idleWrong}
              onSave={(raw) => save({ idleMinutes: Number(raw) })}
            />
          </SettingRow>
        </>
      )}
    </SettingsCategory>
  );
}
