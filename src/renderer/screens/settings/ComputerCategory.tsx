import {
  SettingRow,
  SettingsCategory,
} from '../../components/settings/SettingRow';
import { SetupList } from '../../components/setup/SetupList';
import { useSetup } from '../../components/setup/useSetup';

/** User › This computer: what Shellie needs on this computer, what is there and what is missing. */
export function ComputerCategory() {
  const { report, checking, again } = useSetup({ run: true });
  return (
    <SettingsCategory id="computer" title="This computer">
      <SettingRow
        id="user-computer"
        category="This computer"
        title="Setup check"
        description="What Shellie needs on this computer: git, your name and email in git, an agent you are signed in to. The rest is optional."
        keywords={[
          'git',
          'Node.js',
          'Claude Code',
          'OpenCode',
          'Copilot',
          'Azure DevOps',
          'signed in',
          'installed',
          'Check again',
        ]}
      >
        <SetupList report={report} checking={checking} onAgain={again} />
      </SettingRow>
    </SettingsCategory>
  );
}
