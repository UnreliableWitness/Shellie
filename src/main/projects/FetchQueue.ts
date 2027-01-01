/**
 * The fetch queue: fetches a project's repositories into its folder (`fetchRepository`), at most three at once over
 * all projects, and registers each finished one as a managed repository of the project's connection. What was asked
 * for and is not finished is kept in the data folder, so after a restart the queue takes it up again (a fetch cut by
 * quitting starts over; `fetchRepository` removes its temporary folder first).
 *
 * Two fetches of one folder at once would remove each other's temporary folder, so one folder and one repository
 * (its identity, also across projects) is fetched once at a time; a second ask for a repository that waits or is
 * being fetched joins the first.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { errorMessage } from '../../shared/errors';
import {
  isUnderWay,
  type FetchItem,
  type FetchState,
} from '../../shared/projectFetch';
import { isBranchName } from '../../shared/projectPages';
import { checkAddress } from '../../shared/remoteIdentity';
import type { Repo } from '../../shared/types';
import { mapLimit, serial } from '../async';
import {
  readRemote,
  REMOTE_READS_AT_ONCE,
  remotesOf,
  type RemoteUrl,
} from './remotes';
import { pathExists, removeTree, writeJsonAtomic } from '../fsRetry';
import { samePath } from '../paths';
import type { FetchProgress, FetchResult } from './fetchRepository';
import type { FirstCommitResult } from './firstCommit';
import {
  isInsideWorkspaces,
  projectSlug,
  repositoryFolder,
} from './projectFolder';

/** How many fetches run at once, over all projects. */
const AT_ONCE = 3;

export type FetchQueueDeps = {
  /** The data folder: repositories are fetched under `<root>/workspaces`. */
  root: string;
  /** Where the queue keeps its list (`<root>/project-fetches.json`). */
  file: string;
  /** `fetchRepository` with the sign-in of connection `connectionId`. */
  fetch: (
    connectionId: string,
    o: {
      address: string;
      folder: string;
      defaultBranch: string;
      signal: AbortSignal;
      onProgress: (p: FetchProgress) => void;
    },
  ) => Promise<FetchResult>;
  /** `makeFirstCommit` with the sign-in of connection `connectionId`. */
  firstCommit: (
    connectionId: string,
    o: {
      address: string;
      folder: string;
      project: string;
      branch: string;
      signal: AbortSignal;
    },
  ) => Promise<FirstCommitResult>;
  /** `RepoRegistry.addManaged`. */
  addManaged: (
    folder: string,
    connectionId: string,
    o?: { asksFirst?: boolean },
  ) => Promise<{ id: string }>;
  /**
   * `RepoRegistry.switchToManaged`: a kept repository's record now uses the copy in `folder`; returns where its old
   * folder is.
   */
  switchToManaged: (
    repoId: string,
    folder: string,
  ) => Promise<{ id: string; oldPath: string }>;
  /** The registered repositories. */
  repos: () => Pick<Repo, 'id' | 'path' | 'connectionId'>[];
  /** A folder's `origin` URL (`gitRemoteUrl`), read as the Project view reads it. */
  remoteUrl: RemoteUrl;
  /**
   * A registered repository's `origin` URL, through main's remote cache (`RemoteCache`); a folder no record has
   * (one the queue fetched, a clone to adopt) is read with `remoteUrl`.
   */
  registeredRemoteUrl: RemoteUrl;
  timeoutMs?: number;
  /** The project's name of a connection; null when the connection is gone. */
  projectName: (connectionId: string) => string | null;
  /** What the queue holds for this connection changed (`project:fetchChanged`). */
  changed: (connectionId: string) => void;
  /** Telemetry: `project.fetch` with its outcome and a duration bucket. */
  event: (name: string, props: Record<string, string>) => void;
  now?: () => number;
};

const PendingSchema = z.object({
  connectionId: z.string().min(1),
  identity: z.string().min(1),
  address: z.string().min(1),
  defaultBranch: z.string(),
  folder: z.string().min(1),
  /** "Let Shellie keep it": the person's own repository whose record switches to this copy when it is in. */
  keeps: z.string().min(1).optional(),
  /** Nothing of it runs here before a person's yes (`FetchItem.asksFirst`). */
  asksFirst: z.boolean().optional(),
});
type Pending = z.infer<typeof PendingSchema>;

