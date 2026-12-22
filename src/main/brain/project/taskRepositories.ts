/**
 * The repositories of a finished task for the /lessons skill, each by the brain's repository page path when the brain
 * has a page for it (found by the remote's identity, the rule the Project view uses).
 */
import { remoteIdentity } from '../../../shared/remoteIdentity';
import { pageIdentities, pagesOf } from './pages';

export type TaskRepository = { name: string; remoteUrl: string | null };

/** A markdown section for the digest; '' when the task has no repositories. `pages` are the brain's repository pages. */
export function taskRepositoriesSection(
  repos: readonly TaskRepository[],
  pages: ReadonlyMap<string, string>,
): string {
  if (!repos.length) return '';
  const taken = pageIdentities(pages);
  const lines = repos.map((r) => {
    const identity = r.remoteUrl ? remoteIdentity(r.remoteUrl) : null;
    const own = identity ? pagesOf(identity, taken) : [];
    return own.length
      ? `- ${r.name}: [${own.join(', ')}]`
      : `- ${r.name}: no repository page in this brain`;
  });
  return [
    '## Repositories of this task',
    '',
    "Shellie's list of the repositories the task worked in. Use the bracketed value as `livesInRepository` on a lesson that is about that repository.",
    '',
    ...lines,
    '',
  ].join('\n');
}
