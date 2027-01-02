import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { fieldsWaiting } from '../../shared/commandsGate';
import type { Handlers, PageState } from '../../shared/ipc';
import type { Repo, RepoOverrides, Task } from '../../shared/types';
import { limiter } from '../async';
import type { DreamApi } from '../dreams/dreamHandlers';
import type { EditorService } from '../editors/EditorService';
import { toRel } from '../paths';
import type { discoverSecrets } from '../secrets/discover';
import type { SecretStore } from '../secrets/SecretStore';
import { holdingSources, storedNames, trackedIn } from '../secrets/status';
import type { commandsFor } from '../services/commandsFor';
import type { ConnectionStore } from '../services/ConnectionStore';
import type { EffectiveConfig } from '../services/effectiveConfig';
import { inspectCopyEntries } from '../services/envFiles';
import type { GitClient } from '../services/GitClient';
import type { WorksOn } from '../services/azureRepos';
import { inspectRepo } from '../services/repoInspect';
import type { RepoRegistry } from '../services/RepoRegistry';
import { insideDir } from '../services/SetupRunner';
import {
  configDiffYaml,
  configFileFor,
  shellieDefaults,
} from '../services/ShellieConfig';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import { localFilesOf, rootOf } from './localFiles';
import { isPageUnread, type PageSettingsRead } from './pageSettings';
import { readRemote, REMOTE_READS_AT_ONCE, type RemoteUrl } from './remotes';
import {
  deletesFolder,
  removalCheck,
  removalFiles,
  removalRefusal,
  removalSeenRefusal,
  removeLocalFiles,
  removeWorktreeFolder,
  type RemovalDeps,
} from './repoRemoval';
import { repointRepo } from './repoint';
import { ShownWork } from './workAtRisk';

type RepoChannels = Extract<keyof Handlers, `repos:${string}`>;

type RepoDeps = {
  /** The repository's Codex command is another one now; `before` is what it was. */
  codexCommandChanged?: (repoId: string, before?: string) => Promise<void>;
  repos: RepoRegistry;
  connections: Pick<ConnectionStore, 'find' | 'get' | 'list'>;
  git: GitClient;
  secrets: SecretStore;
  tasks: () => Task[];
  /** The open terminals' folders. */
  terminalCwds: RemovalDeps['terminalCwds'];
  editors: Pick<EditorService, 'openFile'>;
  dreams: Pick<DreamApi, 'stopFor' | 'repoRemoved' | 'projectsChanged'>;
  /** The data folder that holds the repositories Shellie fetched; absent: every removal only forgets. */
  dataRoot?: string;
  /** Why something else uses the repository's git now, else null. */
  repoBusy?: (repo: Repo) => string | null;
  /** What each project works on; absent: the repository it was made from. */
  worksOn?: () => Promise<WorksOn>;
  repoPageIdentity?: (repo: Repo) => Promise<string | null>;
  pageSettings?: (repo: Repo) => Promise<PageSettingsRead>;
  /** The address of a registered folder, from main's shared cache where there is one. */
  remoteUrl: RemoteUrl;
  githubReposOf: (
    connectionId: string,
  ) => Promise<{ repoId: string; name: string }[]>;
  loadConfig: (
    repoPath: string,
    opts?: { lenient?: boolean },
  ) => Promise<EffectiveConfig>;
  commandsFor: (
    repo: Repo,
    opts?: { lenient?: boolean },
  ) => ReturnType<typeof commandsFor>;
  /** A repository's `copy:` list; rejects when it cannot be read. */
  copyOf: (repoPath: string) => Promise<string[]>;
  /** The same for what is only shown: none when it cannot be read. */
  shownCopyOf: (repoPath: string) => Promise<string[]>;
  discover: (folder: string) => ReturnType<typeof discoverSecrets>;
  pickFolder: () => Promise<string | null>;
  pickFile: (defaultPath: string) => Promise<string | null>;
  /** False where folders cannot be opened (tests): they are revealed instead. */
  opensFolders: boolean;
  openFolder: (absPath: string) => Promise<void>;
  revealFile: (absPath: string) => void;
  telemetry: Pick<Telemetry, 'event'>;
  reposChanged: () => void;
};

