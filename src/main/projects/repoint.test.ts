import { describe, expect, it, vi } from 'vitest';
import type { Repo, Task } from '../../shared/types';
import { repointRepo, type RepointDeps } from './repoint';

const repo = (o: Partial<Repo> = {}): Repo =>
  ({
    id: 'r1',
    name: 'api',
    path: '/old/api',
    managed: true,
    ...o,
  }) as Repo;

const task = (o: Partial<Task>): Task =>
  ({
    id: 't',
    name: 'A task',
    status: 'running',
    repoId: 'r1',
    extraWorkspaces: [],
    ...o,
  }) as Task;

const remotes: Record<string, string> = {
  '/old/api': 'github.com/acme/api',
  '/new/api': 'github.com/acme/api',
  '/fork/api': 'github.com/me/api',
};

function setup(
  o: { repo?: Repo; tasks?: Task[]; remotes?: typeof remotes } = {},
) {
  const repoint = vi.fn(async () => ({}) as Repo);
  const rs = o.remotes ?? remotes;
  const d: RepointDeps = {
    repo: (id) => (id === 'r1' ? (o.repo ?? repo()) : undefined),
    tasks: () => o.tasks ?? [],
    remote: async (folder) =>
      rs[folder]
        ? { ok: true, address: `https://${rs[folder]}`, identity: rs[folder] }
        : { ok: false, reason: 'No address.' },
    repoint,
  };
  return { d, repoint };
}

describe('repointRepo', () => {
  it('is refused while an open task works in the repository, naming the tasks', async () => {
    const { d, repoint } = setup({
      tasks: [
        task({ id: 'a', name: 'Fix login' }),
        task({
          id: 'b',
          name: 'Add cache',
          repoId: 'other',
          extraWorkspaces: [
            { id: 'w', repoId: 'r1', dropped: false },
          ] as unknown as Task['extraWorkspaces'],
        }),
        task({ id: 'c', name: 'Old one', status: 'done' }),
      ],
    });
    expect(await repointRepo(d, 'r1', '/new/api')).toEqual({
      ok: false,
      reason:
        'api is used by open tasks: Fix login, Add cache. Finish them first.',
    });
    expect(repoint).not.toHaveBeenCalled();
  });

  it('is refused when the folder has another address', async () => {
    const { d, repoint } = setup();
    const r = await repointRepo(d, 'r1', '/fork/api');
    expect(r).toMatchObject({ ok: false });
    expect(r.ok === false && r.reason).toContain('github.com/me/api');
    expect(repoint).not.toHaveBeenCalled();
  });

  it('is accepted otherwise, the same record', async () => {
    const { d, repoint } = setup();
    expect(await repointRepo(d, 'r1', '/new/api')).toEqual({ ok: true });
    expect(repoint).toHaveBeenCalledWith('r1', '/new/api');
  });

  it('a folder that was confirmed as a fork is accepted when it has that address', async () => {
    const { d } = setup({
      repo: repo({ acceptedRemote: 'github.com/me/api' }),
    });
    expect(await repointRepo(d, 'r1', '/fork/api')).toEqual({ ok: true });
  });

  it('an old folder that is gone cannot tell the address: the new folder needs one', async () => {
    const { d, repoint } = setup({
      remotes: { '/new/api': 'github.com/acme/api' },
    });
    expect(await repointRepo(d, 'r1', '/new/api')).toEqual({ ok: true });
    expect(repoint).toHaveBeenCalled();
    const none = setup({ remotes: {} });
    expect(await repointRepo(none.d, 'r1', '/new/api')).toMatchObject({
      ok: false,
    });
  });

  it('a registry refusal is a reason, not a throw; an unknown repository too', async () => {
    const { d } = setup();
    d.repoint = async () => {
      throw new Error('api is being removed');
    };
    expect(await repointRepo(d, 'r1', '/new/api')).toEqual({
      ok: false,
      reason: 'api is being removed',
    });
    expect(await repointRepo(d, 'zzz', '/new/api')).toMatchObject({
      ok: false,
    });
  });
});