const FileSchema = z.object({
  /** The folder name of each connection's project, chosen once so renaming the project does not move it. */
  projects: z.record(z.string(), z.string()).default({}),
  pending: z.array(PendingSchema).default([]),
});
type QueueFile = z.infer<typeof FileSchema>;

type Entry = Pending & {
  state: FetchState;
  /** It gets its first commit before it is fetched. Not kept in the file: only a click makes one. */
  firstCommit?: boolean;
  stop?: AbortController;
  /** Its connection was forgotten: it is never registered. */
  forgotten?: boolean;
};

/** The note of a repository used where it is, linked to no or another project. */
const ALREADY_HERE = 'It is already on this computer.';
const GONE = 'The project is no longer connected on this computer.';
const IN_THE_WAY =
  'Shellie could not find a free folder name for this repository. Try again.';

/** A fetch that ended without the repository: why, in a sentence, and the reason for telemetry. */
const failed = (message: string, reason = 'failed'): FetchState => ({
  state: 'failed',
  reason,
  message,
});

const keyOf = (connectionId: string, identity: string) =>
  `${connectionId}\n${identity}`;

/** How long a fetch took, in a few buckets (never the time itself). */
function durationBucket(ms: number): string {
  const s = ms / 1000;
  if (s < 10) return '<10s';
  if (s < 60) return '10s-1m';
  if (s < 300) return '1-5m';
  if (s < 900) return '5-15m';
  return '>15m';
}

/**
 * The clean address to fetch and the project's folder name, or why the item cannot be fetched: the project is gone,
 * the address is not one Shellie fetches or is another repository's, or the default branch is not a branch name.
 */
function checkItem(
  it: FetchItem,
  project: string | null,
):
  | { ok: true; address: string; project: string }
  | { ok: false; problem: string } {
  if (project === null)
    return {
      ok: false,
      problem: 'The project is not connected on this computer.',
    };
  const check = checkAddress(it.address);
  if (!check.ok || check.identity !== it.identity)
    return {
      ok: false,
      problem: 'The repository page has an address Shellie cannot fetch.',
    };
  if (it.defaultBranch && !isBranchName(it.defaultBranch))
    return {
      ok: false,
      problem: 'The repository page has a default branch Shellie cannot fetch.',
    };
  return { ok: true, address: check.clean, project };
}

export class FetchQueue {
  /** In the order they were asked for: the waiting ones start in this order. */
  private readonly entries = new Map<string, Entry>();
  private projects: Record<string, string> = {};
  private readonly running = new Set<Promise<void>>();
  /** Asks and the start are taken one at a time, so two never choose the same folder. */
  private readonly locked = serial();
  private writes: Promise<void> = Promise.resolve();
  private stopping = false;

  constructor(private readonly d: FetchQueueDeps) {}

  /** Reads the list kept in the data folder and takes up what was not finished. */
  start(): Promise<void> {
    return this.locked(async () => {
      const file = await this.read();
      this.projects = file.projects;
      // Nothing runs yet: every temporary folder is a leftover of a fetch the app quit during.
      await this.sweepTemporary();
      const byConnection = new Map<string, Pending[]>();
      for (const p of file.pending) {
        const list = byConnection.get(p.connectionId) ?? [];
        list.push(p);
        byConnection.set(p.connectionId, list);
      }
      for (const [connectionId, list] of byConnection)
        await this.add(connectionId, list);
      this.save();
      this.pump();
    });
  }

  /** Fetches `items` for the connection's project; one already on this computer is `done` at once. */
  fetch(connectionId: string, items: FetchItem[]): Promise<void> {
    return this.locked(async () => {
      await this.add(connectionId, items);
      this.save();
      this.pump();
    });
  }

  /**
   * "Make the first commit": the repository gets one when it is still empty (`makeFirstCommit`), then is fetched as
   * usual.
   */
  firstCommit(connectionId: string, it: FetchItem): Promise<void> {
    return this.locked(async () => {
      await this.add(connectionId, [{ ...it, firstCommit: true }]);
      this.save();
      this.pump();
    });
  }

