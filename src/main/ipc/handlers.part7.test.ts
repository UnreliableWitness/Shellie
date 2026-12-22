// handlers tests, part 7: `shellie use` (project step 3, task folders).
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
import { describe, expect, it } from 'vitest';
import { writeRepositoryPage } from '../../shared/projectPages';
import type { CreateTaskInput, Repo } from '../../shared/types';
import type { RunBackend } from '../secrets/RunHub';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { addOrigin, commitFile, git, makeRepo } from '../test-helpers/gitRepo';
import { sleepCmd, testPlatform, writeLineCmd } from '../test-helpers/shell';
import { GitClient } from '../services/GitClient';
import { loadEffectiveConfig } from '../services/effectiveConfig';
import { SetupRunner } from '../services/SetupRunner';
import type { Services } from './handlers';
import { UseFailed, UseRefused } from '../workspaces/useRepository';
import { TrackerRegistry } from '../trackers/TrackerRegistry';
import { NO_WIKI_CLONES } from '../test-helpers/trackerParts';
import {
  brainServices,
  harness,
  realGit,
  routeHealthyOrg,
  telemetryEvents,
  realGitFor,
} from './handlersHarness';

// real git: a clone Shellie keeps is cloned with git
realGitFor('handlers: the local files of a clone Shellie keeps');

const page = (address: string, role: 'work' | 'reference' | 'sample') =>
  writeRepositoryPage(
    'x',
    {
      address,
      role,
      defaultBranch: 'main',
      needs: [],
      callsRepository: [],
      dependsOnRepository: [],
      usesRepositoryAsReference: [],
      showsHowToUseRepository: [],
      settings: null,
    },
    { summary: 'A repository.', body: '', today: '2026-12-21' },
  );

/**
 * A data folder with project `workspaces/shellie` for connection Shellie, its brain, the harness's repo `webshop` and
 * a second repository `api` (with origin, a page saying `work`, a `.env` to copy and a setup command), both linked.
 */
async function useSetup(
  o: {
    repoConnection?: boolean;
    /** A GitHub project (board "Shellie board", offline) in place of the Azure DevOps one. */
    github?: boolean;
    /** Awaited once a used worktree is stored, before its copies: a use that is running. */
    afterWorktree?: () => Promise<void>;
  } = {},
) {
  // The real path: a scan reads the worktrees' real paths (macOS's /var is a link to /private/var).
  const root = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-root-')),
  );
  const b = await brainServices();
  let backend: RunBackend | null = null;
  const runs: NonNullable<Services['runs']> = {
    attach: (x) => {
      backend = x;
    },
    names: async () => ({ names: [], refusal: null, fromPage: false }),
    data: () => {},
    exit: () => {},
    tabGone: () => {},
    pendingRuns: () => [],
    approve: () => {},
  };
  const tel = telemetryEvents();
  const hx = await harness(fakeCrypto(), {
    dataRoot: root,
    brain: b.brain,
    runs,
    telemetry: tel.telemetry,
    ...(o.afterWorktree
      ? {
          runner: new (class extends SetupRunner {
            override run(...[plan, hooks]: Parameters<SetupRunner['run']>) {
              return super.run(plan, {
                ...hooks,
                onNewWorktree: async (id, sha) => {
                  await hooks.onNewWorktree?.(id, sha);
                  await o.afterWorktree!();
                },
              });
            }
          })(new GitClient(), testPlatform()),
        }
      : {}),
    projectFolder: async () => {
      const folder = path.join(root, 'workspaces', 'shellie');
      mkdirSync(folder, { recursive: true });
      return folder;
    },
    projectFolderPath: async () => path.join(root, 'workspaces', 'shellie'),
  });
  routeHealthyOrg(hx.server);
  if (o.github)
    hx.services.trackers = new TrackerRegistry(
      hx.connections,
      async () =>
        new Response('{"message":"Not Found"}', {
          status: 404,
        }),
      async () => ['webshop'],
      NO_WIKI_CLONES,
    );
  const c = o.github
    ? await hx.connections.save({
        provider: 'github',
        organizationUrl: 'https://github.com/acme',
        project: '',
        pat: 'gh-token',
        github: {
          owner: 'acme',
          ownerKind: 'organization',
          board: {
            number: 3,
            id: 'PVT_1',
            title: 'Shellie board',
            statusFieldId: null,
            iterationFieldId: null,
          },
        },
      })
    : await hx.h['connections:save']({
        organizationUrl: `${hx.server.url}/unreliablewitness`,
        project: 'Shellie',
        pat: 'p',
      });
  const api = makeRepo('api');
  addOrigin(api);
  writeFileSync(path.join(api, '.env'), 'API=1');
  commitFile(
    api,
    '.shellie.yml',
    `copy: [.env]\nsetup:\n  - "${writeLineCmd('set up', 'built.txt').replaceAll('"', '\\"')}"\n`,
  );
  git(api, 'push', '-q', 'origin', 'main');
  const apiRepo: Repo = await hx.h['repos:add'](api);
  const docs = makeRepo('docs');
  git(docs, 'remote', 'add', 'origin', 'https://github.com/acme/docs.git');
  const docsRepo: Repo = await hx.h['repos:add'](docs);
  if (o.repoConnection !== false)
    for (const id of [hx.added.id, apiRepo.id, docsRepo.id]) {
      await hx.h['repos:setConnection'](id, c.id);
      await hx.services.repos.setWorkItemOnStart(id, {
        moveToInProgress: false,
        assignToMe: false,
        stateOverrides: {},
      });
    }
  const brain = await b.add({ connectionId: c.id, project: c.project });
  mkdirSync(path.join(brain.path, 'wiki'), { recursive: true });
  writeFileSync(
    path.join(brain.path, 'wiki', 'shellie-repo-acme-docs.md'),
    page('https://github.com/acme/docs', 'reference'),
  );
  writeFileSync(
    path.join(brain.path, 'wiki', 'shellie-repo-acme-web.md'),
    page('https://github.com/acme/web', 'work'),
  );
  const create = async (over: Partial<CreateTaskInput> = {}) => {
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ openShell: false, ...over }),
    );
    expect((await done).ok).toBe(true);
    return t;
  };
  const use = (taskId: string, asked: string) => {
    const lines: string[] = [];
    const run = backend!.useRepository!(taskId, asked, (l) => lines.push(l));
    return { run, lines };
  };
  const task = (id: string) => hx.store.state.tasks.find((t) => t.id === id)!;
  return {
    hx,
    c,
    api,
    apiRepo,
    docs,
    docsRepo,
    create,
    use,
    task,
    tel,
    root,
  };
}

