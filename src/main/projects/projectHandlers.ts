/** The `project:*` channels: fetching a project's repositories through the fetch queue. */
import { z } from 'zod';
import type { Handlers } from '../../shared/ipc';
import type { FetchItem } from '../../shared/projectFetch';
import { readRepositoryPage } from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import type { KeepCheck } from '../../shared/repoRemoval';
import type { Repo, Task } from '../../shared/types';
import {
  readRemote,
  readShelliePages,
  type ProposeDeps,
} from '../brain/project/propose';
import type { GitClient } from '../services/GitClient';
import type { FetchQueue } from './FetchQueue';
import { isInsideWorkspaces } from './projectFolder';
import { openTasksRefusal, workAtRisk } from './repoRemoval';

type ProjectChannel = Extract<keyof Handlers, `project:${string}`>;
export type ProjectHandlers = Pick<Handlers, ProjectChannel>;

export type ProjectHandlerDeps = {
  queue: Pick<FetchQueue, 'fetch' | 'cancel' | 'states' | 'keep'>;
  /** What "Let Shellie keep it" reads; absent (tests that do not care): it is refused. */
  keep?: {
    /** The data folder: a folder inside `<root>/workspaces` is Shellie's already. */
    root: string;
    git: Pick<GitClient, 'run'>;
    repo: (id: string) => Repo | undefined;
    tasks: () => readonly Pick<Task, 'repoId' | 'status'>[];
    remoteUrl: ProposeDeps['remoteUrl'];
  };
  /** The folder of the connection's brain (the one its tasks use), null when it has none. */
  brainDirOf: (connectionId: string) => string | null;
};

const IdSchema = z.string().min(1).max(200);
const IdentitySchema = z.string().min(1).max(500);
const IdentitiesSchema = z.array(IdentitySchema).max(200);

/**
 * What the repository pages of a brain say to fetch, by identity: each page that fits its form, with its address and
 * default branch. A page that does not fit is left out (the Project view shows its problems).
 */
export async function pageItems(dir: string): Promise<Map<string, FetchItem>> {
  const { repositories } = await readShelliePages(dir);
  const out = new Map<string, FetchItem>();
  for (const text of repositories.values()) {
    const read = readRepositoryPage(text);
    if (!read.ok) continue;
    const identity = remoteIdentity(read.facts.address);
    if (identity && !out.has(identity))
      out.set(identity, {
        identity,
        address: read.facts.address,
        defaultBranch: read.facts.defaultBranch,
      });
  }
  return out;
}

export function createProjectHandlers(d: ProjectHandlerDeps): ProjectHandlers {
  /**
   * The repository to keep and the page's facts to fetch it with, or why it cannot be kept now: Shellie's copy
   * already, a folder inside the workspaces folder, another project's, an open task, or no page names its remote.
   */
  const keepable = async (
    connectionId: string,
    repoId: string,
  ): Promise<
    | { ok: true; repo: Repo; item: FetchItem }
    | { ok: false; refusal: string; repo: Repo | null }
  > => {
    const k = d.keep;
    const repo = k?.repo(repoId) ?? null;
    if (!k || !repo)
      return { ok: false, refusal: 'This repository is no longer here.', repo };
    const no = (refusal: string) => ({ ok: false as const, refusal, repo });
    if (repo.managed || isInsideWorkspaces(k.root, repo.path))
      return no(
        `${repo.name} is already Shellie’s own copy in its workspaces folder.`,
      );
    if (repo.connectionId !== connectionId)
      return no(`${repo.name} belongs to another project on this computer.`);
    const open = openTasksRefusal(k, repo);
    if (open) return no(open);
    const dir = d.brainDirOf(connectionId);
    if (!dir) return no('This project has no brain on this computer.');
    const remote = await readRemote(k, repo.path);
    const item = remote.ok
      ? (await pageItems(dir)).get(remote.identity)
      : undefined;
    if (!item)
      return no(
        `${repo.name} has no page in the project’s brain, so Shellie does not know what to fetch.`,
      );
    return { ok: true, repo, item };
  };
  return {
    'project:keepCheck': async (connectionId, repoId): Promise<KeepCheck> => {
      const k = await keepable(
        IdSchema.parse(connectionId),
        IdSchema.parse(repoId),
      );
      if (!k.repo)
        return { refusal: k.ok ? null : k.refusal, folder: '', work: null };
      const work = await workAtRisk(d.keep!.git, k.repo.path).catch(
        (e: unknown) => {
          console.warn('[projects] what the folder holds could not be read', e);
          return null;
        },
      );
      return { refusal: k.ok ? null : k.refusal, folder: k.repo.path, work };
    },
    'project:keep': async (connectionId, repoId) => {
      const id = IdSchema.parse(connectionId);
      const k = await keepable(id, IdSchema.parse(repoId));
      if (!k.ok) throw new Error(k.refusal);
      await d.queue.keep(id, k.item, k.repo.id);
    },
    'project:fetch': async (connectionId, identities) => {
      const id = IdSchema.parse(connectionId);
      const asked = IdentitiesSchema.parse(identities);
      const dir = d.brainDirOf(id);
      if (!dir) throw new Error('This project has no brain on this computer.');
      const named = await pageItems(dir);
      const items: FetchItem[] = [];
      for (const identity of asked) {
        const item = named.get(identity);
        if (!item)
          throw new Error(
            'A repository to fetch has no page in the project’s brain.',
          );
        items.push(item);
      }
      await d.queue.fetch(id, items);
    },
    'project:fetchCancel': async (connectionId, identity) =>
      d.queue.cancel(
        IdSchema.parse(connectionId),
        IdentitySchema.parse(identity),
      ),
    'project:fetchStates': async (connectionId) =>
      d.queue.states(IdSchema.parse(connectionId)),
  };
}

/** For tests and boots without a fetch queue: every call fails. */
export function noProjectHandlers(): ProjectHandlers {
  const no = async (): Promise<never> => {
    throw new Error('Fetching repositories is not available');
  };
  return {
    'project:fetch': no,
    'project:fetchCancel': no,
    'project:fetchStates': no,
    'project:keepCheck': no,
    'project:keep': no,
  };
}