  /**
   * "Let Shellie keep it": fetches a copy of the person's own repository `repoId` into the project's folder although it
   * is on this computer, and when it is in, switches that repository's record to the copy (`switchToManaged`) instead
   * of registering a new one. The old folder is never touched; the `done` note says where it is.
   */
  keep(connectionId: string, it: FetchItem, repoId: string): Promise<void> {
    return this.locked(async () => {
      const was = this.entries.get(keyOf(connectionId, it.identity));
      // A fetch of it that waits or runs would end as a second record, not as a switch.
      if (was !== undefined && isUnderWay(was.state))
        throw new Error(
          'Shellie is already fetching this repository. Try again when it is done.',
        );
      await this.add(connectionId, [{ ...it, keeps: repoId }]);
      this.save();
      this.pump();
    });
  }

  /** Stops a fetch that waits or runs; it ends `cancelled` and leaves no folder. */
  cancel(connectionId: string, identity: string): void {
    const e = this.entries.get(keyOf(connectionId, identity));
    if (!e) return;
    if (e.state.state === 'waiting') {
      e.state = { state: 'cancelled' };
      this.save();
      this.d.changed(connectionId);
    } else if (e.state.state === 'fetching') e.stop?.abort();
  }

  /**
   * The connection was removed, or its project's brain: its waiting fetches are dropped, its running ones stopped
   * (their temporary folders go), nothing of it is registered and the stored list no longer has it.
   */
  forget(connectionId: string): void {
    for (const [key, e] of this.entries)
      if (e.connectionId === connectionId) {
        e.forgotten = true;
        e.stop?.abort();
        this.entries.delete(key);
      }
    delete this.projects[connectionId];
    this.save();
    this.d.changed(connectionId);
  }

  /** What the queue holds for a connection, by identity. */
  states(connectionId: string): Record<string, FetchState> {
    const out: Record<string, FetchState> = {};
    for (const e of this.entries.values())
      if (e.connectionId === connectionId) out[e.identity] = e.state;
    return out;
  }

  /** Whether a keep of the repository `repoId` waits or runs (its record switches to the copy when it is in). */
  keeping(repoId: string): boolean {
    return [...this.entries.values()].some(
      (e) => e.keeps === repoId && isUnderWay(e.state),
    );
  }

  /** Whether a fetch runs now. */
  fetching(): boolean {
    return this.running.size > 0;
  }

  /** The app quits: running fetches stop (their temporary folders go) and stay on the list for the next start. */
  async stop(): Promise<void> {
    this.stopping = true;
    for (const e of this.entries.values()) e.stop?.abort();
    await Promise.allSettled(this.running);
    await this.writes;
  }

  /**
   * Removes the temporary folders fetches left when the app quit before their removal finished (`<name>.fetching-<8
   * hex>`, as `fetchRepository` names them, in any project's `repos`), never a registered repository's folder. Only
   * at start, when no fetch runs.
   */
  private async sweepTemporary(): Promise<void> {
    const workspaces = path.join(this.d.root, 'workspaces');
    const projects = await fs.readdir(workspaces).catch(() => [] as string[]);
    const registered = this.d.repos();
    for (const project of projects) {
      const repos = path.join(workspaces, project, 'repos');
      for (const name of await fs.readdir(repos).catch(() => [] as string[])) {
        const leftover = path.join(repos, name);
        if (
          !/\.fetching-[0-9a-f]{8}$/i.test(name) ||
          !isInsideWorkspaces(this.d.root, leftover) ||
          registered.some((r) => samePath(r.path, leftover))
        )
          continue;
        await removeTree(leftover).catch((e: unknown) =>
          console.warn(
            `[projects] a fetch's temporary folder could not be removed (${errorMessage(e)})`,
          ),
        );
      }
    }
  }

  private async read(): Promise<QueueFile> {
    let text: string;
    try {
      text = await fs.readFile(this.d.file, 'utf8');
    } catch {
      return { projects: {}, pending: [] };
    }
    try {
      return FileSchema.parse(JSON.parse(text));
    } catch (e) {
      console.warn(
        `[projects] the fetch list could not be read; it starts empty (${errorMessage(e)})`,
      );
      return { projects: {}, pending: [] };
    }
  }

