import type { Brain } from '../../../shared/brain';
import { findingsReady, rulesReady } from '../../../shared/brain';
import type { Repo, Task } from '../../../shared/types';
import { workKey } from '../../../shared/ways';
import type { ConnectionStore } from '../../services/ConnectionStore';
import type { BrainStore } from '../BrainStore';
import { connectionProject } from '../context';
import { findingsOf } from './findings';
import { rulesOfAll } from './ruleFiles';
import type { createWaysHooks } from './waysHooks';

type WaysReads = Required<
  Pick<Parameters<typeof createWaysHooks>[0], 'findings' | 'rules'>
>;

/** What the weekly look at a project's ways reads beside its work: its reviewer's findings and its repositories' rules. */
export function createWaysReads(d: {
  git: Parameters<typeof rulesOfAll>[0];
  brains: Pick<BrainStore, 'get'>;
  connections: ConnectionStore;
  repos: () => Repo[];
  taskOf: (id: string) => Task | undefined;
  /** The builds of every project. */
  builds: () => Parameters<typeof findingsOf>[0];
  projectBrain: (connectionId: string) => Brain | null;
  /** The base branch of a repository's folder. */
  configBase: (repoPath: string) => Promise<string>;
}): WaysReads {
  return {
    findings: (id) => {
      const b = d.brains.get(id);
      if (!b || !findingsReady(b)) return { findings: [], repoIds: [] };
      const isIts = (connectionId: string) =>
        d.projectBrain(connectionId)?.id === id;
      return {
        findings: findingsOf(
          d.builds(),
          (build) => {
            if (!isIts(build.project)) return null;
            const task =
              build.taskId === null ? undefined : d.taskOf(build.taskId);
            if (task) return workKey(task);
            const { repo, itemId, type, title, url } = build.item;
            return workKey({
              workItem: {
                id: String(itemId),
                type,
                title,
                url,
                project:
                  repo ?? connectionProject(d.connections, build.project),
              },
              branch: '',
              slug: '',
            });
          },
          new Date(),
        ),
        repoIds: d
          .repos()
          .flatMap((r) =>
            r.connectionId && isIts(r.connectionId) ? r.id : [],
          ),
      };
    },
    rules: async (id, repoIds) => {
      const b = d.brains.get(id);
      if (!b || !rulesReady(b)) return [];
      return rulesOfAll(
        d.git,
        d
          .repos()
          .filter((r) =>
            repoIds
              ? repoIds.includes(r.id)
              : r.connectionId && d.projectBrain(r.connectionId)?.id === id,
          ),
        (r) => d.configBase(r.path),
      );
    },
  };
}