describe('handlers: shellie use', () => {
  it('makes the worktree in the task folder on the task branch from the default branch, stores it as used, copies and opens its setup tab', async () => {
    // real git: clones the repository with git
    realGit();
    const { hx, api, apiRepo, create, task, tel } = await useSetup();
    const t = await create();
    // origin is ahead of the local main: the base is origin's.
    const other = path.join(path.dirname(api), 'other');
    git(
      path.dirname(api),
      'clone',
      '-q',
      path.join(path.dirname(api), 'origin.git'),
      'other',
    );
    git(other, 'config', 'user.email', 'tests@shellie.local');
    git(other, 'config', 'user.name', 'Shellie tests');
    commitFile(other, 'later.txt', 'l\n');
    git(other, 'push', '-q', 'origin', 'main');

    const r = await hx.h['tasks:useRepository'](t.id, apiRepo.id);
    const wt = path.join(t.taskFolder!, 'api');
    expect(r).toEqual({ path: wt, already: false, setupTab: 'setup · api' });
    expect(git(wt, 'branch', '--show-current').trim()).toBe(t.branch);
    expect(existsSync(path.join(wt, 'later.txt'))).toBe(true);
    expect(readFileSync(path.join(wt, '.env'), 'utf8')).toBe('API=1');
    const now = task(t.id);
    expect(now.status).toBe('ready');
    expect(now.extraWorkspaces).toEqual([
      expect.objectContaining({
        repoId: apiRepo.id,
        branch: t.branch,
        worktreePath: wt,
        baseRef: 'origin/main',
        source: 'use',
        baseSha: git(wt, 'rev-parse', 'HEAD~0').trim(),
      }),
    ]);
    const tab = now.terminals.find((d) => d.label === 'setup · api');
    expect(tab).toMatchObject({
      kind: 'run',
      workspaceId: now.extraWorkspaces[0].id,
      setupCommands: [expect.any(String)],
    });
    await expect
      .poll(() => existsSync(path.join(wt, 'built.txt')), { timeout: 10_000 })
      .toBe(true);
    // The brief names the new workspace.
    const md = readFileSync(
      path.join(t.taskFolder!, '.shellie', 'task.md'),
      'utf8',
    );
    expect(md).toContain(`worktree \`${wt}\``);
    expect(md).toContain('48231');
    expect(tel.named('task.useRepository')).toEqual([
      ['task.useRepository', { outcome: 'made', via: 'button' }, undefined],
    ]);
    await hx.terminals.killAllForTask(t.id);
  });

  it('answers a second use of the same repository at the same time with already, and makes one workspace', async () => {
    const { hx, create, task, use } = await useSetup();
    const t = await create();
    const a = use(t.id, 'api');
    const b = use(t.id, 'API');
    const [ra, rb] = await Promise.all([a.run, b.run]);
    expect([ra.already, rb.already].sort()).toEqual([false, true]);
    expect(ra.path).toBe(rb.path);
    expect(task(t.id).extraWorkspaces).toHaveLength(1);
    // Progress went to the caller.
    expect(a.lines.join('\n')).toContain('git worktree add');
    expect(a.lines).toContain('$ git fetch origin main');
    // A later scan does not join it a second time.
    await hx.h['tasks:scanWorkspaces'](t.id);
    expect(task(t.id).extraWorkspaces).toHaveLength(1);
    expect(task(t.id).extraWorkspaces[0].source).toBe('use');
    await hx.terminals.killAllForTask(t.id);
  });

  it('answers the home repository with its worktree, already', async () => {
    const { create, use } = await useSetup();
    const t = await create();
    expect(await use(t.id, 'webshop').run).toEqual({
      path: t.worktreePath,
      already: true,
    });
  });

  it('refuses a reference repository, one not on this computer and one not in the project, with one sentence', async () => {
    const { create, use, docs, task } = await useSetup();
    const t = await create();
    await expect(use(t.id, 'docs').run).rejects.toThrow(
      `docs is a reference repository: read it at ${docs}, do not change it.`,
    );
    await expect(use(t.id, 'web').run).rejects.toThrow(
      'web is not on this computer. Fetch it in the Project view.',
    );
    await expect(use(t.id, '../api').run).rejects.toThrow(
      '../api is not a repository of this project. Repositories: api, docs, web, webshop.',
    );
    expect(task(t.id).extraWorkspaces).toEqual([]);
  });

  it("finds a GitHub task's brain by its connection, not by the issue's repository, and refuses a reference repository", async () => {
    const { hx, c, docsRepo, create, use } = await useSetup({ github: true });
    const t = await create({
      connectionId: c.id,
      workItem: {
        id: '4',
        type: 'Issue',
        title: 'Login fails',
        url: null,
        project: 'webshop',
      },
      branch: 'feature/4-login-fails',
    });
    expect(t.taskFolder).not.toBeNull();
    const rows = await hx.h['tasks:projectRepositories'](t.id);
    expect(rows.find((r) => r.name === 'docs')).toMatchObject({
      repoId: docsRepo.id,
      role: 'reference',
    });
    expect(rows.find((r) => r.name === 'web')).toMatchObject({ role: 'work' });
    await expect(use(t.id, 'docs').run).rejects.toThrow(
      'docs is a reference repository',
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it("puts a GitHub task's work item on the reading list of its connection's brain, not keyed by the issue's repository", async () => {
    const { hx, c, create } = await useSetup({ github: true });
    const brain = hx.services
      .brain!.store.list()
      .find((x) => x.connectionId === c.id)!;
    mkdirSync(path.join(brain.path, 'reads'), { recursive: true });
    writeFileSync(
      path.join(brain.path, 'reads', 'login.md'),
      '---\ntitle: Why login fails\nsummary: Login and its failures.\nwritten: 2026-11-09\n---\n\n# Why login fails\n\nLogin fails.\n',
    );
    const t = await create({
      connectionId: c.id,
      workItem: {
        id: '4',
        type: 'Issue',
        title: 'Login fails',
        url: null,
        project: 'webshop',
      },
      branch: 'feature/4-login-fails',
    });
    const list = await hx.h['reading:get']();
    expect(list.map((r) => r.brainId)).toEqual([brain.id]);
    expect(list[0].reads.map((r) => r.work?.map((w) => w.title))).toEqual([
      ['Login fails'],
    ]);
    await hx.terminals.killAllForTask(t.id);
  });

  it('refuses a task made before task folders, and one with no project', async () => {
    const { hx, c, create, use } = await useSetup({ repoConnection: false });
    const t = await create();
    expect(t.taskFolder).toBeNull();
    await expect(use(t.id, 'api').run).rejects.toThrow(
      'This task has no project, so it cannot use other repositories.',
    );
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    await hx.store.update((st) => {
      st.tasks[0].connectionId = c.id;
    });
    await expect(use(t.id, 'api').run).rejects.toThrow(
      'This task was made before task folders. Add the worktree as its brief says.',
    );
  });

  it('finishes a use that stopped after its worktree was made when it is asked again', async () => {
    // The first use stops right after its worktree is stored, as a failing copy or clone would.
    let failOnce = true;
    const { hx, create, task, use } = await useSetup({
      afterWorktree: async () => {
        if (!failOnce) return;
        failOnce = false;
        throw new Error('the disk is full');
      },
    });
    const t = await create();
    const first = use(t.id, 'api');
    const wt = path.join(t.taskFolder!, 'api');
    await expect(first.run).rejects.toThrow(
      `The worktree of api is at ${wt}, but Create api worktree failed: the disk is full. Run shellie use api again to finish it.`,
    );
    expect(existsSync(path.join(wt, '.env'))).toBe(false);
    expect(task(t.id).extraWorkspaces).toEqual([
      expect.objectContaining({ worktreePath: wt, useIncomplete: true }),
    ]);
    const md = path.join(t.taskFolder!, '.shellie', 'task.md');
    expect(readFileSync(md, 'utf8')).not.toContain(wt);
    const again = use(t.id, 'api');
    expect(await again.run).toEqual({
      path: wt,
      already: false,
      setupTab: 'setup · api',
    });
    expect(again.lines.at(-1)).toBe(
      "api's setup runs in the tab setup · api. Wait for it to end before you build or test there.",
    );
    expect(readFileSync(path.join(wt, '.env'), 'utf8')).toBe('API=1');
    expect(task(t.id).extraWorkspaces).toHaveLength(1);
    expect(task(t.id).extraWorkspaces[0].useIncomplete).toBeUndefined();
    expect(
      task(t.id).terminals.filter((d) => d.label === 'setup · api'),
    ).toHaveLength(1);
    expect(readFileSync(md, 'utf8')).toContain(`worktree \`${wt}\``);
    expect(await use(t.id, 'api').run).toEqual({ path: wt, already: true });
    await hx.terminals.killAllForTask(t.id);
  });

  it('holds no claim while it runs: a tab opens, Finish is refused', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let reached!: () => void;
    const atGate = new Promise<void>((r) => (reached = r));
    const { hx, create, use } = await useSetup({
      afterWorktree: async () => {
        reached();
        await gate;
      },
    });
    const t = await create();
    const running = use(t.id, 'api');
    await atGate;
    const def = await hx.h['terminals:open'](t.id, {
      kind: 'run',
      label: 'dev',
      command: sleepCmd(30),
    });
    expect(def.id).toBeTruthy();
    await expect(
      hx.h['tasks:finish'](t.id, {
        closeTerminals: true,
        removeWorktree: true,
        deleteBranch: true,
      }),
    ).rejects.toThrow(
      'A repository is being added to this task. Try again when it is done.',
    );
    await expect(hx.h['tasks:discard'](t.id, true)).rejects.toThrow(
      'A repository is being added to this task.',
    );
    const stored = hx.store.state.tasks[0].extraWorkspaces[0];
    await expect(
      hx.h['tasks:removeWorkspace'](t.id, stored.id),
    ).rejects.toThrow('A repository is being added to this task.');
    await expect(
      hx.h['tasks:addWorkspace'](t.id, makeRepo('other')),
    ).rejects.toThrow('A repository is being added to this task.');
    release();
    expect((await running.run).already).toBe(false);
    await hx.terminals.killAllForTask(t.id);
  });

  it("makes a task for a work item with no repository in the task folder of the item's connection, with the item stored", async () => {
    const { hx, c, task, root } = await useSetup();
    const item = {
      id: '48231',
      type: 'User Story',
      title: 'Show estimated delivery date',
      url: null,
      project: 'Shellie',
    };
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({
        repoId: null,
        connectionId: c.id,
        name: '',
        workItem: item,
        branch: '',
        baseRef: '',
        copy: false,
        openShell: false,
      }),
    );
    expect((await done).ok).toBe(true);
    const tasks = path.join(root, 'workspaces', 'shellie', 'tasks');
    expect(path.dirname(t.taskFolder!)).toBe(tasks);
    expect(path.basename(t.taskFolder!)).toMatch(/^48231-/);
    expect(task(t.id)).toMatchObject({
      repoId: null,
      connectionId: c.id,
      workItem: item,
      worktreePath: t.taskFolder,
    });
    expect(existsSync(path.join(t.taskFolder!, '.shellie', 'task.md'))).toBe(
      true,
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it('makes the first used repository the home of a task without one, and Finish removes it and the task folder', async () => {
    const { hx, c, apiRepo, task, use } = await useSetup();
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({
        repoId: null,
        connectionId: c.id,
        name: 'Ask the brain',
        workItem: null,
        branch: '',
        baseRef: '',
        copy: false,
        openShell: false,
      }),
    );
    expect((await done).ok).toBe(true);
    expect(t.taskFolder).not.toBeNull();
    const r = await use(t.id, 'api').run;
    const wt = path.join(t.taskFolder!, 'api');
    expect(r.path).toBe(wt);
    const home = task(t.id);
    expect(home).toMatchObject({
      repoId: apiRepo.id,
      branch: 'feature/ask-the-brain',
      baseRef: 'origin/main',
      worktreePath: wt,
      extraWorkspaces: [],
      status: 'ready',
    });
    expect(home.homeUseIncomplete).toBeUndefined();
    expect(home.baseSha).toBe(git(wt, 'rev-parse', 'HEAD').trim());
    expect(git(wt, 'branch', '--show-current').trim()).toBe(
      'feature/ask-the-brain',
    );
    expect(readFileSync(path.join(wt, '.env'), 'utf8')).toBe('API=1');
    expect(
      home.terminals.find((d) => d.label === 'setup · api')?.workspaceId,
    ).toBeUndefined();
    // The brief is the repository task's now.
    const md = readFileSync(
      path.join(t.taskFolder!, '.shellie', 'task.md'),
      'utf8',
    );
    expect(md).toContain('- Branch: `feature/ask-the-brain`');
    expect(md).toContain(`- Worktree: \`${wt}\``);
    expect(md).not.toContain('(no repo)');
    // Asked again, it is the home.
    expect(await use(t.id, 'api').run).toEqual({ path: wt, already: true });
    await hx.terminals.killAllForTask(t.id);
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: true,
      confirmDiscardUnsaved: true,
    });
    expect(task(t.id).status).toBe('done');
    expect(existsSync(wt)).toBe(false);
    expect(existsSync(t.taskFolder!)).toBe(false);
  });

  it("never gives a done task's folder to a new task, and Reopen refuses when another task uses its folder", async () => {
    const { hx, create, task } = await useSetup();
    const t1 = await create();
    await hx.terminals.killAllForTask(t1.id);
    await hx.h['tasks:finish'](t1.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: false,
      confirmDiscardUnsaved: true,
    });
    expect(task(t1.id).status).toBe('done');
    expect(existsSync(t1.taskFolder!)).toBe(false);
    // Same work item, so the same slug: the done task's folder name is still taken.
    const t2 = await create({ branch: 'feature/48231-again' });
    expect(t2.taskFolder).not.toBe(t1.taskFolder);
    await hx.terminals.killAllForTask(t2.id);
    // A store from before this fix: the open task has the done task's folder.
    await hx.store.update((st) => {
      st.tasks.find((t) => t.id === t2.id)!.taskFolder = t1.taskFolder;
    });
    await expect(hx.h['tasks:reopen'](t1.id)).rejects.toThrow(
      "Another task uses this task's folder now.",
    );
    expect(task(t1.id).status).toBe('done');
  });

  it('makes an unfinished workspace removed from the task again in its own folder', async () => {
    let failOnce = true;
    const { hx, api, create, task, use } = await useSetup({
      afterWorktree: async () => {
        if (!failOnce) return;
        failOnce = false;
        throw new Error('stopped');
      },
    });
    const t = await create();
    const wt = path.join(t.taskFolder!, 'api');
    const failed = use(t.id, 'api').run;
    await expect(failed).rejects.toThrow('again to finish it');
    await expect(failed).rejects.toBeInstanceOf(UseFailed);
    const w = task(t.id).extraWorkspaces[0];
    await hx.h['tasks:removeWorkspace'](t.id, w.id);
    // Its worktree is still there: the use finishes it in the same folder.
    expect((await use(t.id, 'api').run).path).toBe(wt);
    expect(task(t.id).extraWorkspaces).toEqual([
      expect.objectContaining({ worktreePath: wt, source: 'use' }),
    ]);
    expect(task(t.id).extraWorkspaces[0].useIncomplete).toBeUndefined();
    expect(task(t.id).detachedPaths).toEqual([]);
    expect(readFileSync(path.join(wt, '.env'), 'utf8')).toBe('API=1');
    expect(existsSync(path.join(t.taskFolder!, 'api-2'))).toBe(false);
    // Removed again and its folder gone: made fresh in the same folder.
    await hx.terminals.killAllForTask(t.id);
    await hx.h['tasks:removeWorkspace'](t.id, task(t.id).extraWorkspaces[0].id);
    git(api, 'worktree', 'remove', '--force', wt);
    expect((await use(t.id, 'api').run).path).toBe(wt);
    expect(git(wt, 'branch', '--show-current').trim()).toBe(t.branch);
    await hx.terminals.killAllForTask(t.id);
  });
});

