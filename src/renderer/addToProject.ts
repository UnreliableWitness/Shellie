import type { PageSettings, RepositoryRole } from '../shared/projectPages';
import { errorMessage } from '../shared/errors';
import { api } from './api';

/**
 * Puts a repository just added here in its project's brain, for everyone: its page with what the team does with it,
 * and then its settings, `proposed` (what Add repository showed) or those of its own `.shellie.yml` (`file`). The
 * person saw the commands, so the save accepts them on this computer. Null when done, else why not.
 */
export async function addToProject(o: {
  brainId: string;
  connectionId: string;
  repoId: string;
  role: RepositoryRole;
  settings: { proposed: PageSettings } | 'file' | null;
}): Promise<string | null> {
  try {
    const view = await api().invoke('brain:project:get', o.brainId);
    const r = view.repositories.find((x) => x.repoId === o.repoId);
    if (!r) {
      return (
        view.notProposed[0]?.reason ??
        'Shellie could not find its address, which the project knows it by.'
      );
    }
    if (r.state === 'broken')
      return 'Its page in the brain does not fit its form.';
    if (r.state === 'proposed' && r.facts)
      await api().invoke('brain:project:save', o.brainId, {
        repositories: [
          {
            name: r.name,
            path: r.path,
            facts: { ...r.facts, role: o.role },
            base: null,
            summary: r.summary,
            summaryBase: null,
          },
        ],
      });
    if (!o.settings) return null;
    const saved =
      o.settings === 'file'
        ? await api().invoke('project:moveSettings', o.connectionId, o.repoId)
        : await api().invoke(
            'project:saveSettings',
            o.connectionId,
            o.repoId,
            null,
            o.settings.proposed,
          );
    return saved.ok ? null : saved.reason;
  } catch (e) {
    return errorMessage(e);
  }
}
