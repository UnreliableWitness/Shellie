import { carriesTags } from '../../shared/botTags';
import type { BotTarget } from '../../shared/botTracker';
import { AdoClient } from '../services/AdoClient';
import { AzureDevOpsTracker } from '../trackers/AzureDevOpsTracker';
import { GitHubClient } from '../trackers/github/GitHubClient';
import { GitHubTracker } from '../trackers/GitHubTracker';
import type { ItemsPart, MarksPart, ReposPart } from '../trackers/Tracker';
import { adoItems } from './adoItems';
import { startAdoServer } from './adoServer';
import { fakeGithub, type FakeAnswer } from './fakeGithub';
import { NO_WIKI_CLONES } from './trackerParts';

/** For tests only: one work item, number 7, on a stand-in of either tracker, as several computers see it. */

export const TRACKERS = ['Azure DevOps', 'GitHub'] as const;
export type TrackerName = (typeof TRACKERS)[number];

type Parts = {
  items: ItemsPart;
  marks: MarksPart;
  repos: Pick<ReposPart, 'isPublic'>;
};
/** The computer goes off at its `at`th write (from 1): right before it, or when it has landed. */
export type Off = { at: number; landed: boolean };

const WRITES = ['addComment', 'update', 'updateItemTags'];
const STATES = [
  { name: 'To Do', category: 'todo' as const },
  { name: 'Doing', category: 'doing' as const },
  { name: 'Done', category: 'done' as const },
];

export async function trackedItem(name: TrackerName) {
  const world =
    name === 'GitHub' ? githubItem() : await azureItem(await startAdoServer());
  let writes = 0;

  /** The tracker as one computer has it. `gone` resolves when the computer went off: no call returns after that. */
  const computer = (off?: Off) => {
    let own = 0;
    let isOff = false;
    let goOff: () => void = () => undefined;
    const gone = new Promise<'off'>((resolve) => {
      goOff = () => {
        isOff = true;
        resolve('off');
      };
    });
    const never = () => new Promise<never>(() => undefined);
    const part = <T extends object>(real: T): T =>
      new Proxy(real, {
        get: (target, key) => {
          const fn = target[key as keyof T] as unknown;
          if (typeof fn !== 'function') return fn;
          return async (...a: unknown[]) => {
            if (isOff) return never();
            const run = () => (fn as (...x: unknown[]) => unknown)(...a);
            if (!WRITES.includes(String(key))) {
              const read = await run();
              return isOff ? never() : read;
            }
            own += 1;
            const isLast = off?.at === own;
            if (isLast && !off.landed) {
              goOff();
              return never();
            }
            writes += 1;
            const wrote = await run();
            if (isLast) {
              goOff();
              return never();
            }
            return isOff ? never() : wrote;
          };
        },
      });
    const real = world.tracker();
    return {
      gone,
      tracker: {
        items: part(real.items),
        marks: part(real.marks),
        repos: { isPublic: async () => false },
      } as Parts,
    };
  };

  return {
    ...world,
    github: name === 'GitHub',
    computer,
    /** How many writes all computers did. */
    writes: () => writes,
  };
}
export type TrackedItem = Awaited<ReturnType<typeof trackedItem>>;

async function azureItem(server: Awaited<ReturnType<typeof startAdoServer>>) {
  const ado = adoItems(server, { org: '', project: 'Shop', now: Date.now });
  server.route('GET', '/Shop/_apis/wit/workitemtypes', {
    body: {
      value: [
        { name: 'To Do', category: 'Proposed' },
        { name: 'Doing', category: 'InProgress' },
        { name: 'Done', category: 'Completed' },
      ],
    },
  });
  const item = ado.add(7, { 'System.WorkItemType': 'Bug' });
  const change = (field: string, value: unknown) => {
    item.fields[field] = value;
    item.rev += 1;
  };
  const target: BotTarget = { itemId: 7, repo: null };
  return {
    place: 'Shop',
    target,
    tracker: (): Parts => {
      const real = new AzureDevOpsTracker(
        new AdoClient(server.url, async () => 'pat'),
        server.url,
      );
      return {
        items: { ...real.items, pullRequests: async () => [] },
        marks: {
          ...real.marks,
          // The stand-in does not know this query.
          taggedItems: async (place, o) => {
            const now = await real.items.forBot(place, 7, null);
            return now && now.closedDate === null && carriesTags(now.tags, o)
              ? [now]
              : [];
          },
          staleBotClaims: async () => [],
        },
        repos: { isPublic: async () => false },
      };
    },
    tags: () => ado.tags(7),
    retag: (tags: string[]) => ado.retag(7, tags.join('; ')),
    comments: () => ado.comments(7),
    say: (text: string, at = new Date()) => {
      item.comments.push({ text, by: 'Robin', at: at.toISOString() });
      item.rev += 1;
    },
    state: () => String(item.fields['System.State']),
    setState: (state: string) => {
      change('System.State', state);
      change(
        'Microsoft.VSTS.Common.ClosedDate',
        state === 'Done' ? new Date().toISOString() : undefined,
      );
    },
    assignee: () => {
      const who = item.fields['System.AssignedTo'] as
        | { uniqueName: string }
        | string
        | undefined;
      return (typeof who === 'object' ? who.uniqueName : who) || null;
    },
    assign: (who: string | null) =>
      change(
        'System.AssignedTo',
        who ? { displayName: who, uniqueName: who } : undefined,
      ),
    retitle: (title: string) => change('System.Title', title),
    close: () => server.close(),
  };
}