describe('handlers: shellie use and the commands gate', () => {
  /** The api repository's page in the project names its own setup command. */
  const gatedApi = async () => {
    const u = await useSetup();
    u.hx.services.loadConfig = (p, opts) =>
      loadEffectiveConfig(
        p,
        {
          repos: () => u.hx.services.repos.list(),
          tasks: () => u.hx.store.state.tasks,
          pageSettings: (r) =>
            r.id === u.apiRepo.id
              ? { setupCommands: [writeLineCmd('from the page', 'page.txt')] }
              : null,
        },
        opts,
      );
    return u;
  };
  const SENTENCE =
    "api's commands changed in the project. A person must accept them in Shellie first.";
  /** Nothing was ever accepted here: nothing changed, the commands wait. */
  const NEVER = "api's commands wait for a person to accept them in Shellie.";

  it('never: an agent is refused with the sentence, and no worktree is made', async () => {
    const { hx, create, use, task, tel } = await gatedApi();
    const t = await create();
    await expect(use(t.id, 'api').run).rejects.toThrow(NEVER);
    expect(task(t.id).extraWorkspaces).toEqual([]);
    expect(tel.named('task.useRepository').at(-1)?.[1]).toEqual({
      outcome: 'refused',
      via: 'agent',
    });
    await hx.terminals.killAllForTask(t.id);
  });

  it('settings that cannot be read: an agent and a person are refused with the reason', async () => {
    const { hx, apiRepo, create, use, task } = await gatedApi();
    const t = await create();
    const load = hx.services.loadConfig;
    const why = "Shellie could not read api's settings in the project. X.";
    hx.services.loadConfig = (p, opts) =>
      p === apiRepo.path
        ? loadEffectiveConfig(
            p,
            {
              repos: () => [apiRepo],
              tasks: () => [],
              pageSettings: () => ({ unreadable: why }),
            },
            opts,
          )
        : load(p, opts);
    // The agent's run ends with this sentence (`RunHub.use` says a refusal's own words).
    await expect(use(t.id, 'api').run).rejects.toEqual(new UseRefused(why));
    await expect(hx.h['tasks:useRepository'](t.id, apiRepo.id)).rejects.toThrow(
      why,
    );
    expect(task(t.id).extraWorkspaces).toEqual([]);
    await hx.terminals.killAllForTask(t.id);
  });

  it('waiting: an agent is refused; a person gets the accepted old commands', async () => {
    const { hx, apiRepo, create, use, task } = await gatedApi();
    const old = writeLineCmd('old', 'old.txt');
    await hx.services.repos.acceptCommands(apiRepo.id, {
      setup: [old],
      run: null,
      apm: null,
    });
    const t = await create();
    await expect(use(t.id, 'api').run).rejects.toThrow(SENTENCE);
    const r = await hx.h['tasks:useRepository'](t.id, apiRepo.id);
    expect(r.already).toBe(false);
    const tab = task(t.id).terminals.find((d) => d.label === 'setup · api');
    expect(tab?.setupCommands).toEqual([old]);
    await hx.terminals.killAllForTask(t.id);
  });

  it.each([
    ['never', false],
    ['waiting with only runs accepted', true],
  ])(
    '%s: a person adds it without the page setup, and is told why',
    async (_, runs) => {
      const { hx, apiRepo, create, task } = await gatedApi();
      if (runs) await hx.services.repos.acceptCommands(apiRepo.id, { run: {} });
      const t = await create();
      const r = await hx.h['tasks:useRepository'](t.id, apiRepo.id);
      expect(r.already).toBe(false);
      expect(task(t.id).terminals.some((d) => d.label === 'setup · api')).toBe(
        false,
      );
      expect(existsSync(path.join(r.path, 'page.txt'))).toBe(false);
      expect(hx.broadcasts).toContainEqual({
        event: 'notice',
        payload: {
          level: 'warn',
          message: "api's commands wait for someone to accept them in Shellie.",
        },
      });
      await hx.terminals.killAllForTask(t.id);
    },
  );
});

