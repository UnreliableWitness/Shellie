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
  o: {
    repo?: Repo;
    tasks?: Task[];
    remotes?: typeof remotes;
    page?: string | null;
  } = {},
) {
  const repoint = vi.fn(async () => ({}) as Repo);
  const accept = vi.fn(async () => ({}) as Repo);
  const rs = o.remotes ?? remotes;
  const d: RepointDeps = {
    repo: (id) => (id === 'r1' ? (o.repo ?? repo()) : undefined),
    tasks: () => o.tasks ?? [],
    remote: async (folder) =>
      rs[folder]
        ? { ok: true, address: `https://${rs[folder]}`, identity: rs[folder] }
        : { ok: false, reason: 'No address.' },
    pageIdentity: async () => o.page ?? null,
    repoint,
    accept,
  };
  return { d, repoint, accept };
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

  it('an old folder that is gone: the repository page says the address', async () => {
    const gone = {
      '/new/api': 'github.com/acme/api',
      '/other/web': 'github.com/acme/web',
    };
    const ok = setup({ remotes: gone, page: 'github.com/acme/api' });
    expect(await repointRepo(ok.d, 'r1', '/new/api')).toEqual({ ok: true });
    const wrong = setup({ remotes: gone, page: 'github.com/acme/api' });
    expect(await repointRepo(wrong.d, 'r1', '/other/web')).toMatchObject({
      ok: false,
    });
    expect(wrong.repoint).not.toHaveBeenCalled();
  });

  it('neither the old folder nor a page gives an address: refused with a sentence', async () => {
    const t = setup({ remotes: { '/new/api': 'github.com/acme/api' } });
    const r = await repointRepo(t.d, 'r1', '/new/api');
    expect(r).toMatchObject({ ok: false });
    expect(r.ok === false && r.reason).toContain(
      'cannot tell the address of api',
    );
    expect(t.repoint).not.toHaveBeenCalled();
  });

  it('a fork asks: the refusal names the address, and only that address is then accepted', async () => {
    const t = setup();
    const first = await repointRepo(t.d, 'r1', '/fork/api');
    expect(first).toMatchObject({ ok: false, fork: 'github.com/me/api' });
    expect(t.repoint).not.toHaveBeenCalled();
    // An answer for another address is refused again.
    expect(
      await repointRepo(t.d, 'r1', '/fork/api', {
        acceptFork: 'github.com/x/api',
      }),
    ).toMatchObject({ ok: false, fork: 'github.com/me/api' });
    expect(
      await repointRepo(t.d, 'r1', '/fork/api', {
        acceptFork: 'github.com/me/api',
      }),
    ).toEqual({ ok: true });
    expect(t.repoint).toHaveBeenCalledWith('r1', '/fork/api');
    expect(t.accept).toHaveBeenCalledWith('r1', 'github.com/me/api');
  });

  it('another repository (another name) is no fork: refused, and acceptFork does not help', async () => {
    const t = setup({ remotes: { ...remotes, '/web': 'github.com/acme/web' } });
    const r = await repointRepo(t.d, 'r1', '/web', {
      acceptFork: 'github.com/acme/web',
    });
    expect(r).toMatchObject({ ok: false });
    expect(r.ok === false && r.fork).toBeUndefined();
    expect(t.repoint).not.toHaveBeenCalled();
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
