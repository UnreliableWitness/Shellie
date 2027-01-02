import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TASK_NAMES } from '../../shared/taskNames';
import type { CreateTaskInput } from '../../shared/types';
import { harness } from '../ipc/handlersHarness';
import { worktreeRoot } from '../paths';

/** A harness, and a create of a blank task that Shellie named. */
async function setup() {
  const hx = await harness();
  const made: string[] = [];
  const create = async (name: string, over: Partial<CreateTaskInput> = {}) => {
    const t = await hx.h['tasks:create'](
      hx.input({
        workItem: null,
        name,
        branch: `feature/${name}`,
        openShell: false,
        proposed: { branch: true },
        ...over,
      }),
    );
    made.push(t.id);
    return t;
  };
  /** Only these branches exist, here or on origin. */
  const branches = (here: string[], onOrigin: string[] = []) => {
    vi.spyOn(hx.services.git, 'branchExists').mockImplementation(
      async (_cwd, b) => here.includes(b),
    );
    vi.spyOn(hx.services.git, 'commitExists').mockImplementation(
      async (_cwd, ref) =>
        onOrigin.some((b) => ref === `refs/remotes/origin/${b}`),
    );
  };
  return { hx, create, branches };
}

const allBut = (name: string) => TASK_NAMES.filter((n) => n !== name);

describe('tasks:proposeName', () => {
  it('skips names of tasks, also of done ones', async () => {
    const { hx, create, branches } = await setup();
    branches([]);
    const one = await create('yak-shave');
    await hx.store.update((s) => {
      s.tasks = allBut('heisenbug').map((name) => ({
        ...one,
        id: name,
        name,
        slug: name,
        status: 'done',
      }));
    });
    expect(await hx.h['tasks:proposeName'](hx.added.id)).toBe('heisenbug');
    expect(await hx.h['tasks:proposeName'](null)).toBe('heisenbug');
  });

  it('skips a name whose branch exists here or on origin', async () => {
    const { hx, branches } = await setup();
    const names = allBut('heisenbug').map((n) => `feature/${n}`);
    branches(names.slice(0, 60), names.slice(60));
    expect(await hx.h['tasks:proposeName'](hx.added.id)).toBe('heisenbug');
  });
});

describe('a blank task that Shellie named', () => {
  it('gets the name that was shown', async () => {
    const { create, branches } = await setup();
    branches([]);
    expect(await create('yak-shave')).toMatchObject({
      name: 'yak-shave',
      slug: 'yak-shave',
      branch: 'feature/yak-shave',
      workItem: null,
    });
  });

  it.each([
    ['here', ['feature/yak-shave'], []],
    ['on origin', [], ['feature/yak-shave']],
  ])(
    'gets another when its branch exists %s by now',
    async (_w, here, origin) => {
      const { create, branches } = await setup();
      branches(here, origin);
      const t = await create('yak-shave');
      expect(t.name).not.toBe('yak-shave');
      expect(t).toMatchObject({ slug: t.name, branch: `feature/${t.name}` });
      expect(t.worktreePath).toContain(t.name);
    },
  );

  it('gets another when its folder was left behind', async () => {
    const { hx, create, branches } = await setup();
    branches([]);
    const repo = hx.store.state.repos.find((r) => r.id === hx.added.id)!;
    mkdirSync(path.join(worktreeRoot(repo.path), 'yak-shave'), {
      recursive: true,
    });
    expect((await create('yak-shave')).name).not.toBe('yak-shave');
  });

  it('keeps a branch the person typed, with another name', async () => {
    const { hx, create, branches } = await setup();
    branches([]);
    await create('yak-shave');
    const t = await create('yak-shave', {
      branch: 'spike/mine',
      proposed: { branch: false },
    });
    expect(t.name).not.toBe('yak-shave');
    expect(t.branch).toBe('spike/mine');
    expect(hx.store.state.tasks).toHaveLength(2);
  });

  it('two at once with the same name are both made', async () => {
    const { create, branches } = await setup();
    branches([]);
    const [a, b] = await Promise.all([
      create('yak-shave'),
      create('yak-shave'),
    ]);
    expect(a.name).not.toBe(b.name);
    expect(a.branch).not.toBe(b.branch);
  });

  it('never changes the fixed part of the branch', async () => {
    const { hx, create, branches } = await setup();
    await hx.h['repos:setOverride'](hx.added.id, 'branch', 'dark-mode/{slug}');
    branches(['dark-mode/dark-mode']);
    const t = await create('dark-mode', { branch: 'dark-mode/dark-mode' });
    expect(t.name).not.toBe('dark-mode');
    expect(t.branch).toBe(`dark-mode/${t.name}`);
  });

  it('works without a repository', async () => {
    const { create } = await setup();
    const over = { repoId: null, connectionId: null, branch: '', baseRef: '' };
    const [a, b] = [
      await create('yak-shave', over),
      await create('yak-shave', over),
    ];
    expect(a.name).toBe('yak-shave');
    expect(b.name).not.toBe('yak-shave');
  });

  it('two at once without a repository get different names', async () => {
    const { create } = await setup();
    const over = { repoId: null, connectionId: null, branch: '', baseRef: '' };
    const [a, b] = await Promise.all([
      create('yak-shave', over),
      create('yak-shave', over),
    ]);
    expect(a.name).not.toBe(b.name);
  });

  it('says that the branch exists when it does not follow the name', async () => {
    const { hx, create, branches } = await setup();
    await hx.h['repos:setOverride'](hx.added.id, 'branch', 'work/{type}');
    branches(['work/feature']);
    // Proposing one ends too.
    expect(TASK_NAMES).toContain(await hx.h['tasks:proposeName'](hx.added.id));
    await expect(
      create('yak-shave', { branch: 'work/feature' }),
    ).rejects.toThrow(/already exists/);
  });
});

it('a name the person gave is still refused when it is taken or empty', async () => {
  const { create, branches } = await setup();
  branches(['feature/yak-shave']);
  await expect(create('yak-shave', { proposed: undefined })).rejects.toThrow(
    /already exists/,
  );
  await expect(
    create('', { proposed: undefined, branch: 'feature/x' }),
  ).rejects.toThrow(/Give the task a name/);
});