describe('handlers: the local files of a clone Shellie keeps', () => {
  /** The api repository as Shellie's own clone, its `.env` kept in the project's local folder. */
  async function clonedApi() {
    const u = await useSetup();
    await u.hx.h['repos:remove'](u.apiRepo.id);
    const project = path.join(u.root, 'workspaces', 'shellie');
    const repos = path.join(project, 'repos');
    mkdirSync(repos, { recursive: true });
    git(
      repos,
      'clone',
      '-q',
      path.join(path.dirname(u.api), 'origin.git'),
      'api',
    );
    const clone = path.join(repos, 'api');
    // A runner with no global git identity (Windows CI) cannot commit in a fresh clone.
    git(clone, 'config', 'user.email', 'tests@shellie.local');
    git(clone, 'config', 'user.name', 'Shellie tests');
    const apiRepo = await u.hx.services.repos.addManaged(clone, u.c.id);
    await u.hx.services.repos.setWorkItemOnStart(apiRepo.id, {
      moveToInProgress: false,
      assignToMe: false,
      stateOverrides: {},
    });
    const local = path.join(project, 'local', 'api');
    mkdirSync(local, { recursive: true });
    writeFileSync(path.join(local, '.env'), 'KEPT=1');
    return { ...u, apiRepo, clone, local };
  }

  it('a task in it, its use and its reopen all copy from there', async () => {
    const { hx, apiRepo, create, use, task } = await clonedApi();
    const envIn = (folder: string) =>
      readFileSync(path.join(folder, '.env'), 'utf8');
    const home = await create({ repoId: apiRepo.id });
    expect(envIn(home.worktreePath)).toBe('KEPT=1');
    await hx.terminals.killAllForTask(home.id);
    const t = await create({ branch: 'feature/other' });
    const { path: wt } = await use(t.id, 'api').run;
    expect(envIn(wt)).toBe('KEPT=1');
    // Finished with work on the branch, then reopened.
    commitFile(t.worktreePath, 'home.txt', 'a\n');
    commitFile(wt, 'work.txt', 'a\n');
    await hx.terminals.killAllForTask(t.id);
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: false,
      confirmDiscardUnsaved: true,
      workspaces: [
        { workspaceId: 'home', action: 'keep' },
        { workspaceId: task(t.id).extraWorkspaces[0].id, action: 'keep' },
      ],
    });
    expect(existsSync(wt)).toBe(false);
    const done = hx.setupDone();
    await hx.h['tasks:reopen'](t.id);
    expect((await done).ok).toBe(true);
    expect(envIn(wt)).toBe('KEPT=1');
    await hx.terminals.killAllForTask(t.id);
  });

  it('Settings and the secrets status read the kept files, not the clone', async () => {
    const { hx, apiRepo, clone, local } = await clonedApi();
    const entry = async () =>
      (await hx.h['repos:copyEntries'](apiRepo.id)).entries[0];
    expect(await entry()).toMatchObject({ path: '.env', size: 6 });
    await hx.services.secrets.save({
      scope: { repoId: apiRepo.id },
      name: 'KEPT',
      givenTo: ['run'],
      values: { development: { value: 'a-stored-value' } },
    });
    expect((await hx.h['secrets:status'](apiRepo.id)).reasons).toContainEqual({
      kind: 'copy',
      files: ['.env'],
      count: 1,
    });
    expect(await entry()).toMatchObject({ path: '.env', state: 'notIgnored' });
    writeFileSync(path.join(clone, '.git', 'info', 'exclude'), '.env\n');
    expect(await entry()).toMatchObject({ state: 'holdsSecrets' });
    rmSync(path.join(local, '.env'));
    expect(await entry()).toMatchObject({ path: '.env', state: 'missing' });
    // The clone's own file, when nothing is kept.
    writeFileSync(path.join(clone, '.env'), 'KEPT=longer');
    expect(await entry()).toMatchObject({ state: 'holdsSecrets', size: 11 });
    expect((await hx.h['secrets:status'](apiRepo.id)).reasons).toContainEqual({
      kind: 'copy',
      files: ['.env'],
      count: 1,
    });
  });

  it('the removal question names them, refuses new ones, and deletes them once confirmed', async () => {
    const { hx, apiRepo, clone, local } = await clonedApi();
    const first = await hx.h['repos:removeCheck'](apiRepo.id);
    expect(first.localFiles).toEqual(['.env']);
    writeFileSync(path.join(local, 'later.pem'), 'x');
    await expect(
      hx.h['repos:remove'](apiRepo.id, {
        deleteFolder: true,
        seen: first.seen,
      }),
    ).rejects.toThrow(
      'Shellie keeps more local files for api than it showed. Look at it again.',
    );
    expect(existsSync(path.join(local, '.env'))).toBe(true);
    const { seen } = await hx.h['repos:removeCheck'](apiRepo.id);
    await hx.h['repos:remove'](apiRepo.id, { deleteFolder: true, seen });
    expect(existsSync(clone)).toBe(false);
    expect(existsSync(local)).toBe(false);
  });

  it('names the ignored files the project page lists, not the ones .shellie.yml does', async () => {
    const { hx, apiRepo, clone } = await clonedApi();
    hx.services.loadConfig = (p, opts) =>
      loadEffectiveConfig(
        p,
        {
          repos: () => hx.services.repos.list(),
          tasks: () => hx.store.state.tasks,
          pageSettings: () => ({ copyFiles: ['app.local'] }),
        },
        opts,
      );
    writeFileSync(path.join(clone, '.git', 'info', 'exclude'), 'app.*\n');
    writeFileSync(path.join(clone, 'app.local'), 'x');
    const { work } = await hx.h['repos:removeCheck'](apiRepo.id);
    expect(work?.ignored.names).toEqual(['app.local']);
  });

  it('Use another folder leaves them, and says where they are', async () => {
    const { hx, api, apiRepo, clone, local } = await clonedApi();
    for (const folder of [api, clone])
      git(folder, 'remote', 'set-url', 'origin', 'https://github.com/acme/api');
    expect(await hx.h['repos:usePath'](apiRepo.id, api)).toEqual({
      ok: true,
      kept: { folder: local, files: ['.env'] },
    });
    expect(existsSync(path.join(local, '.env'))).toBe(true);
    // An own folder has none.
    expect(
      (await hx.h['repos:removeCheck'](apiRepo.id)).localFiles,
    ).toBeUndefined();
  });
});

