import { describe, expect, it, vi } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import type { Brain } from '../../../shared/brain';
import type { Task } from '../../../shared/types';
import type { WorkToLearn } from '../../brain/ways/WaysQueue';
import { aBuild } from '../../test-helpers/build';
import { testTask } from '../../test-helpers/task';
import { createBuildLookBack } from './lookBack';

const WAYS = [{ page: 'wiki/way-ask.md', steps: 2 }];
const PULLS: Build['pulls'] = [
  {
    id: 1,
    url: 'https://example.test/pr/1',
    repositoryId: 'repo-1',
    project: 'Shop',
    repo: 'shop',
    status: 'active',
    isDraft: false,
  },
];
const BEFORE = aBuild({ id: 'b1', taskId: 't1', state: 'ready' });

function setup(
  o: { task?: Partial<Task>; brain?: Partial<Brain> | null } = {},
) {
  const tasks: Task[] = [
    {
      ...testTask({ id: 't1' }),
      ways: WAYS,
      botSessions: ['s1', 'v1'],
      ...o.task,
    },
  ];
  const learn = vi.fn(async (_w: WorkToLearn) => {});
  const saved = createBuildLookBack({
    tasks: () => tasks,
    brainOf: () =>
      o.brain === null
        ? null
        : ({ id: 'brain1', templatesVersion: 24, ...o.brain } as Brain),
    learn,
  });
  const to = (state: Build['state'], over: Partial<Build> = {}) =>
    saved(BEFORE, { ...BEFORE, state, ...over });
  return { tasks, learn, saved, to };
}

describe('looking back at a build', () => {
  it('never reads the session that saw the log of the app', () => {
    const t = setup({
      task: { botSessions: ['s1', 'l1'], lookSessions: ['l1'] },
    });
    t.to('opened');
    const ids = t.learn.mock.calls[0][0].sessions.map((s) => s.id);
    expect(ids).toContain('s1');
    expect(ids).not.toContain('l1');
  });
  it.each(['opened', 'taken-over', 'let-go'] as const)(
    "queues the bot's own sessions when it is %s",
    (state) => {
      const t = setup();
      t.to(state);
      expect(t.learn.mock.calls).toEqual([
        [
          expect.objectContaining({
            brainId: 'brain1',
            from: 'finish',
            by: 'bot',
            given: WAYS,
            taskId: 't1',
            buildId: 'b1',
            sessions: [
              { agent: 'claude', id: 's1' },
              { agent: 'claude', id: 'v1' },
            ],
          }),
        ],
      ]);
    },
  );

  it('does so once, and not for any other state', () => {
    const t = setup();
    for (const state of ['running', 'waiting', 'stuck', 'failed'] as const)
      t.to(state);
    expect(t.learn).not.toHaveBeenCalled();
    t.to('opened');
    // Saved again after its end, as when its task may go.
    const ended = { ...BEFORE, state: 'opened' as const };
    t.saved(ended, { ...ended, taskLeaves: true });
    expect(t.learn).toHaveBeenCalledTimes(1);
  });

  it('finds the task by the build when that ended before it knew it', () => {
    const t = setup({ task: { botBuild: 'b1' } });
    t.to('let-go', { taskId: null });
    expect(t.learn).toHaveBeenCalledTimes(1);
  });

  it('says it was OpenCode', () => {
    const t = setup();
    t.to('opened', { agent: 'opencode' });
    expect(t.learn.mock.calls[0][0].sessions[0].agent).toBe('opencode');
  });

  it('queues nothing without ways, sessions, a task, or a brain that keeps uses', () => {
    for (const o of [
      { task: { ways: undefined } },
      { task: { ways: [] } },
      { task: { botSessions: undefined } },
      { task: { id: 'other' } },
      { brain: null },
      { brain: { templatesVersion: 23 } },
    ]) {
      const t = setup(o);
      t.to('opened');
      expect(t.learn, JSON.stringify(o)).not.toHaveBeenCalled();
    }
  });

  it('looks back at a build that was given no ways once the skills learn from its own route', () => {
    const t = setup({
      task: { ways: undefined },
      brain: { templatesVersion: 27 },
    });
    // Without a pull request nothing would tell how its route did.
    t.to('let-go');
    expect(t.learn).not.toHaveBeenCalled();
    t.to('opened', { pulls: PULLS });
    expect(t.learn.mock.calls[0][0]).toMatchObject({ by: 'bot', taskId: 't1' });
    expect(t.learn.mock.calls[0][0]).not.toHaveProperty('given');
    for (const o of [
      { task: { ways: undefined }, brain: { templatesVersion: 26 } },
      {
        task: { ways: undefined, botSessions: undefined },
        brain: { templatesVersion: 27 },
      },
    ]) {
      const none = setup(o);
      none.to('opened', { pulls: PULLS });
      expect(none.learn).not.toHaveBeenCalled();
    }
  });

  it('never fails the build', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = setup();
    t.learn.mockRejectedValueOnce(new Error('disk full'));
    t.to('opened');
    await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());
    const broken = createBuildLookBack({
      tasks: () => {
        throw new Error('no tasks');
      },
      brainOf: () => null,
      learn: t.learn,
    });
    expect(() => broken(BEFORE, { ...BEFORE, state: 'opened' })).not.toThrow();
    log.mockRestore();
  });
});
