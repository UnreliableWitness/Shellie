import { type Task, TaskSchema } from '../../shared/types';

/** A ready task on `feature/1-x` in repository `r1`; `over` says what differs. For tests only. */
export const testTask = (over: Partial<Task> = {}): Task =>
  TaskSchema.parse({
    id: 't1',
    repoId: 'r1',
    name: 'A task',
    workItem: null,
    slug: '1-x',
    branch: 'feature/1-x',
    worktreePath: '/w/t1',
    baseRef: 'origin/main',
    status: 'ready',
    setup: { copy: false, commands: [], startClaude: false, openShell: false },
    terminals: [],
    createdAt: '2026-12-01T09:00:00.000Z',
    finishedAt: null,
    ...over,
  });
