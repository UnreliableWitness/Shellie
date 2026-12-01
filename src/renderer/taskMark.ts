import type { AttentionSnapshot } from '../shared/attention';
import type { TaskSignal } from '../shared/pulse';
import type { TaskView } from '../shared/types';
import { attentionLabel } from './components/AttentionDot';
import { eur } from './format';

/** The one mark a task row may carry. */
export type TaskMark = {
  kind: 'broken' | 'busy' | 'waits' | 'merged';
  /** Accessible name and first tooltip line. */
  label: string;
};

/** The first that applies: a broken task, a task at work on itself, something waiting on the developer, merged. */
export function taskMark(
  task: TaskView,
  signal: TaskSignal | null,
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
  if (signal?.state === 'merged')
    return { kind: 'merged', label: 'Merged: finish this task' };
  return null;
}

/** The line on a task row's left edge in the left list: what the task is doing, or what waits on the developer. */
export type RowEdge = {
  kind: 'broken' | 'waits' | 'done' | 'busy';
  /** First tooltip line. */
  label: string;
};

/**
 * The first that applies: broken, setting up or finishing, a blocked agent or a PR's trouble, an agent that finished
 * its turn, an agent at work. Only the task's own terminals count; a merged task gets no line of its own.
 */
export function rowEdge(
  task: TaskView,
  signal: TaskSignal | null,
  agents: { attention: AttentionSnapshot; working: readonly string[] },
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
  const working = terms.find((d) => agents.working.includes(d.id));
  if (working) return { kind: 'busy', label: `${working.label} is working` };
  return null;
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