function githubItem() {
  let time = Date.now();
  const issue = {
    title: 'Item 7',
    labels: [] as string[],
    comments: [] as { text: string; at: string }[],
    state: 'To Do',
    assignee: null as string | null,
    updated: time,
  };
  const touch = () => (issue.updated = time += 1000);
  const route = (
    method: string,
    full: string,
    body: unknown,
  ): FakeAnswer | undefined => {
    const p = full.split('?')[0];
    if (p === '/search/issues') return { body: { total_count: 0, items: [] } };
    if (p.startsWith('/repos/acme/web/labels'))
      return { status: method === 'POST' ? 201 : 204 };
    const m = /^\/repos\/acme\/web\/issues\/7(\/labels|\/comments)?$/.exec(p);
    if (!m) return undefined;
    if (m[1] === '/labels') {
      issue.labels = (body as { labels: string[] }).labels;
      touch();
      return { body: [] };
    }
    if (m[1] === '/comments') {
      if (method === 'GET')
        return {
          body: issue.comments.map((c, n) => ({
            id: n + 1,
            user: { login: 'robin' },
            created_at: c.at,
            body: c.text,
          })),
        };
      issue.comments.push({
        text: (body as { body: string }).body,
        // GitHub's own clock, as that of its changes.
        at: new Date(touch()).toISOString(),
      });
      return { status: 201, body: { id: 1 } };
    }
    const isClosed = issue.state === 'Done';
    return {
      body: {
        number: 7,
        title: issue.title,
        body: '',
        html_url: 'https://github.com/acme/web/issues/7',
        repository_url: 'https://api.github.com/repos/acme/web',
        state: isClosed ? 'closed' : 'open',
        labels: issue.labels.map((label) => ({ name: label })),
        created_at: '2026-12-22T07:00:00Z',
        updated_at: new Date(issue.updated).toISOString(),
        closed_at: isClosed ? new Date(issue.updated).toISOString() : null,
      },
    };
  };
  const target: BotTarget = { itemId: 7, repo: 'web' };
  return {
    place: 'acme',
    target,
    tracker: (): Parts => {
      const real = new GitHubTracker(
        new GitHubClient(
          async () => 't',
          fakeGithub({}, undefined, route).fetch,
        ),
        {
          owner: 'acme',
          ownerKind: 'organization',
          board: null,
          repos: async () => ['web'],
        },
        NO_WIKI_CLONES,
      );
      return {
        items: {
          ...real.items,
          // The board goes through GraphQL and has its own tests (`trackers/github/items.test.ts`).
          forStart: async () => ({
            type: 'Issue',
            state: issue.state,
            assignedTo: issue.assignee,
            ...(issue.state === 'Done' ? { closed: true as const } : {}),
          }),
          typeStates: async () => STATES,
          update: async (_key, change) => {
            if (change.state) issue.state = change.state;
            if (change.assignedTo) issue.assignee = change.assignedTo;
            if (change.unassign === issue.assignee) issue.assignee = null;
            touch();
          },
          pullRequests: async () => [],
        },
        marks: {
          ...real.marks,
          // The real one is seconds; long enough here for a write that was sent at the same moment.
          claimSettleMs: 20,
          taggedItems: async (place, o) => {
            const now = await real.items.forBot(place, 7, 'web');
            return now && now.closedDate === null && carriesTags(now.tags, o)
              ? [now]
              : [];
          },
          staleBotClaims: async () => [],
        },
        repos: { isPublic: async () => false },
      };
    },
    tags: () => issue.labels.map((l) => l.toLowerCase()),
    retag: (tags: string[]) => {
      issue.labels = tags;
      touch();
    },
    comments: () => issue.comments.map((c) => c.text),
    say: (text: string, at = new Date()) => {
      issue.comments.push({ text, at: at.toISOString() });
      touch();
    },
    state: () => issue.state,
    setState: (state: string) => {
      issue.state = state;
      touch();
    },
    assignee: () => issue.assignee,
    assign: (who: string | null) => {
      issue.assignee = who;
      touch();
    },
    retitle: (title: string) => {
      issue.title = title;
      touch();
    },
    close: async () => undefined,
  };
}
