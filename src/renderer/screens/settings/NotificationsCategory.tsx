import { SettingsCategory } from '../../components/settings/SettingRow';
import { SwitchRow } from '../../components/settings/SwitchRow';

/** User › Notifications: what Shellie tells a person about without being asked. */
export function NotificationsCategory() {
  return (
    <SettingsCategory id="notifications" title="Notifications">
      <SwitchRow
        setting="notifyOnDone"
        id="user-notify-done"
        category="Notifications"
        title="When an agent finishes"
        description="A message from the computer when an agent is done with its turn. One that waits for you always says so."
        keywords={['Notify when an agent finishes its turn', 'notification']}
        label="Notify when an agent finishes its turn"
      />
      <SwitchRow
        setting="readingNudges"
        id="user-notify-reading"
        category="Notifications"
        title="Reading tips"
        description="Says on My work, on a brain and before a task that there is something to read that fits your work. The reading list in a brain stays either way."
        keywords={['long reads', 'letters', 'reading list', 'nudge', 'brain']}
        label="Say what there is to read in a brain"
      />
    </SettingsCategory>
  );
}