  /** Writes the list: each connection's project folder and what waits or runs, one write after the other. */
  private save(): void {
    const value: QueueFile = {
      projects: { ...this.projects },
      pending: [...this.entries.values()]
        .filter((e) => isUnderWay(e.state))
        .map(
          ({
            connectionId,
            identity,
            address,
            defaultBranch,
            folder,
            keeps,
            asksFirst,
          }) => ({
            connectionId,
            identity,
            address,
            defaultBranch,
            folder,
            ...(keeps && { keeps }),
            ...(asksFirst && { asksFirst }),
          }),
        ),
    };
    this.writes = this.writes
      .then(() => writeJsonAtomic(this.d.file, value))
      .catch((e: unknown) =>
        console.warn(
          `[projects] the fetch list was not saved (${errorMessage(e)})`,
        ),
      );
  }

  /** The folder name of the connection's project, chosen once; null when the connection is gone. */
  private async projectOf(connectionId: string): Promise<string | null> {
    const slug = await this.projectName(connectionId);
    if (slug !== null && this.projects[connectionId] !== slug) {
      this.projects[connectionId] = slug;
      // Kept at once: else the next start finds the folder on disk and picks another name.
      this.save();
    }
    return slug;
  }

  /** The folder name of the connection's project: the one chosen, else the one it would get now (not kept). */
  private async projectName(connectionId: string): Promise<string | null> {
    const name = this.d.projectName(connectionId);
    if (name === null) return null;
    const known = this.projects[connectionId];
    if (known) return known;
    const onDisk = await fs
      .readdir(path.join(this.d.root, 'workspaces'))
      .catch(() => [] as string[]);
    return projectSlug(
      name,
      new Set([...Object.values(this.projects), ...onDisk]),
    );
  }

  /** The path projectFolder would give now, writing nothing and choosing no name (New task's Folder line). */
  async projectFolderPath(connectionId: string): Promise<string | null> {
    const project = await this.projectName(connectionId);
    return project === null
      ? null
      : path.join(this.d.root, 'workspaces', project);
  }

  /**
   * `<root>/workspaces/<project>`, the folder `repos/` and `tasks/` share, made on disk when missing; null when the
   * connection is gone.
   */
  async projectFolder(connectionId: string): Promise<string | null> {
    const project = await this.projectOf(connectionId);
    if (project === null) return null;
    const folder = path.join(this.d.root, 'workspaces', project);
    await fs.mkdir(folder, { recursive: true });
    return folder;
  }

  /**
   * The identities of every repository on this computer whose folder is there (any connection, or none), so nothing
   * is cloned twice; the connection's own repository first when two have one identity. A record whose folder is gone
   * is not here.
   */
  private async here(
    connectionId: string,
  ): Promise<Map<string, Pick<Repo, 'id' | 'connectionId'>>> {
    const all = [...this.d.repos()].sort(
      (a, b) =>
        Number(b.connectionId === connectionId) -
        Number(a.connectionId === connectionId),
    );
    const read = await remotesOf(all, {
      remoteUrl: this.d.registeredRemoteUrl,
      timeoutMs: this.d.timeoutMs,
    });
    const out = new Map<string, Pick<Repo, 'id' | 'connectionId'>>();
    for (const x of read)
      if (x.remote?.ok && !out.has(x.remote.identity))
        out.set(x.remote.identity, x.repo);
    return out;
  }

