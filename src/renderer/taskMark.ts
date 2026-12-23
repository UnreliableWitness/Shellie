import type { AttentionSnapshot } from '../shared/attention';
import type { TaskBotWork } from '../shared/buildView';
import type { TaskSignal } from '../shared/pulse';
import type { TaskView } from '../shared/types';
import { attentionLabel } from './components/AttentionDot';
import { eur } from './format';

/** The one mark a task row may carry. */
export type TaskMark = {
  kind: 'broken' | 'busy' | 'waits' | 'merged' | 'bot';
  /** Accessible name and first tooltip line. */
  label: string;
};

/**
 * The first that applies: a broken task, a task at work on itself, something waiting on the developer, a bot that waits
 * for them, merged, and what a bot does there by itself.
 */
export function taskMark(
  task: TaskView,
  signal: TaskSignal | null,
  bot?: TaskBotWork,
): TaskMark | null {
  if (task.status === 'done') return null;
  if (task.worktreeMissing)
    return { kind: 'broken', label: 'Worktree folder missing' };
  if (task.status === 'setup-failed')
    return { kind: 'broken', label: 'Setup failed' };
  if (task.status === 'setting-up')
    return { kind: 'busy', label: 'Setting up' };
  if (task.status === 'finishing') return { kind: 'busy', label: 'Finishing' };
  if (signal?.state === 'waits')
    return { kind: 'waits', label: signal.story || 'Waiting for you' };
  if (bot?.yours) return { kind: 'waits', label: bot.says };
  if (signal?.state === 'merged')
    return { kind: 'merged', label: 'Merged: finish this task' };
  return bot ? { kind: 'bot', label: bot.says } : null;
}

/** The line on a task row's left edge in the left list: what the task is doing, or what waits on the developer. */
export type RowEdge = {
  kind: 'broken' | 'waits' | 'done' | 'busy';
  /** First tooltip line. */
  label: string;
};

/**
 * The first that applies: broken, setting up or finishing, a blocked agent or a PR's trouble, an agent that finished
 * its turn, a bot that is stuck or waits for the person, an agent at work, a bot at work. Of agents only those in the
 * task's own terminals count; a merged task gets no line of its own, nor a bot that waits and goes on by itself.
 */
export function rowEdge(
  task: TaskView,
  signal: TaskSignal | null,
  agents: {
    attention: AttentionSnapshot;
    working: readonly string[];
    bot?: TaskBotWork;
  },
): RowEdge | null {
  if (task.status === 'done') return null;
  const mark = taskMark(task, signal);
  if (mark?.kind === 'broken' || mark?.kind === 'busy')
    return { kind: mark.kind, label: mark.label };
  const terms = task.terminals ?? [];
  const entry = (reason: 'blocked' | 'done') =>
    terms
      .map((d) => ({ d, e: agents.attention[d.id] }))
      .find((x) => x.e?.reason === reason);
  const blocked = entry('blocked');
  if (blocked) return { kind: 'waits', label: attentionLabel(blocked.e!) };
  if (mark?.kind === 'waits') return { kind: 'waits', label: mark.label };
  const done = entry('done');
  if (done) return { kind: 'done', label: `${done.d.label} finished` };
  const { bot } = agents;
  if (bot?.yours)
    return {
      kind: bot.state === 'stuck' ? 'broken' : 'waits',
      label: bot.says,
    };
  const working = terms.find((d) => agents.working.includes(d.id));
  if (working) return { kind: 'busy', label: `${working.label} is working` };
  return bot?.state === 'busy' ? { kind: 'busy', label: bot.says } : null;
}

/** A row's tooltip: what the mark means (or the PR's story when there is no mark), the repos, the cost so far. */
export function rowTitle(input: {
  mark: TaskMark | RowEdge | null;
  story: string;
  repos: string;
  cost: number;
}): string {
  const { mark, story, repos, cost } = input;
  return [mark ? mark.label : story, repos, cost > 0 ? eur(cost) : '']
    .filter(Boolean)
    .join('\n');
}