/** The repositories Shellie knows: their settings, their folders and their removal. */
export function createRepoHandlers(d: RepoDeps): Pick<Handlers, RepoChannels> {
  const { repos } = d;
  /** Whether a repository's settings are in its project; `folder` for one that is not added yet. */
  const pageStateOf = async (
    of: { repo: Repo } | { folder: string; connectionId: string | null },
  ): Promise<PageState> => {
    const repo: Repo =
      'repo' in of
        ? of.repo
        : {
            id: `folder:${of.folder}`,
            name: path.basename(of.folder),
            path: of.folder,
            baseBranch: '',
            connectionId: of.connectionId,
            configFound: false,
            discovered: false,
            managed: false,
            overrides: {},
          };
    const read = (await d.pageSettings?.(repo)) ?? null;
    if (read === null) return { state: 'none' };
    return isPageUnread(read)
      ? { state: 'unreadable', reason: read.unreadable }
      : { state: 'settings', base: read.baseBranch ?? null };
  };
  /** `repos:pageStates` reads each repository's remote: a few at a time. */
  const pageStatesAtOnce = limiter(REMOTE_READS_AT_ONCE);
  /** What a repository's removal reads: its tasks, the open terminals' folders, git. */
  const removalDeps = (): RemovalDeps => ({
    root: d.dataRoot ?? '',
    git: d.git,
    tasks: d.tasks,
    terminalCwds: d.terminalCwds,
    busy: (repo) => d.repoBusy?.(repo) ?? null,
    copySources: d.copyOf,
  });
  /** What the removal questions showed, so a confirm is compared with the folder as it is then. */
  const shownRemovals = new ShownWork();

  return {
    'repos:list': async () => repos.list(),
    'repos:githubNames': async (connectionId) =>
      d.connections.find(connectionId)?.provider === 'github'
        ? d.githubReposOf(connectionId)
        : [],
    'repos:inspect': async (folder) => {
      const r = await inspectRepo(folder, {
        git: d.git,
        connections: d.connections.list(),
        worksOn: await d.worksOn?.(),
      });
      // One discovery: the count only (names and values stay here); a failure just shows nothing.
      const secretsFound = await d
        .discover(folder)
        .then(
          (r) =>
            new Set(r.found.filter((f) => f.secretLike).map((f) => f.name))
              .size,
        )
        .catch(() => 0);
      d.telemetry.event('repo.inspected', {
        remote: r.remote?.provider ?? 'none',
        linked: r.remote?.connectionId != null,
        lockfile: r.facts.lockfile ?? 'none',
        dotnet: r.facts.dotnet.length > 0,
        devScript: r.facts.devScript !== null,
        apm: r.facts.apm,
        existingConfig: r.facts.existing !== null,
        secrets: secretsFound > 0,
      });
      return { ...r, secretsFound };
    },
    'repos:pageState': (folder, connectionId) =>
      pageStateOf({ folder, connectionId }),
    'repos:pageStates': async () => {
      const states = await Promise.all(
        repos
          .list()
          .map(
            async (r) =>
              [
                r.id,
                await pageStatesAtOnce(() => pageStateOf({ repo: r })),
              ] as const,
          ),
      );
      return Object.fromEntries(
        states.filter(([, now]) => now.state !== 'none'),
      );
    },
    'repos:add': async (folder, options) => {
      // Shellie does not read the file of a repository whose settings are in the project: it writes none either.
      if (options?.writeConfig !== undefined) {
        const now = await pageStateOf({
          folder,
          connectionId: options.connectionId ?? null,
        });
        if (now.state === 'unreadable') throw new Error(now.reason);
        if (now.state === 'settings')
          throw new Error(
            `${path.basename(folder)}'s settings come from the project. Shellie does not write a .shellie.yml for it.`,
          );
      }
      // A new repo inherits its project's on-start options until it gets its own.
      const repo = await repos.add(folder, options);
      d.reposChanged();
      d.telemetry.event('repo.added', {
        repos: repos.list().length,
        wroteConfig: options?.writeConfig !== undefined,
      });
      return repo;
    },
    'repos:removeCheck': async (id) =>
      removalCheck(removalDeps(), repos.get(id), shownRemovals),
    'repos:remove': async (id, options) => {
      const repo = repos.find(id);
      const root = d.dataRoot;
      const deletes = !!repo && !!root && deletesFolder(root, repo);
      if (repo && root && deletes) {
        // Shellie's copy goes only when the person confirmed what it loses, and nothing works in it now.
        if (options?.deleteFolder !== true)
          throw new Error(
            `Removing ${repo.name} deletes Shellie’s copy of it. Confirm it first.`,
          );
        const removal = removalDeps();
        const refusal = removalRefusal(removal, repo);
        if (refusal) throw new Error(refusal);
        // What the folder holds now against what the person saw; a removal that stopped half way was confirmed then.
        if (!repo.removing) {
          const seen = await removalSeenRefusal(
            removal,
            repo,
            shownRemovals,
            options.seen,
          );
          if (seen) throw new Error(seen);
        }
        // A running dream works in the clone's git: it ends before anything is deleted.
        if (!(await d.dreams.stopFor(repo.id).catch(() => false)))
          throw new Error(
            `A dream running on ${repo.name} did not stop. Try again in a moment.`,
          );
        await repos.remove(id, {
          deleteFolder: true,
          root,
          alsoDelete: async () => {
            await removeWorktreeFolder(root, repo);
            await removeLocalFiles(root, repo);
          },
        });
      } else await repos.remove(id);
      d.reposChanged();
      d.telemetry.event('repo.removed', { deletedCopy: deletes });
      // Its dreams go with it: a running dream, an open result, its dream settings and state. Never fails the removal.
      if (repo)
        await d.dreams
          .repoRemoved(repo)
          .catch((e: unknown) =>
            console.error(
              '[dreams] a removed repo’s dreams were not cleared',
              e,
            ),
          );
    },
    'repos:dismissKept': async (id) => {
      await repos.dismissKept(id);
      d.reposChanged();
    },
    'repos:acceptRemote': async (id, identity) => {
      const repoId = z.string().min(1).max(200).parse(id);
      const accepted = z.string().min(1).max(500).nullable().parse(identity);
      if (accepted !== null) {
        const r = repos.find(repoId);
        if (!r) throw new Error('That repository is no longer in Shellie.');
        // Only the address the folder has now, read through main's shared remote cache: a stale screen confirms nothing.
        const now = await readRemote(
          {
            remoteUrl: d.remoteUrl,
          },
          r.path,
        );
        if (!now.ok || now.identity !== accepted)
          throw new Error(
            `The folder of ${r.name} no longer has that address. Check again, then answer for the address it has now.`,
          );
      }
      const repo = await repos.setAcceptedRemote(repoId, accepted);
      d.reposChanged();
      return repo;
    },
    'repos:usePath': async (id, folder, o) => {
      const repoId = z.string().min(1).max(200).parse(id);
      const picked = z.string().min(1).max(4000).parse(folder);
      const acceptFork = z
        .string()
        .min(1)
        .max(500)
        .optional()
        .parse(o?.acceptFork);
      const before = repos.find(repoId);
      const result = await repointRepo(
        {
          repo: (x) => repos.find(x),
          tasks: d.tasks,
          remote: (f) =>
            readRemote(
              {
                remoteUrl: d.remoteUrl,
              },
              f,
            ),
          pageIdentity: async (r) => (await d.repoPageIdentity?.(r)) ?? null,
          repoint: (x, f) => repos.repoint(x, f),
          accept: (x, i) => repos.setAcceptedRemote(x, i),
        },
        repoId,
        picked,
        { acceptFork },
      );
      if (result.ok) d.reposChanged();
      // What Shellie kept for its own copy stays where it is: said, never deleted unasked.
      const keptIn = result.ok && before ? localFilesOf(before) : null;
      const files = keptIn ? await removalFiles(before!) : [];
      d.telemetry.event('repo.usePath', { ok: result.ok });
      return keptIn && files.length > 0
        ? { ok: true, kept: { folder: keptIn, files } }
        : result;
    },
    'repos:pickFolder': () => d.pickFolder(),
    'repos:config': async (repoId) => {
      // A repo kept in Shellie only (no file) starts from the base branch it was added with when that still exists,
      // else the detected default; refresh corrects a stale stored value (#120) before the merge uses it.
      const repo = repos.get(repoId).configFound
        ? repos.get(repoId)
        : await repos.refresh(repoId);
      // New task, quick start, the run tabs and the palette offer only the commands that may run here.
      const {
        config: gated,
        gate,
        defaults,
      } = await d.commandsFor(repo, {
        lenient: true,
      });
      const {
        sources,
        file,
        fileError,
        pageUnread,
        fromPage,
        pageCommands,
        page,
        ...config
      } = gated;
      return {
        config,
        sources,
        file,
        fileError,
        ...(pageUnread && { pageUnread }),
        ...(fromPage &&
          page &&
          pageCommands &&
          defaults && {
            page: {
              settings: page,
              commands: pageCommands,
              defaults,
              waits: fieldsWaiting(gate, repo.overrides),
            },
          }),
      };
    },
    'repos:setConnection': async (repoId, connectionId) => {
      if (connectionId !== null) d.connections.get(connectionId);
      const repo = await repos.setConnection(repoId, connectionId);
      d.reposChanged();
      // A repo dreams for its own project only.
      await d.dreams.projectsChanged();
      d.telemetry.event('repo.connectionLinked', {
        linked: connectionId !== null,
      });
      return repo;
    },
    'repos:setWorkItemOnStart': async (repoId, settings) => {
      const repo = await repos.setWorkItemOnStart(repoId, settings);
      d.reposChanged();
      return repo;
    },
    'repos:clearWorkItemOnStart': async (repoId) => {
      const repo = await repos.clearWorkItemOnStart(repoId);
      d.reposChanged();
      return repo;
    },
    'repos:setAgentCommands': async (repoId, commands) => {
      const before = repos.find(repoId)?.agentCommands?.codex;
      const repo = await repos.setAgentCommands(repoId, commands);
      if (repo.agentCommands?.codex !== before)
        await d.codexCommandChanged?.(repoId, before);
      d.reposChanged();
      return repo;
    },
    'repos:setOverride': async (repoId, key, value) => {
      const repo = await repos.setOverride(
        repoId,
        key,
        value as RepoOverrides[typeof key] | null,
      );
      d.reposChanged();
      d.telemetry.event('settings.repoOverride', {
        key,
        reset: value === null,
      });
      return repo;
    },
    'repos:copyEntries': async (repoId) => {
      // Read-only, like secrets:status: a removed repo answers empty.
      const repo = repos.find(repoId);
      if (!repo) return { entries: [], suggestions: [] };
      const copy = await d.shownCopyOf(repo.path);
      const result = await inspectCopyEntries(repo.path, copy, {
        git: d.git,
        rootOf: (entry) => rootOf(repo, entry),
        secretFiles: async (repoPath) => {
          const tracked = await trackedIn(d.git, repoPath);
          if (!tracked) return [];
          return (
            await holdingSources(
              repoPath,
              (entry) => rootOf(repo, entry),
              copy,
              storedNames(d.secrets, repoId),
              tracked,
            )
          ).files;
        },
      });
      const counts: Record<string, number> = {};
      for (const e of result.entries)
        counts[e.state] = (counts[e.state] ?? 0) + 1;
      d.telemetry.event('settings.copyEntries', undefined, {
        ...counts,
        suggestions: result.suggestions.length,
      });
      return result;
    },
    'repos:reveal': async (repoId, rel) => {
      const repo = repos.get(repoId);
      // A copied file of a clone Shellie keeps may be in its local folder.
      const target =
        rel === null ? repo.path : insideDir(await rootOf(repo, rel), rel);
      if (target === null) throw new Error('That path is outside the repo');
      if (rel === null && d.opensFolders) {
        await d.openFolder(target);
        return;
      }
      d.revealFile(target);
    },
    'repos:pickFile': async (repoId) => {
      const repo = repos.get(repoId);
      const picked = await d.pickFile(repo.path);
      if (picked === null) return null;
      // Both resolved, so a repo reached through a symlink still matches what the dialog returns.
      const real = (p: string) => fs.realpath(p).catch(() => p);
      const root = await real(repo.path);
      const rel = toRel(root, await real(picked));
      if (!rel || insideDir(root, rel) === null)
        throw new Error('Pick a file inside the repo');
      return rel;
    },
    'repos:openConfigFile': async (repoId) => {
      const repo = repos.get(repoId);
      const file = await configFileFor(repo.path);
      if (!file) throw new Error(`${repo.name}: no .shellie.yml to open`);
      try {
        await d.editors.openFile(repo.id, repo.path, file);
      } catch {
        await d.openFolder(file);
      }
    },
    'repos:createConfigFile': async (repoId) => {
      const repo = await repos.refresh(repoId);
      const effective = await d.loadConfig(repo.path, { lenient: true });
      if (effective.pageUnread) throw new Error(effective.fileError ?? '');
      // Written to the file, the page's commands would count as this computer's own and be accepted unseen.
      if (effective.fromPage)
        throw new Error(
          `${repo.name}'s settings are in the project. Shellie does not read .shellie.yml for it.`,
        );
      const text = configDiffYaml(
        effective,
        await shellieDefaults(repo.path, false, d.git),
      );
      try {
        await fs.writeFile(path.join(repo.path, '.shellie.yml'), text, {
          flag: 'wx',
        });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST')
          throw new Error(`${repo.name}: .shellie.yml already exists`);
        throw e;
      }
      await repos.clearOverrides(repoId);
      const saved = await repos.refresh(repoId);
      d.reposChanged();
      d.telemetry.event('settings.repoOverride', { key: 'all', reset: true });
      return saved;
    },
    'repos:setDiscovered': async (repoId, discovered) => {
      const repo = await repos.setDiscovered(repoId, discovered);
      d.reposChanged();
      return repo;
    },
  };
}
