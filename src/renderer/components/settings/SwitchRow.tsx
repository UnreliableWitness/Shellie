import type { AppSettings } from '../../../shared/usage';
import { defaultSettings } from '../../../shared/usage';
import { saveSettings, tryInvoke } from '../../api';
import { useStore } from '../../store';
import { SettingRow } from './SettingRow';

type SwitchKey =
  | 'showSplash'
  | 'sendTelemetry'
  | 'notifyOnDone'
  | 'readingNudges'
  | 'teamsSharing';

/** An app setting that is on or off, saved at once. */
export function SwitchRow({
  setting,
  label,
  ...row
}: {
  setting: SwitchKey;
  label: string;
  id: string;
  category: string;
  title: string;
  description?: string;
  keywords?: string[];
  scope?: string;
}) {
  const notify = useStore((s) => s.notify);
  const settings = useStore((s) => s.settings);
  const usual = defaultSettings()[setting];
  const on = settings?.[setting] ?? usual;
  const save = (value: boolean) =>
    void tryInvoke(
      () => saveSettings({ [setting]: value } as Partial<AppSettings>),
      notify,
    );
  return (
    <SettingRow {...row} modified={on !== usual} onReset={() => save(usual)}>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={on}
          disabled={!settings}
          onChange={(e) => save(e.target.checked)}
        />{' '}
        {label}
      </label>
    </SettingRow>
  );
}
