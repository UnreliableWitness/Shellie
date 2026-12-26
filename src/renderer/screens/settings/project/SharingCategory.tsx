import { PhoneRow } from '../../../components/settings/PhoneRow';
import { SettingsCategory } from '../../../components/settings/SettingRow';
import { SwitchRow } from '../../../components/settings/SwitchRow';
import { BrainHomeRow } from './BrainHomeRow';

/** Where brains go besides this computer: colleagues and the phone. One setting for all projects, kept beside the brains. */
export function SharingCategory({ title }: { title: string }) {
  return (
    <SettingsCategory id="project-sharing" title={title}>
      <p className="muted settings-note">
        These count for the brains of all your projects.
      </p>
      <BrainHomeRow />
      <PhoneRow />
      <SwitchRow
        setting="teamsSharing"
        id="project-teams"
        scope="project"
        category="Sharing"
        title="Share a brain through Teams"
        description="For colleagues without git. New, and not yet tried on many computers."
        keywords={['share', 'OneDrive', 'channel', 'colleagues', 'brain']}
        label="Try sharing a brain through Teams"
      />
    </SettingsCategory>
  );
}
