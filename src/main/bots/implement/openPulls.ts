import type { Build } from '../../../shared/botBuild';
import type { PullRequestRef } from '../../../shared/types';
import { activeWorkspaces } from '../../../shared/workspaces';
import type { PullAsk } from '../../tasks/taskPulls';
import { isHeld } from './item';
import type { LaneCore } from './lane';
import { lookBlocked } from './look';
import { pullBody } from './pullBody';
import { sessionsOf } from './steps';

export type OpenedPulls =
  | { ok: true; pulls: PullRequestRef[] }
  /** `leak`: a push was refused for a stored secret in it, or because that could not be checked. */
  | { ok: false; reason: string; leak?: true };

const no = (reason: string) => ({ ok: false as const, reason });

/**
 * Pushes the branches of a build that is ready and opens a pull request for each repository it changed, published and
 * linked to each other. A person pressed; a practising build becomes a real one by it.
 *
 * Everything is asked anew first: who can see the repositories, and whether the item is still free. Each pull request
 * is kept as soon as it is there, so a second press after a failure goes on where the first stopped. A push that would
 * send a stored secret is never confirmed here: the person does that in Finish, if at all.
 */
export async function openPulls(
  core: LaneCore,
  b: Build,
): Promise<OpenedPulls> {
  const { deps: d } = core;
  if (b.state !== 'ready') return no('This build is not ready.');
  const item = await d.item(b.project);
  const place = { place: item.place, repo: b.item.repo };
  const blocked = await lookBlocked(item, place);
  if (blocked) return no(blocked);
  const held = await isHeld(item, b);
  if (!held.held) return no(held.reason);
  const task = core.taskOf(b);
  if (!task) return no('Its task is gone.');

  const { ops, pulls, summaryOf } = d.services;
  // Finish and Discard wait for this one, and it for them.
  return ops.withClaim(
    task.id,
    ['ready'],
    'open the pull requests of',
    async () => {
      const now = ops.taskById(task.id);
      const changedSince = !(await d.steps.unchanged(
        b,
        new AbortController().signal,
      ));
      const text = pullBody(b, { changedSince });
      const rows: PullAsk[] = [];
      for (const workspace of activeWorkspaces(now)) {
        const summary = await summaryOf(workspace);
        if (!summary)
          return no(
            `Git could not say what changed in ${workspace.worktreePath}.`,
          );
        if (summary.commitCount === 0) continue;
        rows.push({
          workspace,
          action: 'pr',
          summary,
          text,
          confirmLeak: false,
          draft: false,
        });
      }
      if (rows.length === 0) return no('There is nothing to open.');

      // Those an earlier press made are kept, whatever happened to them since.
      const keep = new Map(
        rows.flatMap(({ workspace: w }) =>
          w.pullRequest && b.pulls.some((p) => p.url === w.pullRequest?.url)
            ? [[w.id, w.pullRequest.id] as const]
            : [],
        ),
      );
      const made = [...b.pulls];
      const linkedPulls = [...b.linkedPulls];
      const done = await pulls.openAll(task.id, rows, {
        keep,
        opened: (ref, existed) => {
          if (made.some((p) => p.url === ref.url)) return;
          made.push(ref);
          if (existed) linkedPulls.push(ref.url);
        },
      });
      const bad = done.find((r) => !r.result.ok);
      if (bad) {
        const reason = bad.result.error ?? 'A pull request was not opened.';
        const kept = await d.builds.save({
          ...b,
          pulls: made,
          linkedPulls,
          reason,
        });
        core.opened(kept, false);
        return { ...no(reason), ...(bad.result.leak ? { leak: true } : {}) };
      }

      if (b.practising)
        for (const session of sessionsOf(b))
          await d.usage.setBillable(task.id, session, true);
      const kept = await d.builds.save({
        ...b,
        practising: false,
        pulls: made,
        linkedPulls,
        state: 'opened',
        reason: null,
        endedAt: new Date(d.now()).toISOString(),
      });
      core.opened(kept, true);
      await core.end(kept, 'opened');
      return { ok: true as const, pulls: made };
    },
  );
}
