import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { FetchItem } from '../../shared/projectFetch';
import type { ProjectReport } from '../../shared/projectReport';
import { writeRepositoryPage } from '../../shared/projectPages';
import { NO_WORK } from '../../shared/workAtRisk';
import type { Repo, Task } from '../../shared/types';
import { GitClient } from '../services/GitClient';
import { addOrigin, cleanupTempRepos, makeRepo } from '../test-helpers/gitRepo';
import {
  createProjectHandlers,
  type ProjectHandlerDeps,
} from './projectHandlers';

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true });
  cleanupTempRepos();
});

const page = (address: string, defaultBranch: string) =>
  writeRepositoryPage(
    'api',
    {
      address,
      role: 'work',
      defaultBranch,
      needs: [],
      callsRepository: [],
      dependsOnRepository: [],
      usesRepositoryAsReference: [],
      showsHowToUseRepository: [],
      settings: null,
    },
    { summary: 'The repository.', body: '', today: '2026-12-20' },
  );

/** A brain folder with repository pages. */
function brain(pages: Record<string, string>): string {
  const dir = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-projecthandlers-')),
  );
  scratch.push(dir);
  mkdirSync(path.join(dir, 'wiki'));
  for (const [name, text] of Object.entries(pages))
    writeFileSync(path.join(dir, 'wiki', name), text);
  return dir;
}

/** A keep that knows no repository: tests that do not keep pass it. */
const NO_KEEP: ProjectHandlerDeps['keep'] = {
  root: '/data',
  git: { run: async () => '' },
  repo: () => undefined,
  tasks: () => [],
  remoteUrl: async () => null,
  copySources: async () => [],
};

function setup(
  dir: string | null,
  keep: ProjectHandlerDeps['keep'] = NO_KEEP,
  localFiles?: ProjectHandlerDeps['localFiles'],
  ownRepositories?: ProjectHandlerDeps['ownRepositories'],
) {
  const asked: { connectionId: string; items: FetchItem[] }[] = [];
  const first: { connectionId: string; item: FetchItem }[] = [];
  const cancelled: string[][] = [];
  const kept: { connectionId: string; item: FetchItem; repoId: string }[] = [];
  const reported: [string, boolean | undefined][] = [];
  let keptNow: ProjectReport | null = null;
  const handlers = createProjectHandlers({
    keep,
    localFiles,
    ownRepositories,
    queue: {
      fetch: async (connectionId, items) => {
        asked.push({ connectionId, items });
      },
      firstCommit: async (connectionId, item) => {
        first.push({ connectionId, item });
      },
      keep: async (connectionId, item, repoId) => {
        kept.push({ connectionId, item, repoId });
      },
      cancel: (c, i) => {
        cancelled.push([c, i]);
      },
      states: () => ({}),
    },
    brainDirOf: () => dir,
    // The connection's project brain is `b-<connection>`; a named brain only when it is `b-<connection>` or `b2-a`.
    reportBrainOf: (connectionId, brainId) =>
      brainId === undefined
        ? `b-${connectionId}`
        : brainId === `b-${connectionId}` || brainId === 'b2-a'
          ? brainId
          : null,
    reports: {
      report: async (connectionId, o) => {
        reported.push([connectionId, o?.fresh]);
        return null;
      },
      kept: (connectionId) => {
        reported.push([connectionId, 'kept' as never]);
        return keptNow;
      },
      warm: (connectionId) => {
        reported.push([connectionId, 'warm' as never]);
      },
    },
  });
  return {
    handlers,
    asked,
    first,
    cancelled,
    kept,
    reported,
    keep: (r: ProjectReport | null) => (keptNow = r),
  };
}

describe('project:firstCommit', () => {
  const ADDRESS = 'https://github.com/acme/api.git';
  const IDENTITY = 'github.com/acme/api';

  it('takes the address and the branch from the page', async () => {
    const t = setup(brain({ 'shellie-repo-api.md': page(ADDRESS, 'develop') }));
    await t.handlers['project:firstCommit']('a', IDENTITY);
    expect(t.first).toEqual([
      {
        connectionId: 'a',
        item: {
          identity: IDENTITY,
          address: ADDRESS,
          defaultBranch: 'develop',
        },
      },
    ]);
    expect(t.asked).toEqual([]);
  });

  it('refuses a repository no page names', async () => {
    const t = setup(brain({}));
    await expect(
      t.handlers['project:firstCommit']('a', IDENTITY),
    ).rejects.toThrow('no page');
    expect(t.first).toEqual([]);
  });
});

