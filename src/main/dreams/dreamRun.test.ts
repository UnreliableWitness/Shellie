import { rulesIn } from '../test-helpers/opencodeRules';
import { describe, expect, it, vi } from 'vitest';
import { DREAMS_NOT_ON_CODEX } from '../../shared/dreams';
import { testPlatform } from '../test-helpers/shell';
import { loadsGuard } from '../test-helpers/writeGuard';
import { dreamCall, DreamFailed, sessionOf, taskRef } from './dreamRun';

describe('sessionOf', () => {
  const ev = (e: object) => JSON.stringify(e);
  it('reads the session of a run with or without answer text', () => {
    expect(
      sessionOf(
        [
          ev({ type: 'step_start', sessionID: 's1' }),
          ev({ type: 'text', sessionID: 's1', part: { text: 'hi' } }),
        ].join('\n'),
      ),
    ).toBe('s1');
    expect(sessionOf(ev({ type: 'step_start', sessionID: 's2' }))).toBe('s2');
    expect(sessionOf('profile noise')).toBeNull();
  });

  it('fails with a fixed reason on an error event', () => {
    const out = ev({
      type: 'error',
      sessionID: 's',
      error: { data: { message: 'secret' } },
    });
    expect(() => sessionOf(out)).toThrow(DreamFailed);
    try {
      sessionOf(out);
    } catch (e) {
      expect((e as DreamFailed).reason).toBe('OpenCode stopped');
    }
  });
});

describe('taskRef', () => {
  const tasks = [
    { taskId: 't1', label: 'Fix the login page' },
    { taskId: 't2', label: 'Login' },
  ];
  it('matches by id, digest file, label, closest label, else keeps the name', () => {
    expect(taskRef('t2', tasks)).toEqual({ taskId: 't2', label: 'Login' });
    expect(taskRef('tasks/t1.md', tasks).taskId).toBe('t1');
    expect(taskRef('LOGIN', tasks).taskId).toBe('t2');
    expect(taskRef('the login page', tasks).taskId).toBe('t1');
    expect(taskRef('unknown', tasks)).toEqual({
      taskId: 'unknown',
      label: 'unknown',
    });
    expect(taskRef('', tasks)).toEqual({ taskId: '', label: '' });
  });
});

describe('dreamCall', () => {
  it('starts nothing on a model of Codex', async () => {
    const run = vi.fn();
    await expect(
      dreamCall(
        { platform: testPlatform(), run, sessionModels: () => [] },
        {
          model: 'codex:gpt-6.3-astra',
          what: 'propose',
          project: 'p-1',
          worktree: '/u/dreams/r1/d1/wt',
          dataDir: '/u/dreams/r1/d1/data',
          prompt: 'x',
          timeoutMs: 1000,
          signal: new AbortController().signal,
        },
      ),
    ).rejects.toMatchObject({ reason: DREAMS_NOT_ON_CODEX });
    expect(run).not.toHaveBeenCalled();
  });

  it('opens the brain worktree to the run when given one', async () => {
    const envs: Record<string, string>[] = [];
    const run = vi.fn(
      async (_cmd: unknown, o: { env?: Record<string, string> }) => {
        envs.push(o.env ?? {});
        return '';
      },
    );
    const o = {
      model: 'opencode/big-pickle',
      what: 'propose' as const,
      project: 'p-1',
      worktree: '/u/dreams/r1/d1/wt',
      dataDir: '/u/dreams/r1/d1/data',
      prompt: 'x',
      timeoutMs: 1000,
      signal: new AbortController().signal,
    };
    const d = {
      platform: {
        ...testPlatform(),
        opencodeCommand: (_: unknown, args?: string[]) => ({
          command: 'opencode',
          args: args ?? [],
        }),
      },
      run: loadsGuard(run as never),
      sessionModels: () => [],
    };
    await dreamCall(d, { ...o, brainWorktree: '/u/dreams/r1/d1/brain' });
    await dreamCall(d, o);
    const [withBrain, without] = envs.map((e) =>
      rulesIn(e.OPENCODE_CONFIG_CONTENT),
    );
    expect(withBrain.edit['../brain/wiki/**']).toBe('allow');
    expect(withBrain.external_directory['/u/dreams/r1/d1/brain/**']).toBe(
      'allow',
    );
    expect(without.edit).not.toHaveProperty(['../brain/wiki/**']);
    expect(without.external_directory).not.toHaveProperty([
      '/u/dreams/r1/d1/brain/**',
    ]);
  });
});
