import { dreamPrDescription, dreamPrTitle } from '../../shared/dreams';
import { logFailed } from '../telemetry/logFailed';
import type { Handlers } from '../../shared/ipc';
import {
  type Environment,
  LEAK_IN_BRANCH,
  LEAK_UNCHECKED,
} from '../../shared/secrets';
import { LeakMatcher } from '../secrets/LeakMatcher';
import { branchLeaks } from '../secrets/leakScan';
import type { SecretStore } from '../secrets/SecretStore';
import { PR_DESCRIPTION_MAX, targetBranch } from '../services/azureRepos';
import { configBaseOf, PageSettingsUnread } from '../services/effectiveConfig';
import type { GitClient } from '../services/GitClient';
import type { createTaskPulls } from '../tasks/taskPulls';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import type { Tracker } from '../trackers/Tracker';
import {
  dreamRefusal,
  type DreamApi,
  type DreamSent,
  type DreamToSend,
} from './dreamHandlers';

/** The two dream calls that push a branch and make its pull request, as a task's own does. */
export function createDreamPullHandlers(d: {
  publish: DreamApi['publish'];
  git: Pick<GitClient, 'push'>;
  secrets: Pick<SecretStore, 'allValues'>;
  tracker: (connectionId: string) => Tracker;
  /** Where the repository's pull requests go. */
  prTargetOf: ReturnType<typeof createTaskPulls>['targetOf'];
  loadConfig: Parameters<typeof configBaseOf>[0];
  telemetry: Pick<Telemetry, 'event'>;
}): Pick<Handlers, 'dream:pr' | 'dream:prTarget'> {
  /**
   * Sends a dream's branch (`dream:pr`): the secret check a task's push gets, the push, and a published pull request
   * to the repo's PR target, or only the push where Shellie can make none. Every failure is a fixed phrase: git's and
   * Azure DevOps' own errors may name branches, repos and paths.
   */
  const sendDream = async (
    repoId: string,
    ready: DreamToSend,
    pushAnyway: boolean,
  ): Promise<DreamSent> => {
    if (!pushAnyway) {
      const matcher = LeakMatcher.from(d.secrets.allValues([repoId]));
      if (!matcher.empty) {
        let leak: Environment | null;
        try {
          leak = await branchLeaks(ready.worktreePath, ready.baseSha, matcher);
        } catch {
          // Never with the error: git's output could hold the lines it was reading.
          throw dreamRefusal(`${LEAK_UNCHECKED}; not pushed`);
        }
        if (leak !== null) {
          d.telemetry.event('secrets.leakDetected', {
            where: 'push',
            environment: leak,
          });
          throw dreamRefusal(`${LEAK_IN_BRANCH}; not pushed`);
        }
      }
    }
    try {
      await d.git
        .push(ready.worktreePath, 'origin', ready.branch)
        // An earlier try pushed the branch and the kept proposals changed since: the rebuilt branch has new commits.
        // It is the dream's own branch, so it replaces what that try pushed (never what someone else pushed since).
        .catch(() =>
          d.git.push(ready.worktreePath, 'origin', ready.branch, {
            forceWithLease: true,
          }),
        );
    } catch (e) {
      logFailed('[dreams] the dream branch was not pushed', e);
      throw dreamRefusal('Could not push the branch');
    }
    const { connection, remotes, availability } = await d.prTargetOf(repoId);
    if (!availability.available || !availability.target || !connection)
      return { as: 'pushed' };
    try {
      const { project, repo: repoName } = availability.target;
      const pulls = d.tracker(connection.id).pulls;
      const repo = { place: project, name: repoName };
      const existing = await pulls.findOpen(repo, ready.branch);
      const pr =
        existing ??
        (await pulls.create(repo, {
          source: ready.branch,
          // The repo's PR target, as a dream branches from it.
          target: targetBranch(
            await configBaseOf(d.loadConfig, ready.repoPath),
            remotes,
          ),
          title: dreamPrTitle(ready.kept.map((p) => p.title)),
          description: dreamPrDescription(ready.kept, PR_DESCRIPTION_MAX),
          item: null,
          // The owner reviewed the proposals in Shellie, and a dream has no Finish page to publish from.
          isDraft: false,
        }));
      d.telemetry.event(existing ? 'pr.linked' : 'pr.created');
      return { as: 'pr', pr: { id: pr.id, url: pr.url } };
    } catch (e) {
      if (e instanceof PageSettingsUnread) throw dreamRefusal(e.message);
      console.error('[dreams] the pull request was not created', e);
      throw dreamRefusal('Could not create the pull request');
    }
  };

  return {
    'dream:prTarget': async (repoId) => {
      const { availability } = await d.prTargetOf(repoId);
      return {
        available: availability.available,
        reason: availability.reason,
      };
    },
    'dream:pr': async (repoId, pushAnyway) => {
      const sent = await d.publish(repoId, (ready) =>
        sendDream(repoId, ready, pushAnyway === true),
      );
      return sent.as === 'pr'
        ? { kind: 'pr', id: sent.pr.id, url: sent.pr.url }
        : { kind: 'pushed', branch: sent.branch };
    },
  };
}