describe('project:chooseLocalFile', () => {
  function choosing(o: { copy?: string[]; pick?: string | null } = {}) {
    const root = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-choose-')),
    );
    scratch.push(root);
    const clone = path.join(root, 'workspaces', 'shop', 'repos', 'api');
    mkdirSync(clone, { recursive: true });
    const chosen = path.join(root, 'mine.env');
    writeFileSync(chosen, 'SECRET=1');
    const asked: unknown[] = [];
    let changed = 0;
    const repo = {
      id: 'r1',
      name: 'api',
      path: clone,
      managed: true,
      keptFrom: '/code/api',
    } as Repo;
    const t = setup(null, NO_KEEP, {
      repo: (id) =>
        id === 'r1'
          ? repo
          : id === 'own'
            ? { ...repo, id, managed: false }
            : undefined,
      copy: async () => o.copy ?? ['.env'],
      pick: async (x) => {
        asked.push(x);
        return o.pick === undefined ? chosen : o.pick;
      },
      changed: () => {
        changed++;
      },
    });
    return {
      choose: t.handlers['project:chooseLocalFile'],
      keptOf: t.handlers['project:keptFiles'],
      kept: path.join(root, 'workspaces', 'shop', 'local', 'api', '.env'),
      asked,
      changed: () => changed,
    };
  }

  it('asks for the file in main and keeps it', async () => {
    const t = choosing();
    expect(await t.choose('r1', '.env', 'file')).toEqual({
      ok: true,
      links: 0,
    });
    expect(readFileSync(t.kept, 'utf8')).toBe('SECRET=1');
    expect(t.asked).toEqual([
      { kind: 'file', entry: '.env', name: 'api', from: '/code/api' },
    ]);
    expect(t.changed()).toBe(1);
  });

  it('replaces a kept one only when asked to, and lists what is kept', async () => {
    const t = choosing({ copy: ['.env', 'gone'] });
    expect(await t.keptOf('r1')).toEqual([]);
    mkdirSync(path.dirname(t.kept), { recursive: true });
    writeFileSync(t.kept, 'OLD');
    expect(await t.keptOf('r1')).toEqual([{ entry: '.env', folder: false }]);
    expect(await t.keptOf('gone')).toEqual([]);
    expect(await t.choose('r1', '.env', 'file')).toMatchObject({ ok: false });
    expect(await t.choose('r1', '.env', 'file', true)).toMatchObject({
      ok: true,
    });
    expect(readFileSync(t.kept, 'utf8')).toBe('SECRET=1');
    expect(t.changed()).toBe(1);
  });

  it('cancelled: nothing happens', async () => {
    const t = choosing({ pick: null });
    expect(await t.choose('r1', '.env', 'folder')).toBeNull();
    expect(existsSync(t.kept)).toBe(false);
    expect(t.changed()).toBe(0);
  });

  it('asks nothing for an entry the repository does not copy or that leaves it, or an own folder', async () => {
    const t = choosing({ copy: ['.env', '../x'] });
    for (const [id, entry] of [
      ['r1', 'other'],
      ['r1', '../x'],
      ['own', '.env'],
      ['gone', '.env'],
    ])
      expect(await t.choose(id, entry, 'file')).toMatchObject({ ok: false });
    expect(t.asked).toEqual([]);
    expect(t.changed()).toBe(0);
  });
});