describe('handlers: the project repositories for the window', () => {
  it('lists them with role, here and inTask for a task, and by connection for New task', async () => {
    const { hx, c, apiRepo, docsRepo, create } = await useSetup();
    const t = await create();
    const rows = await hx.h['tasks:projectRepositories'](t.id);
    const by = (name: string) => rows.find((r) => r.name === name);
    expect(by('webshop')).toMatchObject({
      repoId: hx.added.id,
      inTask: true,
      here: true,
    });
    expect(by('api')).toMatchObject({
      repoId: apiRepo.id,
      inTask: false,
      here: true,
    });
    expect(by('docs')).toMatchObject({
      repoId: docsRepo.id,
      role: 'reference',
      here: true,
      inTask: false,
    });
    expect(by('web')).toMatchObject({
      role: 'work',
      here: false,
      inTask: false,
    });
    const byConnection = await hx.h['project:repositories'](c.id);
    expect(byConnection.map((r) => r.name).sort()).toEqual([
      'api',
      'docs',
      'web',
      'webshop',
    ]);
    expect(byConnection.find((r) => r.name === 'docs')).toEqual({
      repoId: docsRepo.id,
      name: 'docs',
      role: 'reference',
      here: true,
    });
    expect(await hx.h['project:repositories']('nope')).toEqual([]);
  });

  it("previews New task's folder: the home in a new task folder for a project, else beside the repository", async () => {
    const { hx, c, create, task, root } = await useSetup();
    const project = path.join(root, 'workspaces', 'shellie');
    // A preview writes nothing.
    expect(await hx.h['tasks:folderPreview'](hx.added.id, null, '14-lcp')).toBe(
      path.join(project, 'tasks', '14-lcp', 'webshop'),
    );
    expect(existsSync(project)).toBe(false);
    expect(await hx.h['tasks:folderPreview'](hx.added.id, null, '14-lcp')).toBe(
      path.join(project, 'tasks', '14-lcp', 'webshop'),
    );
    expect(await hx.h['tasks:folderPreview'](null, c.id, '14-lcp')).toBe(
      path.join(project, 'tasks', '14-lcp'),
    );
    // A name already taken gets the name the task will get.
    const t = await create();
    const taken = path.basename(task(t.id).taskFolder!);
    const next = await hx.h['tasks:folderPreview'](hx.added.id, null, taken);
    expect(next).not.toBe(path.join(project, 'tasks', taken, 'webshop'));
    expect(path.dirname(path.dirname(next))).toBe(path.join(project, 'tasks'));
    await hx.terminals.killAllForTask(t.id);
  });

  it('previews the folder beside the repository for a repository with no project', async () => {
    const { hx } = await useSetup({ repoConnection: false });
    expect(await hx.h['tasks:folderPreview'](hx.added.id, null, 'x')).toBe(
      path.join(`${hx.added.path}.worktrees`, 'x'),
    );
  });

  it('gives a task with no project no repositories', async () => {
    const { hx, create } = await useSetup({ repoConnection: false });
    const t = await create();
    expect(await hx.h['tasks:projectRepositories'](t.id)).toEqual([]);
  });
});

