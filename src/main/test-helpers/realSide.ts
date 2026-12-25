import { execFileSync } from 'node:child_process';
import { ConnectionSchema, type Connection } from '../../shared/types';
import { connectProbe } from '../github/connectProbe';
import type { ConnectionStore } from '../services/ConnectionStore';
import { GitClient } from '../services/GitClient';
import type { Tracker } from '../trackers/Tracker';
import { TrackerRegistry } from '../trackers/TrackerRegistry';

/** For the Implementer's real runs only: the two test projects, with the sign-ins this Mac has for them. */
export const ON_GITHUB = process.env.SHELLIE_REAL_TRACKER === 'github';
const OWNER = 'UnreliableWitness';
const TEST_REPO = 'shellie-test';
const ORG = 'https://dev.azure.com/unreliablewitness';
const PROJECT = 'Shellie';

/** What Triage puts on an item that is ready for the Implementer. */
export const TRIAGED = ['triaged', 'size-s', 'risk-low'];

export type Made = { id: number; repo: string | null };
/** The test project behind one tracker: its connection, and the few writes the app has no call for. */
export type Side = {
  conn: Connection;
  /** The address of the project's repository, whose visibility decides whether the bot may run. */
  remote: string;
  registry: TrackerRegistry;
  token: () => Promise<string>;
  tracker: Tracker;
  /** `tags`: those of a triaged item when left out. */
  create: (o: {
    title: string;
    text: string;
    tags?: string[];
  }) => Promise<Made>;
  close: (id: number) => Promise<unknown>;
  /** What a pull request says of itself. */
  pullText: (pr: {
    id: number;
    repositoryId: string;
  }) => Promise<{ title: string; text: string }>;
  /** Writes on a pull request as a person does: on Azure DevOps that thread is open, unlike one of a bot. */
  comment: (
    pr: { id: number; repositoryId: string },
    text: string,
  ) => Promise<unknown>;
  /** Closes a pull request without merging it. */
  abandon: (pr: { id: number; repositoryId: string }) => Promise<unknown>;
};

/** The tracker as the app makes it for a saved connection. */
const registryOf = (conn: Connection, token: string, dir: string) =>
  new TrackerRegistry(
    { get: () => conn, token: async () => token } as unknown as ConnectionStore,
    fetch,
    async () => [TEST_REPO],
    { git: new GitClient(), dir },
  );

function azure(dir: string): Side {
  const pat = execFileSync(
    'security',
    [
      'find-generic-password',
      '-a',
      'shellie',
      '-s',
      'shellie-ado-unreliablewitness',
      '-w',
    ],
    { encoding: 'utf8' },
  ).trim();
  const patch = async (
    url: string,
    method: string,
    ops: unknown,
    type = 'application/json-patch+json',
  ) => {
    const res = await fetch(`${ORG}${url}`, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(`:${pat}`).toString('base64')}`,
        'content-type': type,
      },
      body: JSON.stringify(ops),
    });
    if (!res.ok) throw new Error(`${res.status} ${url.split('?')[0]}`);
    return (await res.json()) as { id: number };
  };
  const field = (name: string, value: string) => ({
    op: 'add',
    path: `/fields/System.${name}`,
    value,
  });
  const conn = ConnectionSchema.parse({
    id: 'real',
    name: PROJECT,
    organizationUrl: ORG,
    project: PROJECT,
    user: null,
    status: 'ok',
    checkedAt: null,
  });
  const registry = registryOf(conn, pat, dir);
  return {
    conn,
    remote: `${ORG}/${PROJECT}/_git/${PROJECT}`,
    registry,
    token: async () => pat,
    tracker: registry.tracker(conn.id),
    pullText: async (pr) => {
      const now = (await patch(
        `/${PROJECT}/_apis/git/repositories/${pr.repositoryId}/pullrequests/${pr.id}?api-version=7.1`,
        'GET',
        undefined,
      )) as unknown as { title: string; description: string };
      return { title: now.title, text: now.description };
    },
    comment: (pr, content) =>
      patch(
        `/${PROJECT}/_apis/git/repositories/${pr.repositoryId}/pullRequests/${pr.id}/threads?api-version=7.1`,
        'POST',
        {
          comments: [{ parentCommentId: 0, content, commentType: 1 }],
          status: 1,
        },
        'application/json',
      ),
    abandon: (pr) =>
      patch(
        `/${PROJECT}/_apis/git/repositories/${pr.repositoryId}/pullrequests/${pr.id}?api-version=7.1`,
        'PATCH',
        { status: 'abandoned' },
        'application/json',
      ),
    create: async ({ title, text, tags = TRIAGED }) => {
      const { id } = await patch(
        `/${PROJECT}/_apis/wit/workitems/$Issue?api-version=7.1`,
        'POST',
        [
          field('Title', title),
          field('Description', text),
          ...(tags.length > 0 ? [field('Tags', tags.join('; '))] : []),
        ],
      );
      return { id, repo: null };
    },
    close: (id) =>
      patch(`/_apis/wit/workitems/${id}?api-version=7.1`, 'PATCH', [
        field('State', 'Done'),
      ]),
  };
}

async function github(dir: string): Promise<Side> {
  const token = execFileSync('gh', ['auth', 'token'], {
    encoding: 'utf8',
  }).trim();
  const { boards } = await connectProbe(token).boards(OWNER);
  const board = boards.find((b) => b.title === 'Shellie Test');
  if (!board) throw new Error('The board Shellie Test was not found');
  const conn = ConnectionSchema.parse({
    id: 'real',
    name: board.title,
    organizationUrl: `https://github.com/${OWNER}`,
    project: board.title,
    user: null,
    status: 'ok',
    checkedAt: null,
    provider: 'github',
    github: { owner: OWNER, ownerKind: 'user', board },
  });
  const registry = registryOf(conn, token, dir);
  const { client } = registry.github(conn.id);
  const issues = `/repos/${OWNER}/${TEST_REPO}/issues`;
  return {
    conn,
    remote: `https://github.com/${OWNER}/${TEST_REPO}`,
    registry,
    token: async () => token,
    tracker: registry.tracker(conn.id),
    pullText: async (pr) => {
      const now = await client.rest<{ title: string; body: string }>(
        'GET',
        `/repos/${OWNER}/${TEST_REPO}/pulls/${pr.id}`,
      );
      return { title: now.title, text: now.body };
    },
    comment: (pr, body) =>
      client.rest('POST', `${issues}/${pr.id}/comments`, { body }),
    abandon: (pr) =>
      client.rest('PATCH', `/repos/${OWNER}/${TEST_REPO}/pulls/${pr.id}`, {
        state: 'closed',
      }),
    create: async ({ title, text, tags = TRIAGED }) => {
      const { number } = await client.rest<{ number: number }>('POST', issues, {
        title,
        body: text,
        labels: ['bug', ...tags],
      });
      return { id: number, repo: TEST_REPO };
    },
    // Not as completed: a Brain keeper that is on for this project takes those.
    close: (id) =>
      client.rest('PATCH', `${issues}/${id}`, {
        state: 'closed',
        state_reason: 'not_planned',
      }),
  };
}

/** The test project of the tracker that was asked for (`SHELLIE_REAL_TRACKER`). `dir`: for the clones of its wiki. */
export const realSide = async (dir: string): Promise<Side> =>
  ON_GITHUB ? github(dir) : azure(dir);