describe('project handlers', () => {
  it('asks the reports for a connection’s report, fresh when the person asks again', async () => {
    const t = setup(null);
    await t.handlers['project:report']('a');
    await t.handlers['project:report']('a', { fresh: true });
    expect(t.reported).toEqual([
      ['b-a', undefined],
      ['b-a', true],
    ]);
    await expect(t.handlers['project:report']('')).rejects.toThrow();
    await expect(
      t.handlers['project:report']('a', { fresh: 'yes' } as never),
    ).rejects.toThrow();
  });

  it('reads only the kept report when asked for it and never waits; the reports start a build when none or an old one is kept', async () => {
    const t = setup(null);
    await t.handlers['project:report']('a', { kept: true });
    // It answers what is kept at once; `warm` starts one background build when none is kept or it is old.
    expect(t.reported).toEqual([
      ['b-a', 'kept'],
      ['b-a', 'warm'],
    ]);
  });

  it('asks for the brain the window names, only when it is one of the connection', async () => {
    const t = setup(null);
    await t.handlers['project:report']('a', { brainId: 'b2-a' });
    expect(t.reported).toEqual([['b2-a', undefined]]);
    t.reported.length = 0;
    expect(
      await t.handlers['project:report']('a', { brainId: 'b-other' }),
    ).toBeNull();
    expect(
      await t.handlers['project:report']('a', {
        brainId: 'b-other',
        kept: true,
      }),
    ).toBeNull();
    expect(t.reported).toEqual([]);
  });

  it('fetches by identity with the address and branch of the brain’s page', async () => {
    const t = setup(
      brain({
        'shellie-repo-api.md': page('https://github.com/acme/api.git', 'main'),
      }),
    );
    await t.handlers['project:fetch']('a', ['github.com/acme/api']);
    expect(t.asked).toEqual([
      {
        connectionId: 'a',
        items: [
          {
            identity: 'github.com/acme/api',
            address: 'https://github.com/acme/api.git',
            defaultBranch: 'main',
          },
        ],
      },
    ]);
  });

  it('refuses an identity no page names, and a project without a brain, asking nothing', async () => {
    const t = setup(
      brain({
        'shellie-repo-api.md': page('https://github.com/acme/api.git', 'main'),
      }),
    );
    await expect(
      t.handlers['project:fetch']('a', [
        'github.com/acme/api',
        'github.com/evil/thing',
      ]),
    ).rejects.toThrow('has no page');
    const none = setup(null);
    await expect(
      none.handlers['project:fetch']('a', ['github.com/acme/api']),
    ).rejects.toThrow('no brain');
    expect([...t.asked, ...none.asked]).toEqual([]);
  });

  it('fetches each repository the project started with, without a brain or a page, and it asks first with a page too', async () => {
    const own = {
      identity: 'github.com/acme/api',
      address: 'https://github.com/acme/api.git',
      defaultBranch: '',
      asksFirst: true,
    };
    const web = {
      ...own,
      identity: 'github.com/acme/web',
      address: 'https://github.com/acme/web.git',
    };
    const none = setup(null, NO_KEEP, undefined, () => [own, web]);
    await none.handlers['project:fetch']('a', [own.identity, web.identity]);
    expect(none.asked).toEqual([{ connectionId: 'a', items: [own, web] }]);
    await expect(
      none.handlers['project:fetch']('a', ['github.com/acme/other']),
    ).rejects.toThrow('no brain');

    const paged = setup(
      brain({
        'shellie-repo-api.md': page('https://github.com/acme/api.git', 'dev'),
      }),
      NO_KEEP,
      undefined,
      () => [own, web],
    );
    await paged.handlers['project:fetch']('a', ['github.com/acme/api']);
    expect(paged.asked[0].items).toEqual([{ ...own, defaultBranch: 'dev' }]);
    await expect(
      paged.handlers['project:fetch']('a', ['github.com/acme/other']),
    ).rejects.toThrow('has no page');
  });

  it('refuses input that is not what the channels take', async () => {
    const t = setup(brain({}));
    await expect(
      t.handlers['project:fetch'](
        'a',
        Array.from({ length: 201 }, (_, i) => `github.com/acme/r${i}`),
      ),
    ).rejects.toThrow();
    await expect(
      t.handlers['project:fetch']('', ['github.com/acme/api']),
    ).rejects.toThrow();
    await expect(
      t.handlers['project:fetchCancel']('a', 'x'.repeat(501)),
    ).rejects.toThrow();
    expect(t.asked).toEqual([]);
    expect(t.cancelled).toEqual([]);
  });

  describe('Let Shellie keep it', () => {
    const pages = () =>
      brain({
        'shellie-repo-api.md': page('https://github.com/acme/api.git', 'main'),
      });
    function keepDeps(
      over: {
        repo?: Partial<Repo>;
        tasks?: Task[];
        address?: string;
        dreams?: string;
        busy?: string;
      } = {},
    ) {
      const folder = makeRepo('api');
      addOrigin(folder);
      const root = path.dirname(path.dirname(folder));
      const repo = {
        id: 'r1',
        name: 'api',
        path: folder,
        connectionId: 'a',
        managed: false,
        ...over.repo,
      } as Repo;
      const deps: ProjectHandlerDeps['keep'] = {
        root,
        git: new GitClient(),
        repo: (id) => (id === repo.id ? repo : undefined),
        tasks: () => over.tasks ?? [],
        remoteUrl: async () =>
          over.address ?? 'https://github.com/acme/api.git',
        dreams: () => over.dreams ?? null,
        busy: () => over.busy ?? null,
        copySources: async () => [],
      };
      return { deps, folder, root };
    }

    it('says what Shellie’s copy will not have, never a path, then asks the queue with the page’s facts', async () => {
      const k = keepDeps();
      writeFileSync(path.join(k.folder, 'new.txt'), 'x');
      const t = setup(pages(), k.deps);
      const check = await t.handlers['project:keepCheck']('a', 'r1');
      expect(check).toMatchObject({
        refusal: null,
        work: { ...NO_WORK, uncommitted: 1 },
      });
      expect(JSON.stringify(check)).not.toContain(k.folder);
      // Without the question's token: refused.
      await expect(
        t.handlers['project:keep']('a', 'r1', 'other'),
      ).rejects.toThrow(/did not show/);
      await t.handlers['project:keep']('a', 'r1', check.seen);
      expect(t.kept).toEqual([
        {
          connectionId: 'a',
          repoId: 'r1',
          item: {
            identity: 'github.com/acme/api',
            address: 'https://github.com/acme/api.git',
            defaultBranch: 'main',
          },
        },
      ]);
    });

    it('refuses Shellie’s copy, an open task, another project, a folder no page names, and asks nothing', async () => {
      const cases: [Parameters<typeof keepDeps>[0], RegExp][] = [
        [{ repo: { managed: true } }, /already Shellie/],
        [
          {
            tasks: [
              { id: 't', repoId: 'r1', status: 'ready' } as unknown as Task,
            ],
          },
          /1 open task/,
        ],
        // A task of another repository with this one as its second workspace.
        [
          {
            tasks: [
              {
                id: 't',
                repoId: 'other',
                status: 'ready',
                homeDropped: false,
                extraWorkspaces: [
                  {
                    id: 'w2',
                    repoId: 'r1',
                    worktreePath: '/w2',
                    dropped: false,
                  },
                ],
              } as unknown as Task,
            ],
          },
          /1 open task/,
        ],
        [{ repo: { connectionId: 'b' } }, /another project/],
        [{ address: 'https://github.com/acme/other.git' }, /no page/],
        [
          { dreams: 'api has a dream whose branch is in its folder.' },
          /dream whose branch/,
        ],
        [{ busy: 'A bot is running for this project.' }, /bot is running/],
        [{ repo: { removing: { since: 'x', error: '' } } }, /being removed/],
      ];
      for (const [over, refusal] of cases) {
        const k = keepDeps(over);
        const t = setup(pages(), k.deps);
        expect(
          (await t.handlers['project:keepCheck']('a', 'r1')).refusal,
        ).toMatch(refusal);
        await expect(
          t.handlers['project:keep']('a', 'r1', 'x'),
        ).rejects.toThrow(refusal);
        expect(t.kept).toEqual([]);
      }
    });

    it('refuses a confirm when the folder holds more than the question showed', async () => {
      const k = keepDeps();
      const t = setup(pages(), k.deps);
      const check = await t.handlers['project:keepCheck']('a', 'r1');
      writeFileSync(path.join(k.folder, 'later.txt'), 'x');
      await expect(
        t.handlers['project:keep']('a', 'r1', check.seen),
      ).rejects.toThrow(/more work/);
      expect(t.kept).toEqual([]);
    });

    it('refuses a folder inside Shellie’s workspaces folder', async () => {
      const k = keepDeps();
      const t = setup(pages(), {
        ...k.deps!,
        root: path.join(k.folder, '..', '..'),
        repo: () =>
          ({
            id: 'r1',
            name: 'api',
            connectionId: 'a',
            managed: false,
            path: path.join(
              k.folder,
              '..',
              '..',
              'workspaces',
              'p',
              'repos',
              'api',
            ),
          }) as Repo,
      });
      await expect(t.handlers['project:keep']('a', 'r1', 'x')).rejects.toThrow(
        /workspaces/,
      );
    });
  });
});
