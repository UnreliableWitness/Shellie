import { existsSync } from 'node:fs';
import type { Events, Handlers } from '../../shared/ipc';
import {
  ENVIRONMENTS,
  type Environment,
  type SecretScope,
  type SecretsStatus,
} from '../../shared/secrets';
import type { Task } from '../../shared/types';
import { activeWorkspaces } from '../../shared/workspaces';
import { rootOf } from '../projects/localFiles';
import type { GitClient } from '../services/GitClient';
import type { RepoRegistry } from '../services/RepoRegistry';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import { DiscoveryHold, type discoverSecrets } from './discover';
import { buildImportPlan, importSecrets, importSources } from './importPlan';
import type { SecretStore } from './SecretStore';
import { cleanAll, cleanWorktree, computeStatus, storedNames } from './status';
import { discoveredMeasurements } from './telemetry';

type SecretChannels = Extract<keyof Handlers, `secrets:${string}`>;

type SecretDeps = {
  secrets: SecretStore;
  repos: Pick<RepoRegistry, 'find' | 'get'>;
  git: GitClient;
  tasks: () => Task[];
  userSecretsDir: (id: string) => string | null;
  discover: (folder: string) => ReturnType<typeof discoverSecrets>;
  /** A repository's `copy:` list; rejects when it cannot be read. */
  copyOf: (repoPath: string) => Promise<string[]>;
  /** The same for what is only shown: none when it cannot be read. */
  shownCopyOf: (repoPath: string) => Promise<string[]>;
  repoDefaultOf: (repoId: string) => Environment;
  respawnSecretTabs: (
    task: Task,
    left: Environment,
    why: string,
  ) => Promise<void>;
  /** The stored values changed: what matches output and diffs against them starts again. */
  valuesChanged: () => void;
  telemetry: Pick<Telemetry, 'event'>;
  broadcast: <K extends keyof Events>(event: K, payload: Events[K]) => void;
};

/** The stored secrets: the manager, the import from files, and the worktrees that still hold them. */
export function createSecretHandlers(
  d: SecretDeps,
): Pick<Handlers, SecretChannels> {
  const discovery = new DiscoveryHold();
  const statusRuns = new Map<string, Promise<SecretsStatus>>();
  /** Open (not done) tasks' worktrees of a repo that still exist, with the task id. */
  const openWorktrees = (repoId: string) =>
    d
      .tasks()
      .filter((t) => t.status !== 'done')
      .flatMap((t) =>
        activeWorkspaces(t)
          .filter((w) => w.repoId === repoId && existsSync(w.worktreePath))
          .map((w) => ({ taskId: t.id, worktreePath: w.worktreePath })),
      );
  /** Discovers a repo's secrets and holds them (names and values stay in main) for the import step. */
  const discoverAndHold = async (repoId: string) => {
    const r = await d.discover(d.repos.get(repoId).path);
    d.telemetry.event(
      'secrets.discovered',
      undefined,
      discoveredMeasurements(r.found, r.skipped),
    );
    return {
      held: discovery.hold(repoId, r.found, r.skipped),
      skipped: r.skipped,
    };
  };
  const secretsChanged = () => {
    d.valuesChanged();
    // A status being computed now may predate the change: the next call starts again.
    statusRuns.clear();
    d.broadcast('secrets:changed', null);
  };

  return {
    'secrets:list': async (scope) =>
      d.secrets.list(
        scope === 'all' ? 'all' : ({ repoId: scope } as SecretScope),
      ),
    'secrets:save': async (input) => {
      const saved = await d.secrets.save(input);
      secretsChanged();
      return saved;
    },
    'secrets:delete': async (id) => {
      await d.secrets.delete(id);
      secretsChanged();
    },
    'secrets:reveal': async (id, env) => d.secrets.reveal(id, env),
    'secrets:importPlan': async (repoId) => {
      const { skipped } = await discoverAndHold(repoId);
      const held = discovery.entries(repoId);
      return {
        rows: buildImportPlan(held, d.secrets.plainValues(repoId)),
        sources: importSources(held),
        skipped,
      };
    },
    'secrets:forget': async (repoId) => discovery.drop(repoId),
    'secrets:import': async (request) => {
      const repo = d.repos.get(request.repoId);
      // Broadcast even after a failure part-way: some secrets may have been saved.
      try {
        const result = await importSecrets(request, {
          hold: discovery,
          store: d.secrets,
          git: d.git,
          repoPath: repo.path,
          worktrees: async () => {
            const copy = await d.shownCopyOf(repo.path);
            return d
              .tasks()
              .filter((t) => t.status !== 'done')
              .flatMap((t) => activeWorkspaces(t))
              .filter((w) => w.repoId === repo.id && existsSync(w.worktreePath))
              .map((w) => ({ worktreePath: w.worktreePath, copy }));
          },
        });
        d.telemetry.event(
          'secrets.imported',
          {
            environments: ENVIRONMENTS.filter((e) =>
              request.picks.some((p) => p.env === e),
            ).join(','),
            rewriteWorktreeCopies: request.rewriteWorktreeCopies === true,
          },
          {
            values: result.values,
            worktreesRewritten: result.worktreesRewritten,
            filesChanged: result.filesChanged.length,
          },
        );
        return result;
      } finally {
        secretsChanged();
      }
    },
    'secrets:status': (repoId) => {
      // Several screens ask at once (the manager, a task bar per task): one computation answers them all.
      const running = statusRuns.get(repoId);
      if (running) return running;
      const run = (async (): Promise<SecretsStatus> => {
        // A removed repo's id can still be on a screen (tasks keep it): nothing to show, and no error notice.
        const repo = d.repos.find(repoId);
        if (!repo)
          return { state: 'empty', reasons: [], given: [], secrets: 0 };
        return computeStatus({
          repoId,
          repoPath: repo.path,
          rootOf: (entry) => rootOf(repo, entry),
          copy: await d.shownCopyOf(repo.path),
          store: d.secrets,
          git: d.git,
          userSecretsDir: d.userSecretsDir,
          worktrees: openWorktrees(repoId),
        });
      })().finally(() => {
        if (statusRuns.get(repoId) === run) statusRuns.delete(repoId);
      });
      statusRuns.set(repoId, run);
      return run;
    },
    'secrets:cleanWorktrees': async (repoId, taskId) => {
      const repo = d.repos.get(repoId);
      const copy = await d.copyOf(repo.path);
      const names = storedNames(d.secrets, repoId);
      const cleaned = await cleanAll(
        openWorktrees(repoId).filter(
          (w) => taskId === undefined || w.taskId === taskId,
        ),
        (p) => cleanWorktree(p, copy, names, d.git),
      );
      try {
        // Only the cleaned tasks' secret tabs start again, now without the old file next to them.
        for (const id of cleaned) {
          const task = d.tasks().find((t) => t.id === id);
          if (!task) continue;
          try {
            await d.respawnSecretTabs(
              task,
              'development',
              'The worktree was cleaned',
            );
          } catch (e) {
            console.error('[secrets] could not restart a cleaned task', e);
          }
        }
      } finally {
        d.telemetry.event(
          'secrets.worktreesCleaned',
          { from: taskId === undefined ? 'secrets' : 'task' },
          { count: cleaned.length },
        );
        secretsChanged();
      }
      return cleaned;
    },
    'secrets:repoDefault': async (repoId) => d.repoDefaultOf(repoId),
    'secrets:setRepoDefault': async (repoId, env) => {
      await d.secrets.setRepoDefault(repoId, env);
      secretsChanged();
    },
  };
}
