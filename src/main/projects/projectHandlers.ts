/** The `project:*` channels: fetching a project's repositories through the fetch queue. */
import { z } from 'zod';
import type { Handlers } from '../../shared/ipc';
import type { FetchItem } from '../../shared/projectFetch';
import { readRepositoryPage } from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import type { KeepCheck } from '../../shared/workAtRisk';
import type { Repo, Task } from '../../shared/types';
import { readShelliePages } from '../brain/project/pages';
import {
  moveSettings,
  repositorySettings,
  saveSettings,
  type SettingsDeps,
} from '../brain/project/settingsMove';
import {
  acceptReviewed,
  commandsReviewOf,
  type CommandsReviewDeps,
} from './commandsReview';
import { limiter } from '../async';
import { readRemote, REMOTE_READS_AT_ONCE, type RemoteUrl } from './remotes';
import type { GitClient } from '../services/GitClient';
import type { FetchQueue } from './FetchQueue';
import type { ProjectReports } from './projectReport';
import { entrySegments } from '../copyEntry';
import { keepChosen, keptEntries, localFilesOf } from './localFiles';
import { isInsideWorkspaces } from './projectFolder';
import { openTasksRefusal } from './repoRemoval';
import { seenRefusal, ShownWork, workAtRisk } from './workAtRisk';

// `project:repositories` is served beside `shellie use` in handlers.ts: it reads what `projectRepositories` reads.
type ProjectChannel = Exclude<
  Extract<keyof Handlers, `project:${string}`>,
  'project:repositories'
>;
export type ProjectHandlers = Pick<Handlers, ProjectChannel>;

export type ProjectHandlerDeps = {
  queue: Pick<
    FetchQueue,
    'fetch' | 'firstCommit' | 'cancel' | 'states' | 'keep'
  >;
  /** What "Let Shellie keep it" reads. */
  keep: {
    /** The data folder: a folder inside `<root>/workspaces` is Shellie's already. */
    root: string;
    git: Pick<GitClient, 'run'>;
    repo: (id: string) => Repo | undefined;
    tasks: () => readonly Task[];
    remoteUrl: RemoteUrl;
    /** Why the repository's dreams hold its folder (a dream running, a result to review), else null. */
    dreams?: (repo: Repo) => string | null;
    /** Why something else that runs git in it uses it now (a bot's run), else null. */
    busy?: (repo: Repo) => string | null;
    /** The `copy:` sources of a folder's effective settings. */
    copySources: (folder: string) => Promise<string[]>;
  };
  /** The folder of the connection's brain (the one its tasks use), null when it has none. */
  brainDirOf: (connectionId: string) => string | null;
  /** The repositories the connection's project started with (`ownRepositoryItems`): downloaded without a brain too. */
  ownRepositories?: (connectionId: string) => FetchItem[];
  /** The project reports, kept per brain. */
  reports: Pick<ProjectReports, 'report' | 'kept' | 'warm'>;
  /**
   * The brain a report is of: `brainId` when it is a brain of the connection that is not archived, else null; without
   * one, the connection's project brain (`projectBrainOf`).
   */
  reportBrainOf: (connectionId: string, brainId?: string) => string | null;
  /** The settings move and save on repository pages; absent: both refuse. */
  settings?: SettingsDeps;
  /** The Review of a repository's commands and its Accept; absent: nothing waits, and an accept refuses. */
  commands?: CommandsReviewDeps;
  /** Choosing the local files a clone Shellie keeps needs; absent: refused. */
  localFiles?: {
    repo: (id: string) => Repo | undefined;
    /** The repository's `copy` list, wherever its settings come from. */
    copy: (repo: Repo) => Promise<string[]>;
    /** The person's choice in the system's picker, null when cancelled; `from`: where it opens, when known. */
    pick: (o: {
      kind: 'file' | 'folder';
      entry: string;
      name: string;
      from?: string;
    }) => Promise<string | null>;
    /** A file was kept: the reports read them again. */
    changed: () => void;
  };
};

const IdSchema = z.string().min(1).max(200);
const IdentitySchema = z.string().min(1).max(500);
const IdentitiesSchema = z.array(IdentitySchema).max(200);
const ReportAskSchema = z.object({
  fresh: z.boolean().optional(),
  kept: z.boolean().optional(),
  brainId: IdSchema.optional(),
});

