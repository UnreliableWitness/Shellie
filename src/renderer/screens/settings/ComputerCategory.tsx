import {
  SettingRow,
  SettingsCategory,
} from '../../components/settings/SettingRow';
import { SetupList } from '../../components/setup/SetupList';
import { ProjectsHere } from '../../components/setup/ProjectsHere';
import { EditorRow } from '../../components/settings/EditorRow';
import { UsagePortRow } from '../../components/settings/UsagePortRow';
import { useStore } from '../../store';
import { useSetup } from '../../components/setup/useSetup';

/** User › This computer: what Shellie needs on this computer, the editor, the secrets, and the port usage comes in on. */
export function ComputerCategory() {
  const go = useStore((s) => s.go);
  const { report, checking, again } = useSetup({ run: true });
  return (
    <SettingsCategory id="computer" title="This computer">
      <SettingRow
        id="user-computer"
        category="This computer"
        title="Setup check"
        description="What Shellie needs on this computer: git, your name and email in git, an agent you are signed in to. The rest is optional. Under it, what each project needs."
        keywords={[
          'git',
          'Node.js',
          'Claude Code',
          'OpenCode',
          'Copilot',
          'Codex',
          'Azure DevOps',
          'signed in',
          'installed',
          'Check again',
        ]}
      >
        <SetupList report={report} checking={checking} onAgain={again} />
        <ProjectsHere />
      </SettingRow>
      <EditorRow />
      <SettingRow
        id="user-secrets"
        category="This computer"
        title="Secrets"
        description="Values Shellie keeps encrypted on this computer and hands only to the tabs that need them, such as what a .env file holds."
        keywords={[
          '.env',
          'environment',
          'variables',
          'password',
          'repository',
        ]}
      >
        <button
          type="button"
          className="btn"
          onClick={() => go({ kind: 'secrets' })}
        >
          Open secrets
        </button>
      </SettingRow>
      <UsagePortRow />
    </SettingsCategory>
  );
}
