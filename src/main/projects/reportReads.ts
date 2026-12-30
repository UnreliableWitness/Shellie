import type { Brain } from '../../shared/brain';
import type { Repo } from '../../shared/types';
import type { BrainStore } from '../brain/BrainStore';
import { connectionProject } from '../brain/context';
import type { ShelliePages } from '../brain/project/pages';
import type { commandsFor } from '../services/commandsFor';
import type { ConnectionStore } from '../services/ConnectionStore';
import {
  loadEffectiveConfig,
  type EffectiveConfig,
} from '../services/effectiveConfig';
import { neededLocalFiles } from './localFiles';
import type { ReadPages } from './pageSettings';
import type { ProjectReportDeps } from './projectReport';

/** What a project's report reads of its brain and of each repository's settings. */
export function createReportReads(d: {
  brains: Pick<BrainStore, 'get'>;
  connections: ConnectionStore;
  brainOfConnection: (connectionId: string) => Brain | null;
  /** What a config load reads, its page settings from these pages. */
  configDeps: (pages: ReadPages) => Parameters<typeof loadEffectiveConfig>[1];
  /** A repository's commands as they may run here. */
  gatedCommands: (
    repo: Repo,
    pages: ReadPages,
    loadConfig: () => Promise<EffectiveConfig>,
  ) => ReturnType<typeof commandsFor>;
}): Required<Pick<ProjectReportDeps, 'brain' | 'repoSettings'>> {
  /**
   * A repository's effective config as one report build reads it (lenient, from the pages it read), loaded once for
   * its commands line and its local files.
   */
  const reportConfigs = new WeakMap<
    ShelliePages,
    Map<string, Promise<EffectiveConfig>>
  >();
  const reportConfig = (repo: Repo, pages: ShelliePages) => {
    let byRepo = reportConfigs.get(pages);
    if (!byRepo) {
      byRepo = new Map();
      reportConfigs.set(pages, byRepo);
    }
    let config = byRepo.get(repo.id);
    if (!config) {
      config = loadEffectiveConfig(
        repo.path,
        d.configDeps(async () => pages),
        { lenient: true },
      );
      byRepo.set(repo.id, config);
    }
    return config;
  };
  /** A brain a report is built for: one that is not archived, of a connection that is still here. */
  const reportBrain = (brainId: string) => {
    const b = d.brains.get(brainId);
    if (
      !b ||
      b.archived ||
      connectionProject(d.connections, b.connectionId) === null
    )
      return null;
    return { id: b.id, path: b.path, connectionId: b.connectionId };
  };
  return {
    brain: reportBrain,
    repoSettings: async (repo, brainId, pages) => {
      // The settings are read from the connection's own brain; another brain's report says nothing of them.
      if (
        !repo.connectionId ||
        d.brainOfConnection(repo.connectionId)?.id !== brainId
      )
        return { wait: null, localFiles: [] };
      // One config load for both: the gate's config keeps the copy list as loaded.
      const { config, gate } = await d.gatedCommands(
        repo,
        async () => pages,
        () => reportConfig(repo, pages),
      );
      const { state } = gate;
      const kept = repo.managed && !repo.removing;
      return {
        wait: state === 'waiting' || state === 'never' ? state : null,
        // The gate loads leniently: a file or page that could not be read leaves the local files unknown.
        localFiles: !kept
          ? []
          : config.fileError === null
            ? await neededLocalFiles(repo, config.copy)
            : null,
      };
    },
  };
}