/**
 * What the repository pages of a brain say to fetch, by identity: each page that fits its form, with its address and
 * default branch. A page that does not fit is left out (the Project view shows its problems).
 */
async function pageItems(dir: string): Promise<Map<string, FetchItem>> {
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

const NO_SETTINGS = 'Repository settings cannot be saved now.';
const NO_FILES = 'Local files cannot be chosen now.';
const NO_ACCEPT = 'Commands cannot be accepted now.';

export function createProjectHandlers(d: ProjectHandlerDeps): ProjectHandlers {
  /** The cards ask one by one: as many at a time as remotes are read. */
  const forCard = limiter(REMOTE_READS_AT_ONCE);
  /** What the keep questions showed, so a confirm is compared with the folder as it is then. */
  const shown = new ShownWork();
  /** What the person's folder holds that Shellie's copy will not have; null when it cannot be read. */
  const keepWork = (repo: Repo) =>
    workAtRisk(d.keep, repo.path, { worktrees: false }).catch((e: unknown) => {
      console.warn('[projects] what the folder holds could not be read', e);
      return null;
    });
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
    const repo = k.repo(repoId) ?? null;
    if (!repo)
      return { ok: false, refusal: 'This repository is no longer here.', repo };
    const no = (refusal: string) => ({ ok: false as const, refusal, repo });
    if (repo.managed || isInsideWorkspaces(k.root, repo.path))
      return no(
        `${repo.name} is already Shellie’s own copy in its workspaces folder.`,
      );
    if (repo.connectionId !== connectionId)
      return no(`${repo.name} belongs to another project on this computer.`);
    if (repo.removing) return no(`${repo.name} is being removed.`);
    const open = openTasksRefusal(k, repo);
    if (open) return no(open);
    const held = k.dreams?.(repo) ?? k.busy?.(repo) ?? null;
    if (held) return no(held);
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
  /** What to fetch for each identity, from the pages and what the project began with; one that neither names is refused. */
  const itemsOf = async (
    id: string,
    asked: readonly string[],
  ): Promise<FetchItem[]> => {
    const started = new Map(
      (d.ownRepositories?.(id) ?? []).map((i) => [i.identity, i]),
    );
    const dir = d.brainDirOf(id);
    if (!dir && asked.some((identity) => !started.has(identity)))
      throw new Error('This project has no brain on this computer.');
    const named = dir ? await pageItems(dir) : new Map<string, FetchItem>();
    const items: FetchItem[] = [];
    for (const identity of asked) {
      const page = named.get(identity);
      const own = started.get(identity);
      const item = own ? { ...own, ...page } : page;
      if (!item)
        throw new Error(
          'A repository to fetch has no page in the project’s brain.',
        );
      items.push(item);
    }
    return items;
  };
  return {
    'project:keepCheck': async (connectionId, repoId): Promise<KeepCheck> => {
      const k = await keepable(
        IdSchema.parse(connectionId),
        IdSchema.parse(repoId),
      );
      const key = `keep:${repoId}`;
      if (!k.ok)
        return {
          refusal: k.refusal,
          work: null,
          seen: shown.remember(key, null),
        };
      const work = await keepWork(k.repo);
      return {
        refusal: null,
        work,
        ...(work === null && { unreadable: true }),
        seen: shown.remember(key, work),
      };
    },
    'project:keep': async (connectionId, repoId, seen) => {
      const id = IdSchema.parse(connectionId);
      const k = await keepable(id, IdSchema.parse(repoId));
      if (!k.ok) throw new Error(k.refusal);
      const refusal = seenRefusal(
        shown.get(z.string().max(200).parse(seen), `keep:${k.repo.id}`),
        await keepWork(k.repo),
      );
      if (refusal) throw new Error(refusal);
      await d.queue.keep(id, k.item, k.repo.id);
    },
    'project:fetch': async (connectionId, identities) => {
      const id = IdSchema.parse(connectionId);
      await d.queue.fetch(
        id,
        await itemsOf(id, IdentitiesSchema.parse(identities)),
      );
    },
    'project:firstCommit': async (connectionId, identity) => {
      const id = IdSchema.parse(connectionId);
      const [item] = await itemsOf(id, [IdentitySchema.parse(identity)]);
      await d.queue.firstCommit(id, item);
    },
    'project:fetchCancel': async (connectionId, identity) =>
      d.queue.cancel(
        IdSchema.parse(connectionId),
        IdentitySchema.parse(identity),
      ),
    'project:fetchStates': async (connectionId) =>
      d.queue.states(IdSchema.parse(connectionId)),
    'project:settings': async (connectionId, repoId, brainId) => {
      const s = d.settings;
      return s
        ? forCard(() => repositorySettings(s, connectionId, repoId, brainId))
        : null;
    },
    'project:commands': async (repoId) => {
      const c = d.commands;
      return c ? forCard(() => commandsReviewOf(c, repoId)) : null;
    },
    'project:acceptCommands': async (repoId, seen, packages) =>
      d.commands
        ? acceptReviewed(d.commands, repoId, seen, packages)
        : { ok: false, reason: NO_ACCEPT },
    'project:keptFiles': async (repoId) => {
      const l = d.localFiles;
      const repo = l?.repo(IdSchema.parse(repoId));
      if (!l || !repo || !localFilesOf(repo)) return [];
      return forCard(async () => keptEntries(repo, await l.copy(repo)));
    },
    'project:chooseLocalFile': async (repoId, entry, kind, replace) => {
      const l = d.localFiles;
      const no = (reason: string) => ({ ok: false as const, reason });
      if (!l) return no(NO_FILES);
      const id = IdSchema.parse(repoId);
      const asked = z.string().min(1).max(4000).parse(entry);
      const folder = z.enum(['file', 'folder']).parse(kind);
      const localOf = () => {
        const repo = l.repo(id);
        return repo && !repo.removing ? localFilesOf(repo) : null;
      };
      const repo = l.repo(id);
      const local = localOf();
      if (!repo || !local)
        return no('Shellie does not keep this repository here.');
      if (!(await l.copy(repo)).includes(asked))
        return no(`${repo.name} no longer copies ${asked}.`);
      // Before the picker: it is never written, whatever is chosen.
      if (!entrySegments(asked))
        return no(`${asked} is outside the repository.`);
      const chosen = await l.pick({
        kind: folder,
        entry: asked,
        name: repo.name,
        ...(repo.keptFrom && { from: repo.keptFrom }),
      });
      if (chosen === null) return null;
      // Removed or pointed at another folder while the picker was open.
      if (localOf() !== local)
        return no('Shellie does not keep this repository here.');
      const kept = await keepChosen(local, asked, chosen, {
        replace: replace === true,
      });
      if (kept.ok) l.changed();
      return kept;
    },
    'project:moveSettings': async (connectionId, repoId, seen) =>
      d.settings
        ? moveSettings(d.settings, connectionId, repoId, seen)
        : { ok: false, reason: NO_SETTINGS },
    'project:saveSettings': async (connectionId, repoId, base, next) =>
      d.settings
        ? saveSettings(d.settings, connectionId, repoId, base, next)
        : { ok: false, reason: NO_SETTINGS },
    'project:report': async (connectionId, o) => {
      const id = IdSchema.parse(connectionId);
      const ask = ReportAskSchema.parse(o ?? {});
      const brainId = d.reportBrainOf(id, ask.brainId);
      if (!brainId) return null;
      // `kept`: what was built last, or null; never waits for a build.
      if (ask.kept) {
        const kept = d.reports.kept(brainId);
        // None yet, or an old one: one plain build starts in the background, never awaited; the line follows
        // `project:reportChanged`.
        try {
          d.reports.warm(brainId);
        } catch {
          // The read answers anyway.
        }
        return kept;
      }
      return d.reports.report(brainId, { fresh: ask.fresh });
    },
  };
}

/** For tests and boots without a fetch queue: every call fails. */
export function noProjectHandlers(): ProjectHandlers {
  const no = async (): Promise<never> => {
    throw new Error('Fetching repositories is not available');
  };
  return {
    'project:fetch': no,
    'project:firstCommit': no,
    'project:fetchCancel': no,
    'project:fetchStates': no,
    'project:keepCheck': no,
    'project:keep': no,
    'project:settings': async () => null,
    'project:commands': async () => null,
    'project:acceptCommands': async () => ({ ok: false, reason: NO_ACCEPT }),
    'project:keptFiles': async () => [],
    'project:chooseLocalFile': async () => ({ ok: false, reason: NO_FILES }),
    'project:moveSettings': async () => ({ ok: false, reason: NO_SETTINGS }),
    'project:saveSettings': async () => ({ ok: false, reason: NO_SETTINGS }),
    // No fetch queue, no report: as for a connection without a brain.
    'project:report': async () => null,
  };
}
