import { plain } from '../../../shared/botComment';
import {
  FIX_LIMITS,
  fixBranch,
  fixRef,
  type FixResult,
} from '../../../shared/botFix';
import type { GitClient } from '../../services/GitClient';
import type { PullsPart } from '../../trackers/Tracker';
import type { BotStore } from '../BotStore';
import { sha } from '../prepare';

/**
 * What the colleague whose computer made a fix does with it. Nothing of a fix leaves the computer before one of
 * these: the commit sits in their clone under `fixRef`, on no branch.
 *
 *   push     a pull request's build: the commit goes onto the pull request's source branch, when that branch is
 *            still where the build found it (a plain push; git refuses it otherwise)
 *   open     a main branch's build: the commit goes to a new branch `bot/ci-fix-<build>` and a pull request is
 *            opened from it, not a draft, linked to nothing
 *   discard  the commit is let go
 */
export type ActDeps = {
  git: Pick<GitClient, 'run' | 'fetch' | 'push'>;
  tracker: { pulls: Pick<PullsPart, 'createForBot' | 'link'> };
  store: BotStore;
  clone: (repo: string) => Promise<string | null>;
  /** Where the colleague deletes a branch Shellie could not take back (`trackerName`); Azure DevOps when not given. */
  trackerName?: string;
};
export type Acted = { ok: true } | { ok: false; reason: string };

const STALE =
  'The branch moved since this fix was made. Discard it; the next failed build gets a new one.';

const waiting = (
  d: Pick<ActDeps, 'store'>,
  project: string,
  runId: string,
): FixResult | null => {
  const fix = d.store.run(project, runId)?.fix;
  return fix?.commit && fix.state === 'waiting' ? fix : null;
};

const set = (
  d: Pick<ActDeps, 'store'>,
  project: string,
  runId: string,
  fix: FixResult,
  more: Partial<FixResult>,
) => d.store.finish(project, runId, { fix: { ...fix, ...more } });

const forget = (d: Pick<ActDeps, 'git'>, repoPath: string, runId: string) =>
  d.git.run(repoPath, ['update-ref', '-d', fixRef(runId)]).catch(() => '');

/** The clone, and whether the branch is still at the commit the fix was made on. */
async function ready(
  d: ActDeps,
  fix: FixResult,
): Promise<{ repoPath: string; moved: boolean } | string> {
  const repoPath = await d.clone(fix.repo);
  if (!repoPath) return `This computer has no clone of ${fix.repo} any more`;
  if (fix.branch.startsWith('-'))
    return 'The branch has a name git cannot take';
  if (!fix.commit || !(await sha(d.git, repoPath, fix.commit)))
    return 'The fix’s commit is not in the clone any more';
  await d.git.fetch(repoPath, `origin/${fix.branch}`, { unattended: false });
  const tip = await sha(d.git, repoPath, `refs/remotes/origin/${fix.branch}`);
  return { repoPath, moved: tip !== fix.base };
}

export async function pushFix(
  d: ActDeps,
  o: { project: string; runId: string },
): Promise<Acted> {
  const fix = waiting(d, o.project, o.runId);
  if (!fix) return { ok: false, reason: 'That fix does not wait any more' };
  if (fix.prId === null)
    return {
      ok: false,
      reason: 'A fix for a main branch is opened as a pull request',
    };
  try {
    const r = await ready(d, fix);
    if (typeof r === 'string') return { ok: false, reason: r };
    if (r.moved) {
      await set(d, o.project, o.runId, fix, { state: 'stale' });
      return { ok: false, reason: STALE };
    }
    await d.git.push(
      r.repoPath,
      'origin',
      `${fix.commit}:refs/heads/${fix.branch}`,
    );
    await set(d, o.project, o.runId, fix, { state: 'pushed' });
    await forget(d, r.repoPath, o.runId);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

export async function openFix(
  d: ActDeps,
  o: { project: string; place: string; runId: string },
): Promise<Acted> {
  const fix = waiting(d, o.project, o.runId);
  if (!fix) return { ok: false, reason: 'That fix does not wait any more' };
  if (fix.prId !== null)
    return {
      ok: false,
      reason: 'A fix for a pull request’s build is pushed to its branch',
    };
  try {
    const r = await ready(d, fix);
    if (typeof r === 'string') return { ok: false, reason: r };
    if (r.moved) {
      await set(d, o.project, o.runId, fix, { state: 'stale' });
      return { ok: false, reason: STALE };
    }
    const branch = fixBranch(fix.buildId);
    await d.git.push(
      r.repoPath,
      'origin',
      `${fix.commit}:refs/heads/${branch}`,
    );
    let pr: { pullRequestId: number };
    try {
      pr = await d.tracker.pulls.createForBot(o.place, fix.repoId, {
        source: branch,
        target: fix.branch,
        title: `Fix build ${fix.buildNumber}: ${fix.step}`,
        description: `${plain(fix.why, FIX_LIMITS.why * 2)}\n\nMade by a Shellie bot from the log of build ${fix.buildNumber} (${fix.pipeline}). Shellie did not build or test this fix; this pull request’s build will.`,
        workItemId: null,
        isDraft: false,
      });
    } catch (e) {
      // The branch went out and the pull request did not: the branch is taken back, so the card stays true.
      const back = await d.git
        .push(r.repoPath, 'origin', `:refs/heads/${branch}`)
        .then(
          () => true,
          () => false,
        );
      const why = e instanceof Error ? e.message : String(e);
      return {
        ok: false,
        reason: back
          ? why
          : `${why}. The branch ${branch} was pushed and could not be taken back: delete it in ${d.trackerName ?? 'Azure DevOps'}.`,
      };
    }
    await set(d, o.project, o.runId, fix, {
      state: 'opened',
      opened: d.tracker.pulls.link(
        { place: o.place, name: fix.repo },
        pr.pullRequestId,
      ),
    });
    await forget(d, r.repoPath, o.runId);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

export async function discardFix(
  d: Pick<ActDeps, 'git' | 'store' | 'clone'>,
  o: { project: string; runId: string },
): Promise<Acted> {
  const fix = d.store.run(o.project, o.runId)?.fix;
  if (!fix?.commit || (fix.state !== 'waiting' && fix.state !== 'stale'))
    return { ok: false, reason: 'That fix does not wait any more' };
  const repoPath = await d.clone(fix.repo);
  if (repoPath) await forget(d, repoPath, o.runId);
  await set(d, o.project, o.runId, fix, { state: 'discarded' });
  return { ok: true };
}