  private async add(
    connectionId: string,
    items: (FetchItem & {
      folder?: string;
      keeps?: string;
      firstCommit?: boolean;
    })[],
  ): Promise<void> {
    const here = await this.here(connectionId);
    const project = await this.projectOf(connectionId);
    for (const it of items) {
      const key = keyOf(connectionId, it.identity);
      const was = this.entries.get(key);
      if (was && isUnderWay(was.state)) continue;
      const entry: Entry = {
        connectionId,
        identity: it.identity,
        address: it.address,
        defaultBranch: it.defaultBranch,
        folder: '',
        ...(it.keeps && { keeps: it.keeps }),
        ...(it.asksFirst && { asksFirst: true }),
        ...(it.firstCommit && { firstCommit: true }),
        state: { state: 'waiting' },
      };
      // A keep fetches a copy of a repository that is here, on purpose; one whose record already uses the copy (the
      // app quit after the switch, before the list was saved) is done.
      const switched =
        it.keeps && it.folder
          ? this.d
              .repos()
              .find((r) => r.id === it.keeps && samePath(r.path, it.folder!))
          : undefined;
      const found = switched ?? (it.keeps ? undefined : here.get(it.identity));
      const checked = checkItem(it, project);
      if (found)
        // One linked to no or another project is used where it is, and not linked to this one.
        entry.state =
          found.connectionId === connectionId
            ? { state: 'done', repoId: found.id }
            : { state: 'done', repoId: found.id, note: ALREADY_HERE };
      else if (!checked.ok) entry.state = failed(checked.problem);
      else {
        entry.address = checked.address;
        // Its folder stays only while nothing else is there; else it is decided again (a clone of it is adopted).
        entry.folder =
          it.folder &&
          isInsideWorkspaces(this.d.root, it.folder) &&
          path.dirname(it.folder) === this.reposOf(checked.project) &&
          !(await pathExists(it.folder))
            ? it.folder
            : await this.folderFor(checked.project, it.identity);
      }
      // Only now in the list: a fetch that ends meanwhile starts the next waiting one, never one without a folder.
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
    this.d.changed(connectionId);
  }

  private reposOf(project: string): string {
    return path.join(this.d.root, 'workspaces', project, 'repos');
  }

  /**
   * The folder to fetch into, decided again at each ask against what is on disk, registered and held now: a folder
   * of the project's `repos` that no record has and whose remote is this repository (a fetch that completed but was
   * not registered: it is adopted, not fetched again); else a new name, not one already there (also as
   * `<name>.worktrees`) or held by another fetch that waits or runs.
   */
  private async folderFor(project: string, identity: string): Promise<string> {
    const repos = this.reposOf(project);
    const held = new Set(
      [...this.entries.values()]
        .filter((e) => e.folder && isUnderWay(e.state))
        .map((e) => e.folder.toLowerCase()),
    );
    const onDisk = await fs.readdir(repos).catch(() => [] as string[]);
    const registered = this.d.repos();
    const unclaimed = onDisk
      .filter((n) => !/\.worktrees$|\.fetching-/i.test(n))
      .map((n) => path.join(repos, n))
      .filter(
        (f) =>
          !held.has(f.toLowerCase()) &&
          !registered.some((r) => samePath(r.path, f)),
      );
    const remotes = await mapLimit(unclaimed, REMOTE_READS_AT_ONCE, (f) =>
      readRemote(this.d, f),
    );
    const adopt = unclaimed.find((_f, i) => {
      const r = remotes[i];
      return r.ok && r.identity === identity;
    });
    if (adopt) return adopt;
    const taken = new Set<string>();
    for (const n of onDisk) taken.add(n.replace(/\.worktrees$/i, ''));
    for (const f of held)
      if (path.dirname(f) === repos.toLowerCase()) taken.add(path.basename(f));
    // Local files left for a clone that is gone may be another repository's secrets: its name is never given again.
    for (const n of await fs
      .readdir(path.join(path.dirname(repos), 'local'))
      .catch(() => [] as string[]))
      taken.add(n);
    return repositoryFolder(this.d.root, project, identity, taken);
  }

  /** Starts waiting fetches while fewer than three run, never two of one folder or one repository at once. */
  private pump(): void {
    if (this.stopping) return;
    const busy = [...this.entries.values()].filter(
      (e) => e.state.state === 'fetching',
    );
    for (const e of this.entries.values()) {
      if (busy.length >= AT_ONCE) return;
      if (e.state.state !== 'waiting') continue;
      const clash = busy.some(
        (b) =>
          b.identity === e.identity ||
          b.folder.toLowerCase() === e.folder.toLowerCase(),
      );
      if (clash) continue;
      busy.push(e);
      this.begin(e);
    }
  }

  private begin(e: Entry): void {
    const stop = new AbortController();
    e.stop = stop;
    e.state = {
      state: 'fetching',
      step: e.firstCommit ? 'first-commit' : 'connecting',
      percent: null,
    };
    this.d.changed(e.connectionId);
    const run = this.run(e, stop.signal)
      .catch((err: unknown) => {
        e.state = failed(errorMessage(err));
      })
      .finally(() => {
        this.running.delete(run);
        e.stop = undefined;
        if (this.stopping) return;
        this.save();
        this.d.changed(e.connectionId);
        this.pump();
      });
    this.running.add(run);
  }

  private async run(e: Entry, signal: AbortSignal): Promise<void> {
    const now = this.d.now ?? Date.now;
    const began = now();
    const end = (outcome: string) =>
      this.d.event('project.fetch', {
        outcome,
        duration: durationBucket(now() - began),
      });
    if (e.forgotten || this.d.projectName(e.connectionId) === null) {
      e.state = failed(GONE);
      return;
    }
    // A fetch that completed before the app quit, but was not registered: register it.
    if (await this.completedBefore(e)) {
      await this.register(e, end);
      return;
    }
    // Another folder took its name since it was asked for (not this repository's clone): it gets another name, or
    // adopts a clone of it that is there.
    if (await pathExists(e.folder)) {
      const project = this.projects[e.connectionId];
      const next = project
        ? await this.locked(() => this.folderFor(project, e.identity))
        : null;
      if (next === null || samePath(next, e.folder)) {
        e.state = failed(IN_THE_WAY);
        end('failed');
        return;
      }
      e.folder = next;
      this.save();
      if (await this.completedBefore(e)) {
        await this.register(e, end);
        return;
      }
    }
    let branch = e.defaultBranch;
    if (e.firstCommit) {
      const made = await this.d
        .firstCommit(e.connectionId, {
          address: e.address,
          folder: e.folder,
          project: this.d.projectName(e.connectionId) ?? '',
          branch,
          signal,
        })
        .catch((err: unknown): FirstCommitResult => ({
          ok: false,
          reason: 'failed',
          message: errorMessage(err),
        }));
      if (this.stopping) return;
      this.d.event('project.firstCommit', {
        outcome: !made.ok ? made.reason : made.branch ? 'made' : 'not-empty',
      });
      if (!made.ok) {
        e.state =
          made.reason === 'cancelled'
            ? { state: 'cancelled' }
            : failed(made.message, made.reason);
        return;
      }
      // By its name: the server's own default branch may be another one.
      if (made.branch) branch = made.branch;
    }
    const result = await this.d
      .fetch(e.connectionId, {
        address: e.address,
        folder: e.folder,
        defaultBranch: branch,
        signal,
        onProgress: (p) => this.progress(e, p),
      })
      .catch((err: unknown): FetchResult => ({
        ok: false,
        reason: 'failed',
        message: errorMessage(err),
      }));
    if (this.stopping) return;
    if (!result.ok) {
      e.state =
        result.reason === 'cancelled'
          ? { state: 'cancelled' }
          : failed(result.message, result.reason);
      end(result.reason);
      return;
    }
    // A fetch may say something about how it went (a branch fallback): the window shows it.
    await this.register(e, end, result.note);
  }

  private async completedBefore(e: Entry): Promise<boolean> {
    if (!(await pathExists(e.folder))) return false;
    const remote = await readRemote(this.d, e.folder);
    return remote.ok && remote.identity === e.identity;
  }

  private async register(
    e: Entry,
    end: (outcome: string) => void,
    note?: string,
  ): Promise<void> {
    // Never registered against a connection that is gone, and its clone is removed: the project's folder name went with
    // the connection, so nothing would ever find that clone again.
    if (e.forgotten || this.d.projectName(e.connectionId) === null) {
      e.state = failed(GONE);
      end('gone');
      await this.removeUnregistered(e.folder);
      return;
    }
    try {
      if (e.keeps) {
        // Where the old folder is lives on the record (`keptFrom`) until the person dismisses it.
        const { id } = await this.d.switchToManaged(e.keeps, e.folder);
        e.state = { state: 'done', repoId: id };
        end('ok');
        return;
      }
      const repo = await this.d.addManaged(e.folder, e.connectionId, {
        asksFirst: e.asksFirst,
      });
      e.state = { state: 'done', repoId: repo.id, ...(note ? { note } : {}) };
      end('ok');
    } catch (err) {
      e.state = failed(errorMessage(err));
      end('not-registered');
    }
  }

  /** Removes a clone the queue fetched that no record has, only inside the workspaces folder. */
  private async removeUnregistered(folder: string): Promise<void> {
    if (
      !folder ||
      !isInsideWorkspaces(this.d.root, folder) ||
      this.d.repos().some((r) => samePath(r.path, folder))
    )
      return;
    await removeTree(folder).catch((e: unknown) =>
      console.warn(
        `[projects] a fetched folder of a removed project could not be removed (${errorMessage(e)})`,
      ),
    );
  }

  private progress(e: Entry, p: FetchProgress): void {
    if (e.state.state !== 'fetching') return;
    e.state = { state: 'fetching', ...p };
    this.d.changed(e.connectionId);
  }
}
