import { openAsked } from '../../../shared/botAsked';
import { isUnbilled, type Build } from '../../../shared/botBuild';
import { botItemKey } from '../../../shared/botTracker';
import { errorMessage } from '../../../shared/errors';
import type { PullRequestRef } from '../../../shared/types';
import {
  activeWorkspaces,
  type WorkspaceView,
} from '../../../shared/workspaces';
import type { PullAsk } from '../../tasks/taskPulls';
import { itemWords } from '../outbound';
import { isHeld, takeAgain } from './item';
import type { LaneCore } from './lane';
import { lookBlocked, taskAsked } from './look';
import { pullBody } from './pullBody';
import { pushBlocked } from './pushPlace';
import { countUsed } from './used';

export type OpenedPulls =
  | { ok: true; pulls: PullRequestRef[] }
  /** `leak`: a push was refused for a stored secret in it, or because that could not be checked. */
  | { ok: false; reason: string; leak?: true };

const no = (reason: string) => ({ ok: false as const, reason });

/**
 * Pushes the branches of a build that is ready and opens a pull request for each repository it changed, published and
 * linked to each other. A person pressed, or lets the bot do it for this kind of work (`Build.byItself`); a practising build becomes a real one by it: it takes its item before
 * anything is pushed, and costs something as soon as a pull request is there.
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
  // One that practised has no item yet: it is taken below.
  // Nor has one whose pull requests are open already: it was done then.
  const isAsked = openAsked(b) !== null;
  const held = b.practising || isAsked ? null : await isHeld(item, b);
  if (held?.held === false) return no(held.reason);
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
      let text: string;
      try {
        text = await d.outbound(b.project)(
          pullBody(b, { changedSince }),
          async () =>
            itemWords(
              await item.tracker.items.details(
                botItemKey(item.place, b.item.repo, b.item.itemId),
              ),
            ),
        );
      } catch (e) {
        return no(errorMessage(e));
      }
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

      // Those an earlier press made are kept, whatever happened to them since. The task has each before the build has,
      // so Shellie may have ended in between.
      const before = rows.flatMap(({ workspace: w }) =>
        w.pullRequest ? [{ id: w.id, ref: w.pullRequest }] : [],
      );
      const keep = new Map(before.map(({ id, ref }) => [id, ref.id]));
      const { blocked: seen, asked } = await taskAsked(item, d.repos(), now);
      if (seen) return no(seen);
      // The push obeys the git settings of the worktree, which the builder could change.
      const elsewhere = async (w: WorkspaceView) => {
        const at = asked.get(w.repoId);
        return at
          ? pushBlocked(item.pushUrls, w.worktreePath, at)
          : 'Shellie cannot tell who can see a repository of the task.';
      };
      for (const { workspace } of rows) {
        const reason = await elsewhere(workspace);
        if (reason) return no(reason);
      }
      let kept = b;
      if (b.practising) {
        const real = { ...b, practising: false, unbilled: true };
        // An earlier press may still be giving the item back.
        await core.quiet();
        const took = await takeAgain(item, real);
        if (!took.ok) {
          // Not known whether the tracker wrote it: then it comes off again.
          if (!took.lost) await core.end(real, 'release');
          return no(took.reason);
        }
        try {
          kept = await d.builds.save(real);
        } catch (e) {
          await core.end(real, 'release');
          throw e;
        }
        await core.forget(b.id);
      }

      const made = [...b.pulls];
      for (const { ref } of before)
        if (!made.some((p) => p.url === ref.url)) made.push(ref);
      const linkedPulls = [...b.linkedPulls];
      let saving: Promise<void> = Promise.resolve();
      const save = async (change: Partial<Build>) => {
        kept = await d.builds.save({ ...kept, ...change });
      };
      const used = async () => {
        if (made.length > 0 && isUnbilled(kept))
          await save(await countUsed(d, kept, ops.taskById(task.id)));
      };
      const done = await pulls
        .openAll(task.id, rows, {
          keep,
          mayPush: async (w) => {
            const reason = await elsewhere(w);
            if (reason) throw new Error(reason);
          },
          opened: (ref, existed) => {
            if (!made.some((p) => p.url === ref.url)) {
              made.push(ref);
              if (existed) linkedPulls.push(ref.url);
            }
            const all = { pulls: [...made], linkedPulls: [...linkedPulls] };
            saving = saving
              .then(() => save(all))
              .then(used)
              // It is saved once more below.
              .catch(() => undefined);
          },
        })
        .finally(() => saving);
      await used();
      const bad = done.find((r) => !r.result.ok);
      if (bad) {
        const reason = bad.result.error ?? 'A pull request was not opened.';
        await save({ pulls: made, linkedPulls, reason });
        if (!isAsked) core.opened(kept, false);
        return { ...no(reason), ...(bad.result.leak ? { leak: true } : {}) };
      }
      await save({
        pulls: made,
        linkedPulls,
        state: 'opened',
        reason: null,
        endedAt: new Date(d.now()).toISOString(),
      });
      if (!isAsked) core.opened(kept, true);
      await core.end(kept, 'opened');
      return { ok: true as const, pulls: made };
    },
  );
}