describe('handlers: the brief of a task folder', () => {
  const brief = (t: { taskFolder: string | null }) =>
    readFileSync(path.join(t.taskFolder!, '.shellie', 'task.md'), 'utf8');
  const NOTE = 'This file is written by Shellie. Put notes for the task here.';

  it("lists the project's repositories at the start, keeps the first commit after a use and keeps the person's notes", async () => {
    const { hx, api, apiRepo, docs, docsRepo, create, task, use } =
      await useSetup();
    const t = await create();
    const head = (d: string) => git(d, 'rev-parse', 'HEAD').trim();
    const apiFirst = head(api);
    let md = brief(t);
    expect(md).toContain(
      "Read other repositories at their folder below. To change one, run `shellie use <repo>`; it makes a worktree in this task's folder and prints its path. Never edit a repository's own folder or Shellie's clones.",
    );
    expect(md).not.toContain('worktree add');
    expect(md).toContain('## Repositories');
    expect(md).toContain('- docs (reference): A repository.');
    expect(md).toContain(`  - Read at \`${docs}\`, commit \`${head(docs)}\``);
    expect(md).toContain(`  - Read at \`${api}\`, commit \`${apiFirst}\``);
    expect(md).toContain(
      '- web (work): A repository.\n  - Not on this computer. Fetch it in the Project view.',
    );
    expect(md).toContain(`  - Worktree: \`${t.worktreePath}\``);
    // The list is part of the head, before the note.
    expect(md.indexOf('## Repositories')).toBeLessThan(md.indexOf(NOTE));
    expect(task(t.id).repoCommits).toEqual({
      [hx.added.id]: head(hx.repo),
      [apiRepo.id]: apiFirst,
      [docsRepo.id]: head(docs),
    });

    // The person writes notes; the clone moves on; then the agent uses api.
    writeFileSync(
      path.join(t.taskFolder!, '.shellie', 'task.md'),
      `${md}\nMy notes.\n`,
    );
    commitFile(api, 'later.txt', 'l\n');
    expect(head(api)).not.toBe(apiFirst);
    const r = await use(t.id, 'api').run;
    md = brief(t);
    expect(md).toContain(`  - Worktree: \`${r.path}\``);
    expect(md).toMatch(/- api \([^)]*in this task\)/);
    expect(md).toContain(`  - Read at \`${api}\`, commit \`${apiFirst}\``);
    expect(md).not.toContain(head(api));
    expect(md).toContain('My notes.');
    expect(md.match(/## Repositories/g)).toHaveLength(1);
    expect(task(t.id).repoCommits[apiRepo.id]).toBe(apiFirst);
    await hx.terminals.killAllForTask(t.id);
  });

  it('rewrites the brief on a Reopen that keeps the folders', async () => {
    const { hx, create, task } = await useSetup();
    const t = await create();
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: false,
      deleteBranch: false,
    });
    expect(task(t.id).status).toBe('done');
    // An old head: as if written before the list existed.
    const file = path.join(t.taskFolder!, '.shellie', 'task.md');
    writeFileSync(file, `# Old head\n\n${NOTE}\n\nMy notes.\n`);
    expect(await hx.h['tasks:reopen'](t.id)).toEqual({ setup: false });
    const md = readFileSync(file, 'utf8');
    expect(md).toContain('## Repositories');
    expect(md).not.toContain('# Old head');
    expect(md).toContain('My notes.');
    await hx.terminals.killAllForTask(t.id);
  });

  /** Holds every `origin` read (the brief's repository list reads them) until `open` is called. */
  const gateRemotes = (hx: Awaited<ReturnType<typeof useSetup>>['hx']) => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let waiting = 0;
    const git = hx.services.git;
    const remoteUrl = git.remoteUrl.bind(git);
    git.remoteUrl = async (...a: Parameters<typeof remoteUrl>) => {
      waiting++;
      await gate;
      return remoteUrl(...a);
    };
    return { open, waiting: () => waiting };
  };
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 400 && !ok(); i++)
      await new Promise((r) => setTimeout(r, 10));
    return ok();
  };

  it("reads the work item at Start while the brief's repositories are still being read", async () => {
    const { hx } = await useSetup();
    const g = gateRemotes(hx);
    const done = hx.setupDone();
    const made = hx.h['tasks:create'](hx.input({ openShell: false }));
    const details = () =>
      hx.server.requests.some((r) =>
        /workitems\/48231\?\$expand=all/i.test(r.path),
      );
    expect(await until(() => g.waiting() > 0 && details())).toBe(true);
    g.open();
    const t = await made;
    expect((await done).ok).toBe(true);
    await hx.terminals.killAllForTask(t.id);
  });

  it("starts a Reopen's terminals without waiting for the brief", async () => {
    const { hx, create } = await useSetup();
    const t = await create({ openShell: true });
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: false,
      deleteBranch: false,
    });
    expect(hx.terminals.runningCount(t.id)).toBe(0);
    const g = gateRemotes(hx);
    const reopened = hx.h['tasks:reopen'](t.id);
    expect(
      await until(() => g.waiting() > 0 && hx.terminals.runningCount(t.id) > 0),
    ).toBe(true);
    g.open();
    expect(await reopened).toEqual({ setup: false });
    await hx.terminals.killAllForTask(t.id);
  });

  it('leaves the brief of a task made before task folders as it was', async () => {
    const { hx, create } = await useSetup({ repoConnection: false });
    const t = await create();
    expect(t.taskFolder).toBeNull();
    const md = readFileSync(
      path.join(t.worktreePath, '.shellie', 'task.md'),
      'utf8',
    );
    expect(md).toContain('worktree add <repo>.worktrees/');
    expect(md).not.toContain('## Repositories');
    expect(md).not.toContain('shellie use');
    await hx.terminals.killAllForTask(t.id);
  });
});
