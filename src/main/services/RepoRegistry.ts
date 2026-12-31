import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  AgentCommandsSchema,
  RepoOverridesSchema,
  StartSettingsSchema,
  type AgentCommands,
  type Repo,
  type RepoOverrides,
  type StartSettings,
} from '../../shared/types';
import { errorMessage } from '../../shared/errors';
import type { GitClient } from './GitClient';
import {
  OVERRIDE_KEYS,
  type OverrideKey,
  type PageCommands,
} from '../../shared/repoConfig';
import { samePath } from '../paths';
import { removeTree } from '../fsRetry';
import { isInsideWorkspaces } from '../projects/projectFolder';
import { openTasksRefusal } from '../projects/repoRemoval';
import { loadShellieConfig } from './ShellieConfig';
import type { TaskStore } from './TaskStore';

type AddRepoOptions = {
  /** The `.shellie.yml` text to write into the repo before registering it. */
  writeConfig?: string;
  baseBranch?: string;
  connectionId?: string | null;
  /** The linked connection's on-start options; the repo default without one. */
  workItemOnStart?: StartSettings;
};

/** What is remembered of the project's page, as the record has it now: a read that took a while never puts back an old one. */
const pageMemory = (
  now: Repo,
): Pick<Repo, 'acceptedCommands' | 'pageSettingsSeen'> => ({
  acceptedCommands: now.acceptedCommands,
  pageSettingsSeen: now.pageSettingsSeen,
});

export class RepoRegistry {
  constructor(
    private readonly store: TaskStore,
    private readonly git: GitClient,
    private readonly loadConfig: typeof loadShellieConfig = loadShellieConfig,
  ) {}

  list(): Repo[] {
    return this.store.state.repos;
  }

  get(id: string): Repo {
    const repo = this.find(id);
    if (!repo) throw new Error(`Unknown repo ${id}`);
    return repo;
  }

  /** A repo by id; undefined when it was removed (tasks and workspaces keep the ids of removed repos). */
  find(id: string): Repo | undefined {
    return this.store.state.repos.find((r) => r.id === id);
  }

  /** A repo's name for messages and views; the id when the repo was removed. */
  repoName(id: string): string {
    return this.find(id)?.name ?? id;
  }

