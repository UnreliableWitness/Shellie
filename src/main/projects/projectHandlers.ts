/** The `project:*` channels: fetching a project's repositories through the fetch queue. */
import { z } from 'zod';
import type { Handlers } from '../../shared/ipc';
import type { FetchQueue } from './FetchQueue';

type ProjectChannel = Extract<keyof Handlers, `project:${string}`>;
export type ProjectHandlers = Pick<Handlers, ProjectChannel>;

const ItemsSchema = z
  .array(
    z.object({
      identity: z.string().min(1).max(500),
      address: z.string().min(1).max(2000),
      defaultBranch: z.string().max(250),
    }),
  )
  .max(200);
const IdSchema = z.string().min(1).max(200);

export function createProjectHandlers(
  queue: Pick<FetchQueue, 'fetch' | 'cancel' | 'states'>,
): ProjectHandlers {
  return {
    'project:fetch': (connectionId, items) =>
      queue.fetch(IdSchema.parse(connectionId), ItemsSchema.parse(items)),
    'project:fetchCancel': async (connectionId, identity) =>
      queue.cancel(IdSchema.parse(connectionId), z.string().parse(identity)),
    'project:fetchStates': async (connectionId) =>
      queue.states(IdSchema.parse(connectionId)),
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
