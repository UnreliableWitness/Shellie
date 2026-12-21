/**
 * `shellie use <repo>`: which of the project's repositories an agent asked for, why it may not be used, and the
 * project's repositories as the brain's repository pages and the registered folders describe them. The asked name is
 * only ever compared with the list: it never reaches git, a shell or a path.
 */
import path from 'node:path';
import type { Repo, Task, TaskStatus } from '../../shared/types';
import {
  readRepositoryPage,
  repositoryDisplayName,
  repositoryPageStem,
  type RepositoryRole,
} from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { readShelliePages } from '../brain/project/pages';
import { remotesOf, type RemoteReader } from '../projects/remotes';

export type UseTarget = {
  /** The registered repository; `page:<identity>` for a repository whose page names no folder on this computer. */
  repoId: string;
  name: string;
  /** Its folder on this computer; '' when it is not on this computer. */
  path: string;
  role: RepositoryRole | null;
};

/** A refusal of `shellie use`: one sentence, for the agent (exit code 1). */
export class UseRefused extends Error {}

const lower = (s: string) => s.toLowerCase();

/** The names a repository answers to: its name, its folder's name and its page's name. */
function namesOf(repo: UseTarget, pageNames: Map<string, string>): string[] {
  const names = [repo.name];
  if (repo.path) names.push(path.basename(repo.path));
  const page = pageNames.get(repo.repoId);
  if (page) names.push(page);
  return names.filter(Boolean).map(lower);
}

/**
 * The repository `asked` names: by page name, folder name or remote name, case ignored. Not found, or found several
 * times: the sentence to answer with. `asked` is compared with the list, never used as a path.
 */
export function matchRepository(
  asked: string,
  repos: UseTarget[],
  pageNames: Map<string, string>,
): { repo: UseTarget } | { error: string } {
  const want = lower(asked.trim());
  const found = want
    ? repos.filter((r) => namesOf(r, pageNames).includes(want))
    : [];
  if (found.length === 1) return { repo: found[0] };
  if (found.length > 1)
    return {
      error: `${asked} names several repositories: ${found
        .map((r) => (r.path ? `${r.name} at ${r.path}` : r.name))
        .join(', ')}. Use the name of its folder.`,
    };
  return { error: notInProject(asked, repos) };
}

/** `<asked> is not a repository of this project. Repositories: <names>.` */
export function notInProject(asked: string, repos: UseTarget[]): string {
  const names = [...new Set(repos.map((r) => r.name))].sort((a, b) =>
    a.localeCompare(b),
  );
  return `${asked} is not a repository of this project. Repositories: ${names.length > 0 ? names.join(', ') : 'none'}.`;
}

const STATUS_WORDS: Record<TaskStatus, string> = {
  'setting-up': 'setting up',
  ready: 'ready',
  'setup-failed': 'stopped at a failed setup',
  finishing: 'finishing',
  done: 'done',
};

/**
 * Why `task` may not use `repo` now, as one sentence; null when it may. With `repo` null only the task is checked.
 * A task with no project and a task made before task folders are refused first, then a task that is not ready, then
 * a repository not on this computer, then a reference or sample repository.
 */
export function useRefusal(
  task: Pick<Task, 'taskFolder' | 'connectionId' | 'status'>,
  repo: UseTarget | null,
): string | null {
  if (!task.taskFolder && !task.connectionId)
    return 'This task has no project, so it cannot use other repositories.';
  if (!task.taskFolder)
    return 'This task was made before task folders. Add the worktree as its brief says.';
  if (task.status !== 'ready')
    return `This task is ${STATUS_WORDS[task.status]}. Wait until it is ready.`;
  if (!repo) return null;
  if (!repo.path)
    return `${repo.name} is not on this computer. Fetch it in the Project view.`;
  if (repo.role === 'reference' || repo.role === 'sample')
    return `${repo.name} is a ${repo.role} repository: read it at ${repo.path}, do not change it.`;
  return null;
}