  async add(folder: string, options: AddRepoOptions = {}): Promise<Repo> {
    let real: string;
    try {
      real = await fs.realpath(folder);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`${folder} does not exist`);
      }
      throw e;
    }
    const top = await this.git.toplevel(real);
    if (!top) throw new Error(`${folder} is not a git repository`);
    if (this.store.state.repos.some((r) => samePath(r.path, top))) {
      throw new Error(`${path.basename(top)} is already registered`);
    }
    if (options.writeConfig !== undefined) {
      try {
        await fs.writeFile(
          path.join(top, '.shellie.yml'),
          options.writeConfig,
          { encoding: 'utf8', flag: 'wx' },
        );
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST')
          throw new Error(`${path.basename(top)}: .shellie.yml already exists`);
        throw e;
      }
    }
    const repo = await this.describe({
      id: randomUUID(),
      path: top,
      connectionId: options.connectionId ?? null,
      baseBranch: options.baseBranch,
      workItemOnStart: options.workItemOnStart
        ? StartSettingsSchema.parse(options.workItemOnStart)
        : undefined,
    });
    // Re-check inside the update: a concurrent add may have registered the same path while we awaited.
    await this.store.update((s) => {
      if (s.repos.some((r) => samePath(r.path, top))) {
        throw new Error(`${path.basename(top)} is already registered`);
      }
      s.repos.push(repo);
    });
    return repo;
  }

  /** Registers a repo Shellie found in a task (`discovered`); a repo already registered is returned unchanged. */
  async addDiscovered(
    folder: string,
    connectionId: string | null,
  ): Promise<Repo> {
    const top = await this.git.toplevel(await fs.realpath(folder));
    if (!top) throw new Error(`${folder} is not a git repository`);
    const known = () =>
      this.store.state.repos.find((r) => samePath(r.path, top));
    const existing = known();
    if (existing) return existing;
    const repo = await this.describe({
      id: randomUUID(),
      path: top,
      connectionId,
      discovered: true,
    });
    await this.store.update((s) => {
      if (!s.repos.some((r) => samePath(r.path, top))) s.repos.push(repo);
    });
    return known() ?? repo;
  }

  /**
   * Registers a repository Shellie fetched into the project folder (`managed`). Writes nothing into it: its own
   * `.shellie.yml`, when it has one, is read as for any repo. `asksFirst`: nothing of it
   * runs here before a yes. Refuses a folder already registered.
   */
  async addManaged(
    folder: string,
    connectionId: string | null,
    o: { asksFirst?: boolean } = {},
  ): Promise<Repo> {
    const real = await fs.realpath(folder);
    const top = await this.git.toplevel(real);
    // Not the checkout around it: a data folder inside a git checkout (a dev run) must never register that checkout.
    // Named by its folder's name only: this message can reach a card, and the data folder's path is never shown.
    if (!top || !samePath(top, real))
      throw new Error(
        `The fetched folder of ${path.basename(folder)} is not a git repository.`,
      );
    const repo = await this.describe({
      id: randomUUID(),
      path: top,
      connectionId,
      managed: true,
      ...(o.asksFirst && { asksFirst: true as const }),
    });
    await this.store.update((s) => {
      if (s.repos.some((r) => samePath(r.path, top)))
        throw new Error(`${path.basename(top)} is already registered`);
      s.repos.push(repo);
    });
    return repo;
  }

  /**
   * "Let Shellie keep it": the person's own repository `id` from now on uses Shellie's copy in `folder` (fetched into
   * the project folder). The record keeps its id, so everything tied to it (overrides, start settings, agent commands,
   * the link to the connection, secrets, dreams, finished tasks) carries over; its path becomes the copy and it is
   * `managed`. One store update: it completes or changes nothing. Refused for a managed record, a record with an open
   * task, or a copy another record already has. The old folder is never touched. Returns where the old folder is.
   */
  async switchToManaged(
    id: string,
    folder: string,
  ): Promise<{ repo: Repo; oldPath: string }> {
    const real = await fs.realpath(folder);
    const top = await this.git.toplevel(real);
    if (!top || !samePath(top, real))
      throw new Error(`${path.basename(folder)} is not a git repository`);
    const old = this.get(id);
    // Done already (the app quit after the switch, before the queue knew): the same answer again.
    if (old.managed && samePath(old.path, top) && old.keptFrom)
      return { repo: old, oldPath: old.keptFrom };
    const next = await this.describe({ ...old, path: top, managed: true });
    let oldPath = old.path;
    await this.store.update((s) => {
      const i = s.repos.findIndex((r) => r.id === id);
      if (i < 0) throw new Error(`Unknown repo ${id}`);
      const now = s.repos[i];
      if (now.removing) throw new Error(`${now.name} is being removed`);
      if (now.managed)
        throw new Error(`${now.name} is already Shellie's own copy`);
      // Also a task that has the repository as a second workspace: its worktree belongs to the old folder's git.
      const open = openTasksRefusal({ tasks: () => s.tasks }, now);
      if (open) throw new Error(open);
      if (s.repos.some((r) => samePath(r.path, top)))
        throw new Error(`${path.basename(top)} is already registered`);
      oldPath = now.path;
      // The settings as they are now (one may have changed while the copy was fetched), on the copy's facts.
      // Shellie's copy has the page's own address: a fork confirmed for the old folder is not its.
      const { agentCommands: _drop, acceptedRemote: _old, ...facts } = next;
      s.repos[i] = {
        ...facts,
        ...pageMemory(now),
        connectionId: now.connectionId,
        discovered: now.discovered,
        workItemOnStart: now.workItemOnStart,
        overrides: now.overrides,
        ...(now.agentCommands && { agentCommands: now.agentCommands }),
        keptFrom: now.path,
      };
    });
    return { repo: this.get(id), oldPath };
  }

  /**
   * "Use another folder": the repository `id` now lives in `folder` (a folder of the person's own, a clone they moved or
   * made again). The record keeps its id, so everything tied to it carries over; its path is the folder and it is not
   * `managed`. One store update: it completes or changes nothing. Refused for a record being removed, a record with an
   * open task, or a folder another record already has. The old folder is never touched.
   */
  async repoint(id: string, folder: string): Promise<Repo> {
    const real = await fs.realpath(folder);
    const top = await this.git.toplevel(real);
    if (!top || !samePath(top, real))
      throw new Error(`${path.basename(folder)} is not a git repository`);
    const next = await this.describe({ ...this.get(id), path: top });
    await this.store.update((s) => {
      const i = s.repos.findIndex((r) => r.id === id);
      if (i < 0) throw new Error(`Unknown repo ${id}`);
      const now = s.repos[i];
      if (now.removing) throw new Error(`${now.name} is being removed`);
      const open = openTasksRefusal({ tasks: () => s.tasks }, now);
      if (open) throw new Error(open);
      if (s.repos.some((r) => r.id !== id && samePath(r.path, top)))
        throw new Error(`${path.basename(top)} is already registered`);
      const { keptFrom: _kept, ...rest } = now;
      s.repos[i] = {
        ...rest,
        path: top,
        managed: false,
        configFound: next.configFound,
      };
    });
    return this.get(id);
  }

  /** The person read where their old folder is (after "Let Shellie keep it"): it is no longer named. */
  dismissKept(id: string): Promise<Repo> {
    return this.patch(id, (r) => {
      delete r.keptFrom;
    });
  }

  /** The remote the person confirmed is right for their own folder (see `Repo.acceptedRemote`); null takes it back. */
  setAcceptedRemote(repoId: string, identity: string | null): Promise<Repo> {
    return this.patch(repoId, (r) => {
      if (identity === null) delete r.acceptedRemote;
      else r.acceptedRemote = identity;
    });
  }

  /** Records the page's commands a person on this computer accepted for the repository (see `Repo.acceptedCommands`). */
  acceptCommands(
    repoId: string,
    commands: Partial<PageCommands> & { packages?: boolean },
    now: Date = new Date(),
  ): Promise<Repo> {
    return this.patch(repoId, (r) => {
      const packages = commands.packages ?? r.acceptedCommands?.packages;
      r.acceptedCommands = {
        // A field that is absent was not accepted: it stays absent.
        ...(commands.setup !== undefined && { setup: commands.setup }),
        ...(commands.run !== undefined && { run: commands.run }),
        ...(commands.apm !== undefined && { apm: commands.apm }),
        ...(packages && { packages }),
        at: now.toISOString(),
      };
    });
  }

  /**
   * The "nothing changed" accept, met by several reads at once: stored by the first, and never over what was accepted
   * meanwhile. True when this call stored it.
   */
  async acceptUnchanged(
    repoId: string,
    commands: Partial<PageCommands>,
    now: Date = new Date(),
  ): Promise<boolean> {
    if (this.get(repoId).acceptedCommands) return false;
    let stored = false;
    await this.store.update((s) => {
      const r = s.repos.find((x) => x.id === repoId);
      stored = !!r && !r.acceptedCommands;
      if (r && stored)
        r.acceptedCommands = { ...commands, at: now.toISOString() };
    });
    return stored;
  }

  /**
   * What this computer saw on the repository's page (see `Repo.pageSettingsSeen`): the page's `copy` list, null when
   * the page has no settings. Written only when it changes; an unknown repository has nothing to remember.
   */
  async setPageSeen(repoId: string, copy: string[] | null): Promise<void> {
    const now = this.find(repoId);
    const next = copy && { copy };
    if (
      !now ||
      JSON.stringify(now.pageSettingsSeen ?? null) === JSON.stringify(next)
    )
      return;
    await this.store.update((s) => {
      const r = s.repos.find((x) => x.id === repoId);
      if (!r) return;
      if (next) r.pageSettingsSeen = next;
      else delete r.pageSettingsSeen;
    });
  }

  /** Clearing the mark makes a discovered repo a normal one. */
  setDiscovered(repoId: string, discovered: boolean): Promise<Repo> {
    return this.patch(repoId, (r) => {
      r.discovered = discovered;
    });
  }

  setConnection(repoId: string, connectionId: string | null): Promise<Repo> {
    return this.patch(repoId, (r) => {
      // What was seen on the page of another project says nothing here.
      if (r.connectionId !== connectionId) delete r.pageSettingsSeen;
      r.connectionId = connectionId;
    });
  }

  async setWorkItemOnStart(
    repoId: string,
    settings: StartSettings,
  ): Promise<Repo> {
    this.get(repoId);
    const parsed = StartSettingsSchema.parse(settings);
    return this.patch(repoId, (r) => {
      r.workItemOnStart = parsed;
    });
  }

  /** The repo inherits its project's start settings again. */
  clearWorkItemOnStart(repoId: string): Promise<Repo> {
    return this.patch(repoId, (r) => {
      delete r.workItemOnStart;
    });
  }

  /** Stores a repo's own agent start commands, trimmed; an empty one is dropped, so the tab runs the default. */
  setAgentCommands(repoId: string, commands: AgentCommands): Promise<Repo> {
    const parsed = AgentCommandsSchema.parse(commands);
    const kept: AgentCommands = {};
    for (const key of ['claude', 'opencode', 'codex'] as const) {
      const value = parsed[key]?.trim();
      if (value) kept[key] = value;
    }
    return this.patch(repoId, (r) => {
      r.agentCommands = kept;
    });
  }

  /** Sets one setting that wins over `.shellie.yml`; null removes it, so the file's value (or the default) applies. */
  async setOverride<K extends OverrideKey>(
    repoId: string,
    key: K,
    value: RepoOverrides[K] | null,
  ): Promise<Repo> {
    this.get(repoId);
    if (!OVERRIDE_KEYS.includes(key))
      throw new Error(`Unknown repo setting ${String(key)}`);
    const parsed =
      value === null
        ? undefined
        : (RepoOverridesSchema.shape[key].parse(value) as RepoOverrides[K]);
    if (value !== null && parsed === undefined)
      throw new Error(`No value for ${key}`);
    return this.patch(repoId, (r) => {
      const next = { ...r.overrides };
      if (parsed === undefined) delete next[key];
      else next[key] = parsed;
      r.overrides = next;
    });
  }

  /** Drops all of a repo's overrides. */
  clearOverrides(repoId: string): Promise<Repo> {
    return this.patch(repoId, (r) => {
      r.overrides = {};
    });
  }

  /** Re-reads name, base branch and .shellie.yml presence, e.g. after the user edits the file. */
  async refresh(id: string): Promise<Repo> {
    const current = this.get(id);
    const repo = await this.describe(current);
    await this.store.update((s) => {
      const i = s.repos.findIndex((r) => r.id === id);
      if (i >= 0) s.repos[i] = { ...repo, ...pageMemory(s.repos[i]) };
    });
    return repo;
  }

  /**
   * Forgets a repo. `deleteFolder` also deletes its folder, only for a repo Shellie fetched (`managed`) whose folder
   * is inside `<root>/workspaces`; anything else is refused before anything changes. The folder goes first, so a
   * folder that cannot be deleted (a process holds a file) keeps the record and can be tried again.
   */
  async remove(
    id: string,
    opts?: {
      deleteFolder: true;
      root: string;
      /** Deleted first, once every check passed (the finished tasks' worktrees beside the clone). */
      alsoDelete?: () => Promise<void>;
      now?: () => Date;
    },
  ): Promise<void> {
    // A task with the repository as its home or as a second workspace.
    const open = openTasksRefusal(
      { tasks: () => this.store.state.tasks },
      { id, name: this.find(id)?.name ?? 'This repository' },
    );
    if (open) throw new Error(open);
    if (opts?.deleteFolder) {
      const repo = this.get(id);
      if (!repo.managed)
        throw new Error(
          `${repo.name} was not fetched by Shellie; its folder is only forgotten`,
        );
      // Compared as the disk has them now: a data folder reached through a link, or a parent swapped for one.
      const real = await fs.realpath(repo.path).catch((e: unknown) => {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
      });
      const root = await fs.realpath(opts.root).catch(() => opts.root);
      if (
        !isInsideWorkspaces(opts.root, repo.path) &&
        !isInsideWorkspaces(root, repo.path)
      )
        throw new Error(
          `${repo.name} is outside Shellie's workspaces folder; its folder is only forgotten`,
        );
      if (real !== null && !isInsideWorkspaces(root, real))
        throw new Error(
          `${repo.name} is outside Shellie's workspaces folder; its folder is only forgotten`,
        );
      // Marked before anything goes: a delete that stops half way (a file in use) is finished later, never left as a
      // half-deleted repository that looks whole.
      const since = (opts.now ?? (() => new Date()))().toISOString();
      await this.patch(id, (r) => {
        r.removing = { since: r.removing?.since ?? since, error: '' };
      });
      try {
        await opts.alsoDelete?.();
        if (real !== null) await removeTree(real);
      } catch (e) {
        const error = errorMessage(e);
        await this.patch(id, (r) => {
          r.removing = { since: r.removing?.since ?? since, error };
        }).catch(() => undefined);
        throw e;
      }
    }
    await this.store.update((s) => {
      s.repos = s.repos.filter((r) => r.id !== id);
    });
  }

  /** The repositories whose removal stopped half way, to finish (at launch). */
  unfinishedRemovals(): Repo[] {
    return this.list().filter((r) => !!r.removing);
  }

  /** A stored base branch if origin or the local repo has it; a stale one (e.g. a default `main` in a master repo) is null. */
  private async existingBase(
    repoPath: string,
    branch: string | undefined,
  ): Promise<string | null> {
    if (!branch) return null;
    if (await this.git.commitExists(repoPath, `refs/remotes/origin/${branch}`))
      return branch;
    if (await this.git.branchExists(repoPath, branch)) return branch;
    return null;
  }

  private async describe(
    base: Pick<Repo, 'id' | 'path' | 'connectionId'> &
      Partial<
        Pick<
          Repo,
          | 'name'
          | 'workItemOnStart'
          | 'discovered'
          | 'managed'
          | 'baseBranch'
          | 'agentCommands'
          | 'overrides'
          | 'removing'
          | 'keptFrom'
          | 'acceptedRemote'
          | 'acceptedCommands'
          | 'asksFirst'
          | 'pageSettingsSeen'
        >
      >,
  ): Promise<Repo> {
    const config = await this.loadConfig(base.path);
    return {
      id: base.id,
      // Shellie's copy keeps the name it was given (a kept repository its old folder's name), whatever its folder is.
      name: base.managed && base.name ? base.name : path.basename(base.path),
      path: base.path,
      // Without a config file the base branch Shellie was given (the inspected one) stays, as long as it exists.
      baseBranch: config.found
        ? config.base
        : ((await this.existingBase(base.path, base.baseBranch)) ??
          config.base),
      connectionId: base.connectionId,
      configFound: config.found,
      discovered: base.discovered ?? false,
      managed: base.managed ?? false,
      workItemOnStart: base.workItemOnStart,
      overrides: base.overrides ?? {},
      ...(base.agentCommands && { agentCommands: base.agentCommands }),
      ...(base.removing && { removing: base.removing }),
      ...(base.keptFrom && { keptFrom: base.keptFrom }),
      ...(base.acceptedRemote && { acceptedRemote: base.acceptedRemote }),
      ...(base.acceptedCommands && {
        acceptedCommands: base.acceptedCommands,
      }),
      ...(base.asksFirst && { asksFirst: base.asksFirst }),
      ...(base.pageSettingsSeen && {
        pageSettingsSeen: base.pageSettingsSeen,
      }),
    };
  }

  /** Changes one registered repo; throws for an unknown id. */
  private async patch(repoId: string, fn: (r: Repo) => void): Promise<Repo> {
    this.get(repoId);
    await this.store.update((s) => {
      const r = s.repos.find((x) => x.id === repoId);
      if (r) fn(r);
    });
    return this.get(repoId);
  }
}
