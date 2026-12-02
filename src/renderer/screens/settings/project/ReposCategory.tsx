import type { Connection } from '../../../../shared/types';
import { api, tryInvoke } from '../../../api';
import {
  SettingRow,
  SettingsCategory,
} from '../../../components/settings/SettingRow';
import { reposForConnection } from '../../../startTask';
import { useStore } from '../../../store';

const LABEL = 'Default repository';

/** Which of the project's repos New task and Start begin on. */
export function ReposCategory({
  connection,
  title,
}: {
  connection: Connection;
  title: string;
}) {
  const notify = useStore((s) => s.notify);
  const repos = useStore((s) => s.repos);
  const linked = reposForConnection(repos, connection.id);
  // A default that is no longer one of the project's repos counts as none.
  const chosen =
    linked.find((r) => r.id === connection.defaultRepoId)?.id ?? '';

  // connections:changed is broadcast by the handler and refreshes the store.
  const save = (defaultRepoId: string | null) =>
    void tryInvoke(
      () =>
        api().invoke('connections:update', connection.id, { defaultRepoId }),
      notify,
    );

  return (
    <SettingsCategory id="project-repos" title={title}>
      <SettingRow
        id="project-repos-default"
        scope="project"
        category={title}
        title={LABEL}
        description="The repository New task and Start on a work item begin on. You can still pick another one in New task."
        keywords={['repo', 'new task', 'start', 'first']}
        modified={chosen !== ''}
        onReset={() => save(null)}
      >
        {linked.length === 0 ? (
          <span className="small muted">
            No repository is linked to this project yet.
          </span>
        ) : (
          <select
            className="field"
            aria-label={LABEL}
            value={chosen}
            onChange={(e) => save(e.target.value || null)}
          >
            <option value="">First added ({linked[0].name})</option>
            {linked.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </SettingRow>
    </SettingsCategory>
  );
}
