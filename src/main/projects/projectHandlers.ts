/** The `project:*` channels: fetching a project's repositories through the fetch queue. */
import { z } from 'zod';
import type { Handlers } from '../../shared/ipc';
import type { FetchItem } from '../../shared/projectFetch';
import { readRepositoryPage } from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { readShelliePages } from '../brain/project/propose';
import type { FetchQueue } from './FetchQueue';

type ProjectChannel = Extract<keyof Handlers, `project:${string}`>;
export type ProjectHandlers = Pick<Handlers, ProjectChannel>;

export type ProjectHandlerDeps = {
  queue: Pick<FetchQueue, 'fetch' | 'cancel' | 'states'>;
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
  return {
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
  };
}