/** The project's repositories as `shellie use` sees them, and what making a worktree of one needs. */
export type ProjectRepositories = {
  targets: UseTarget[];
  /** Repository id to its page's name (`acme-api` for `wiki/shellie-repo-acme-api.md`). */
  pageNames: Map<string, string>;
  /** Repository id to the default branch its page names. */
  defaultBranch: Map<string, string>;
};

/**
 * The repositories of the project of `connectionId`: its registered folders (one per remote identity, those in
 * `prefer` first: the folders the task already works in) with the role and default branch of their page, and the
 * repositories whose page names no folder here. A folder without a page has no role. `pagesDir` is the project's
 * brain folder, null when it has none.
 */
export async function projectRepositories(d: {
  repos: readonly Repo[];
  connectionId: string;
  pagesDir: string | null;
  remotes: RemoteReader;
  prefer?: ReadonlySet<string>;
}): Promise<ProjectRepositories> {
  const pages = new Map<
    string,
    { stem: string; role: RepositoryRole | null; defaultBranch: string }
  >();
  if (d.pagesDir) {
    const { repositories } = await readShelliePages(d.pagesDir);
    for (const [rel, text] of repositories) {
      const read = readRepositoryPage(text);
      if (!read.ok) continue;
      const identity = remoteIdentity(read.facts.address);
      if (!identity || pages.has(identity)) continue;
      pages.set(identity, {
        stem: repositoryPageStem(rel),
        role: read.facts.role,
        defaultBranch: read.facts.defaultBranch,
      });
    }
  }
  const prefer = d.prefer ?? new Set<string>();
  const own = d.repos
    .filter((r) => r.connectionId === d.connectionId && !r.removing)
    .sort((a, b) => Number(prefer.has(b.id)) - Number(prefer.has(a.id)));
  const read = await remotesOf(own, d.remotes);
  const out: ProjectRepositories = {
    targets: [],
    pageNames: new Map(),
    defaultBranch: new Map(),
  };
  const seen = new Set<string>();
  for (const { repo, remote } of read) {
    const identity = remote?.ok ? remote.identity : null;
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    const page = identity ? pages.get(identity) : undefined;
    out.targets.push({
      repoId: repo.id,
      name: identity ? repositoryDisplayName(identity) : repo.name,
      path: repo.path,
      role: page?.role ?? null,
    });
    if (page) {
      out.pageNames.set(repo.id, page.stem);
      out.defaultBranch.set(repo.id, page.defaultBranch);
    }
  }
  for (const [identity, page] of pages) {
    if (seen.has(identity)) continue;
    const repoId = `page:${identity}`;
    out.targets.push({
      repoId,
      name: repositoryDisplayName(identity),
      path: '',
      role: page.role,
    });
    out.pageNames.set(repoId, page.stem);
  }
  return out;
}

/** Where a used repository's branch starts: `origin/<branch>`, or `<branch>` itself when the folder has no origin. */
export const useBaseRef = (defaultBranch: string, hasOrigin: boolean) =>
  hasOrigin ? `origin/${defaultBranch}` : defaultBranch;

/**
 * task.md with its head (up to and including Shellie's note line, any of `notes`: a task that got its repository
 * since has the other one) replaced by `head`'s; what follows (the work item, the brain's Context, the dream, a
 * person's notes) is kept. Null when the old text has no note line: a file a person rewrote is left as it is.
 */
export function rewriteBriefHead(
  old: string,
  head: string,
  notes: readonly string[],
): string | null {
  const find = (text: string) => {
    for (const note of notes) {
      const at = text.indexOf(note);
      if (at >= 0) return at + note.length;
    }
    return -1;
  };
  const oldEnd = find(old);
  const newEnd = find(head);
  if (oldEnd < 0 || newEnd < 0) return null;
  return head.slice(0, newEnd) + old.slice(oldEnd);
}
