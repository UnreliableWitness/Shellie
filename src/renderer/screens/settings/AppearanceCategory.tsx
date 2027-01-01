import { DEFAULT_LOOK, type Look } from '../../../shared/look';
import type { ThemeChoice } from '../../../shared/theme';
import { saveSettings, tryInvoke } from '../../api';
import { LookPicker } from '../../components/settings/LookPicker';
import {
  SettingRow,
  SettingsCategory,
} from '../../components/settings/SettingRow';
import { SwitchRow } from '../../components/settings/SwitchRow';
import { useStore } from '../../store';

/** User › Appearance: the theme, the look and the splash, each saved at once. */
export function AppearanceCategory() {
  const notify = useStore((s) => s.notify);
  const settings = useStore((s) => s.settings);
  const save = (theme: ThemeChoice) =>
    void tryInvoke(() => saveSettings({ theme }), notify);
  const saveLook = (look: Look) =>
    void tryInvoke(() => saveSettings({ look }), notify);
  return (
    <SettingsCategory id="appearance" title="Appearance">
      <SettingRow
        id="user-appearance-theme"
        category="Appearance"
        title="Theme"
        description="System follows the operating system's light or dark mode."
        keywords={['light', 'dark', 'System', 'colour', 'color']}
        modified={(settings?.theme ?? 'system') !== 'system'}
        onReset={() => save('system')}
      >
        <select
          className="field"
          aria-label="Theme"
          value={settings?.theme ?? 'system'}
          disabled={!settings}
          onChange={(e) => save(e.target.value as ThemeChoice)}
        >
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </SettingRow>
      <SettingRow
        id="user-appearance-look"
        category="Appearance"
        title="Look"
        description="The colours and shapes of Shellie. Each look has a light and a dark side."
        keywords={['Calm', 'Loud', 'Classic', 'colour', 'color', 'style']}
        modified={(settings?.look ?? DEFAULT_LOOK) !== DEFAULT_LOOK}
        onReset={() => saveLook(DEFAULT_LOOK)}
      >
        <LookPicker
          value={settings?.look ?? DEFAULT_LOOK}
          disabled={!settings}
          onPick={saveLook}
        />
      </SettingRow>
      <SwitchRow
        setting="showSplash"
        id="user-appearance-splash"
        category="Appearance"
        title="Splash at start"
        keywords={['splash screen', 'launch']}
        label="Show splash on start"
      />
    </SettingsCategory>
  );
}
