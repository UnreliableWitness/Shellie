// handlers tests, part 2 of 6 (split so CI can run them on several machines at once).
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CreateTaskInput, Task } from '../../shared/types';
import {
  spawnFailure,
  type TerminalFailure,
  type TerminalKind,
} from '../../shared/terminalFailure';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { adoClientOf } from '../test-helpers/trackerParts';
import { GitClient } from '../services/GitClient';
import { folderPaths, worktreeRoot } from '../paths';
import { pageSettingsOf } from '../projects/pageSettings';
import { gitRemoteUrl } from '../projects/remotes';
import { loadEffectiveConfig } from '../services/effectiveConfig';
import { TaskStore } from '../services/TaskStore';
import { TerminalManager } from '../services/TerminalManager';
import { addOrigin, commitFile, git, makeRepo } from '../test-helpers/gitRepo';
import {
  echoCmd,
  failCmd,
  sleepCmd,
  testPlatform,
  writeLineCmd,
} from '../test-helpers/shell';
import {
  editDenyRulesFor,
  folderDenyRules,
  taskFolderCopyDenyRules,
  taskFolderCopyTargets,
} from '../secrets/deny';
import { createHandlers, type Services } from './handlers';
import {
  allTerminals,
  brainServices,
  harness,
  realGit,
  routeHealthyOrg,
  terminalHosts,
} from './handlersHarness';
import type { TaskServices } from '../tasks/taskServices';

/** The file's config without any repo overrides. */
const loadShellieConfig = (p: string) =>
  loadEffectiveConfig(p, { repos: () => [], tasks: () => [] });

describe('handlers: terminals', () => {
  it('opens a run terminal, exposes its buffer, restarts and kills it', async () => {
    const { h, input, setupDone, terminals, store } = await harness();
    const done = setupDone();
    const t = await h['tasks:create'](input({ openShell: false }));
    await done;
    const def = await h['terminals:open'](t.id, {
      kind: 'run',
      label: 'dev',
      command: `${echoCmd('dev-server-up')}; ${sleepCmd(30)}`,
    });
    expect(store.state.tasks[0].terminals.map((x) => x.id)).toContain(def.id);
    await vi.waitFor(
      async () =>
        expect(await h['terminals:buffer'](def.id)).toContain('dev-server-up'),
      { timeout: 10_000 },
    );
    expect(await h['terminals:isRunning'](def.id)).toBe(true);
    await h['terminals:restart'](def.id);
    expect(await h['terminals:isRunning'](def.id)).toBe(true);
    await h['terminals:kill'](def.id);
    expect(store.state.tasks[0].terminals.map((x) => x.id)).not.toContain(
      def.id,
    );
    expect(terminals.runningCount(t.id)).toBe(0);
  });
});

describe('handlers: Claude Code sessions', () => {
  const recording = () => {
    const base = testPlatform();
    const calls: { prompt: string | null; flags: string[] }[] = [];
    const platform = {
      ...base,
      // A shell that exits at once stands in for claude.
      claudeCommand: (prompt: string | null, flags: string[] = []) => {
        calls.push({ prompt, flags });
        return base.runCommand(echoCmd('claude'));
      },
    };
    return { platform, calls };
  };

  it('starts Claude Code with the task as context and its own session id, and resumes it on restart', async () => {
    const { platform, calls } = recording();
    const hx = await harness(fakeCrypto(), {
      platform,
      claudeSessionExists: () => true,
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ openShell: false, startClaude: true }),
    );
    await done;
    const def = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'claude',
    );
    expect(def?.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls).toEqual([
      {
        prompt: expect.stringMatching(
          /\.shellie\/task\.md\. Do not start on the task by yourself/,
        ),
        flags: ['--session-id', def?.sessionId],
      },
    ]);
    await hx.h['terminals:restart'](def!.id);
    expect(calls[1]).toEqual({
      prompt: null,
      flags: ['--resume', def?.sessionId],
    });
    // After a relaunch the new manager does not know the terminal; it still resumes.
    await hx.terminals.killAllForTask(t.id);
    const fresh = new TerminalManager(terminalHosts.client());
    allTerminals.push(fresh);
    const h2 = createHandlers({ ...hx.services, terminals: fresh });
    await h2['terminals:restart'](def!.id);
    expect(calls[2]).toEqual({
      prompt: null,
      flags: ['--resume', def?.sessionId],
    });
  });

  it('gives the bots a tab that goes on in a session of theirs, with nothing of theirs in its command', async () => {
    const { platform, calls } = recording();
    let services: TaskServices | null = null;
    const hx = await harness(fakeCrypto(), {
      platform,
      claudeSessionExists: () => true,
      onTaskServices: (s) => {
        services = s;
      },
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const open = (session: string | null) =>
      services!.openClaude(t.id, session);
    const tab = await open('ses-1');
    expect(tab).toMatchObject({ kind: 'claude', sessionId: 'ses-1' });
    expect(calls).toEqual([{ prompt: null, flags: ['--resume', 'ses-1'] }]);
    // The tab that has it already is the one to show.
    expect(await open('ses-1')).toEqual(tab);
    const fresh = await open(null);
    expect(fresh.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls).toHaveLength(2);
    expect(calls[1].flags).toEqual(['--session-id', fresh.sessionId]);
    expect(hx.store.state.tasks[0].terminals.map((x) => x.id)).toEqual(
      expect.arrayContaining([tab.id, fresh.id]),
    );
  });

  it('gives the bots an OpenCode tab that goes on in a session of theirs, also after a restart', async () => {
    const base = testPlatform();
    const calls: string[][] = [];
    let services: TaskServices | null = null;
    const hx = await harness(fakeCrypto(), {
      platform: {
        ...base,
        opencodeCommand: (_base, args = []) => {
          calls.push(args);
          return base.runCommand(echoCmd('opencode'));
        },
      },
      onTaskServices: (s) => {
        services = s;
      },
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const open = (session: string | null) =>
      services!.openOpencode(t.id, session, 'lab/m1');
    const tab = await open('ses_1');
    expect(tab).toMatchObject({ kind: 'opencode', sessionId: 'ses_1' });
    expect(await open('ses_1')).toEqual(tab);
    // The model is in the conversation from then on, and the person may have chosen another.
    await hx.h['terminals:restart'](tab.id);
    // A new conversation is with the bot's model too, not the person's own, which can be a paid one.
    const fresh = await open(null);
    expect(fresh.sessionId).toBeUndefined();
    await hx.h['terminals:restart'](fresh.id);
    expect(calls).toEqual([
      ['--session', 'ses_1', '-m', 'lab/m1'],
      ['--session', 'ses_1'],
      ['-m', 'lab/m1'],
      ['-m', 'lab/m1'],
    ]);
  });

  it('denies agent tabs the untracked secret files of the task, never the tracked ones', async () => {
    const { platform } = recording();
    const denies: string[][] = [];
    const envCtx: { kind: string; denyPaths?: string[] }[] = [];
    const hx = await harness(fakeCrypto(), {
      platform,
      claudeThemeSettings: ({ deny }) => {
        denies.push(deny ?? []);
        return null;
      },
      terminalEnv: (def, ctx) => {
        envCtx.push({ kind: def.kind, ...ctx });
        return {};
      },
    });
    const done = hx.setupDone();
    await hx.h['tasks:create'](
      hx.input({ openShell: true, startClaude: true, openOpencode: true }),
    );
    await done;
    const wt = hx.store.state.tasks[0].worktreePath;
    // A tracked config file with a secret-looking value stays readable.
    writeFileSync(
      path.join(wt, 'appsettings.json'),
      '{"Db":"Server=h;Password=pw1"}',
    );
    git(wt, 'add', 'appsettings.json');
    const claude = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'claude',
    )!;
    await hx.h['terminals:restart'](claude.id);
    expect(denies.at(-1)).toEqual([
      'Read(./.env)',
      'Bash(cat .env:*)',
      'Bash(type .env:*)',
      'Bash(Get-Content .env:*)',
    ]);
    const forKind = (k: string) => envCtx.filter((c) => c.kind === k).at(-1);
    expect(forKind('opencode')?.denyPaths).toEqual(['.env']);
    expect(forKind('claude')?.denyPaths).toEqual(['.env']);
    expect(forKind('shell')?.denyPaths).toBeUndefined();
  });

  it('starts and resumes Claude Code with the theme settings file and every terminal with COLORFGBG', async () => {
    const { platform, calls } = recording();
    let scheme: 'light' | 'dark' = 'light';
    const spawned: string[] = [];
    const hx = await harness(fakeCrypto(), {
      platform,
      claudeSessionExists: () => true,
      colorScheme: () => scheme,
      claudeThemeSettings: () => `/cfg/claude-theme-${scheme}.json`,
      claudeSpawned: (id) => spawned.push(id),
    });
    const spawn = vi.spyOn(hx.terminals, 'spawn');
    const done = hx.setupDone();
    await hx.h['tasks:create'](
      hx.input({ openShell: true, startClaude: true }),
    );
    await done;
    const def = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'claude',
    );
    expect(calls[0].flags).toEqual([
      '--session-id',
      def?.sessionId,
      '--settings',
      '/cfg/claude-theme-light.json',
    ]);
    expect(spawn.mock.calls.map((c) => c[0].env?.COLORFGBG)).toEqual([
      '0;15',
      '0;15',
    ]);
    scheme = 'dark';
    await hx.h['terminals:restart'](def!.id);
    expect(calls[1].flags).toEqual([
      '--resume',
      def?.sessionId,
      '--settings',
      '/cfg/claude-theme-dark.json',
    ]);
    expect(spawn.mock.calls.at(-1)?.[0].env?.COLORFGBG).toBe('15;0');
    // Only the Claude Code tab, at its start and its resume.
    expect(spawned).toEqual([def!.id, def!.id]);
  });

  it('continues the latest conversation for a Claude Code tab without a session id', async () => {
    const { platform, calls } = recording();
    const hx = await harness(fakeCrypto(), { platform });
    const done = hx.setupDone();
    await hx.h['tasks:create'](
      hx.input({ openShell: false, startClaude: true }),
    );
    await done;
    await hx.store.update((st) => {
      for (const d of st.tasks[0].terminals) delete d.sessionId;
    });
    const id = hx.store.state.tasks[0].terminals[0].id;
    await hx.h['terminals:restart'](id);
    expect(calls.at(-1)).toEqual({ prompt: null, flags: ['--continue'] });
  });

  it('starts a never-used session again instead of resuming it', async () => {
    const { platform, calls } = recording();
    const hx = await harness(fakeCrypto(), {
      platform,
      claudeSessionExists: () => false,
    });
    const done = hx.setupDone();
    await hx.h['tasks:create'](
      hx.input({ openShell: false, startClaude: true }),
    );
    await done;
    const def = hx.store.state.tasks[0].terminals[0];
    await hx.h['terminals:restart'](def.id);
    expect(calls.at(-1)).toEqual({
      prompt: expect.stringContaining('.shellie/task.md'),
      flags: ['--session-id', def.sessionId],
    });
  });

  it('gives a Claude Code tab opened by hand a session id', async () => {
    const { platform, calls } = recording();
    const hx = await harness(fakeCrypto(), { platform });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const def = await hx.h['terminals:open'](t.id, {
      kind: 'claude',
      label: 'Claude Code',
    });
    expect(def.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls.at(-1)?.flags).toEqual(['--session-id', def.sessionId]);
  });

  it("starts Claude Code and OpenCode with the repo's own command, and the defaults without one (#191)", async () => {
    const base = testPlatform();
    const claudeBases: (string | undefined)[] = [];
    const opencodeBases: (string | undefined)[] = [];
    const platform = {
      ...base,
      claudeCommand: (
        _prompt: string | null,
        _flags: string[] = [],
        own?: string,
      ) => {
        claudeBases.push(own);
        return base.runCommand(echoCmd('claude'));
      },
      opencodeCommand: (own?: string) => {
        opencodeBases.push(own);
        return base.runCommand(echoCmd('opencode'));
      },
    };
    const hx = await harness(fakeCrypto(), { platform });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    await hx.h['terminals:open'](t.id, { kind: 'claude', label: 'Claude' });
    await hx.h['terminals:open'](t.id, { kind: 'opencode', label: 'OC' });
    await hx.h['repos:setAgentCommands'](hx.added.id, {
      claude: 'claude --permission-mode acceptEdits',
      opencode: 'opencode --foo',
    });
    await hx.h['terminals:open'](t.id, { kind: 'claude', label: 'Claude' });
    await hx.h['terminals:open'](t.id, { kind: 'opencode', label: 'OC' });
    expect(claudeBases).toEqual([
      undefined,
      'claude --permission-mode acceptEdits',
    ]);
    expect(opencodeBases).toEqual([undefined, 'opencode --foo']);
    await hx.terminals.killAllForTask(t.id);
  });
});

describe('handlers: terminals opened from the + menu', () => {
  it('names a shell tab after the platform shell and starts OpenCode with its command', async () => {
    const base = testPlatform();
    const platform = {
      ...base,
      shellLabel: 'PowerShell',
      opencodeCommand: () =>
        base.runCommand(`${echoCmd('opencode-started')}; ${sleepCmd(5)}`),
    };
    const hx = await harness(fakeCrypto(), { platform });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const shell = await hx.h['terminals:open'](t.id, {
      kind: 'shell',
      label: 'shell',
    });
    expect(shell.label).toBe('PowerShell');
    const oc = await hx.h['terminals:open'](t.id, {
      kind: 'opencode',
      label: 'OpenCode',
    });
    await vi.waitFor(
      async () =>
        expect(await hx.h['terminals:buffer'](oc.id)).toContain(
          'opencode-started',
        ),
      { timeout: 10_000 },
    );
    await hx.h['terminals:kill'](oc.id);
    expect(hx.store.state.tasks[0].terminals.map((x) => x.kind)).toEqual([
      'shell',
    ]);
    await hx.terminals.killAllForTask(t.id);
  });
});

describe('handlers: agent tabs that fail to start (#109)', () => {
  const failures = () => {
    const cleared: string[] = [];
    const spawnFailed: { id: string; kind: string }[] = [];
    const kept = new Map<string, TerminalFailure>();
    const service = {
      get: (id: string) => kept.get(id) ?? null,
      clear: (id: string) => {
        cleared.push(id);
        kept.delete(id);
      },
      spawnFailed: (id: string, kind: TerminalKind, e: unknown) => {
        spawnFailed.push({ id, kind });
        const f = spawnFailure(kind, String(e));
        kept.set(id, f);
        return f;
      },
    };
    return { service, cleared, spawnFailed, kept };
  };

  it('restarts OpenCode without the project config when asked, and with it again on a plain Restart', async () => {
    const base = testPlatform();
    const platform = {
      ...base,
      opencodeCommand: () =>
        base.runCommand(`${echoCmd('opencode-started')}; ${sleepCmd(5)}`),
    };
    const f = failures();
    const hx = await harness(fakeCrypto(), {
      platform,
      terminalFailures: f.service,
    });
    const spawn = vi.spyOn(hx.terminals, 'spawn');
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ openShell: false, openOpencode: true }),
    );
    await done;
    const def = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'opencode',
    )!;
    f.kept.set(def.id, {
      reason: 'invalid-config',
      title: 'x',
      hint: 'y',
      canSkipProjectConfig: true,
    });
    expect((await hx.h['terminals:failure'](def.id))?.reason).toBe(
      'invalid-config',
    );
    await hx.h['terminals:restart'](def.id, { withoutProjectConfig: true });
    expect(
      spawn.mock.calls.at(-1)?.[0].env?.OPENCODE_DISABLE_PROJECT_CONFIG,
    ).toBe('1');
    expect(f.cleared).toContain(def.id);
    expect(await hx.h['terminals:failure'](def.id)).toBeNull();
    expect(await hx.h['terminals:isRunning'](def.id)).toBe(true);
    await hx.h['terminals:restart'](def.id);
    expect(
      spawn.mock.calls.at(-1)?.[0].env?.OPENCODE_DISABLE_PROJECT_CONFIG,
    ).toBeUndefined();
    await hx.terminals.killAllForTask(t.id);
  });

  it('restarts OpenCode at the size its view last gave (#162)', async () => {
    const base = testPlatform();
    const platform = {
      ...base,
      opencodeCommand: () =>
        base.runCommand(
          process.platform === 'win32'
            ? 'Write-Output "size:$($Host.UI.RawUI.WindowSize.Width)x$($Host.UI.RawUI.WindowSize.Height)"; Start-Sleep 5'
            : 'set -- $(stty size); echo "size:$2x$1"; sleep 5',
        ),
    };
    const hx = await harness(fakeCrypto(), { platform });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ openShell: false, openOpencode: true }),
    );
    await done;
    const def = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'opencode',
    )!;
    await hx.h['terminals:resize'](def.id, 200, 50);
    await hx.h['terminals:restart'](def.id);
    await vi.waitFor(
      async () =>
        expect(await hx.h['terminals:buffer'](def.id)).toContain('size:200x50'),
      { timeout: 10000 },
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it('records a tab whose program cannot be spawned', async () => {
    const f = failures();
    const hx = await harness(fakeCrypto(), { terminalFailures: f.service });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    vi.spyOn(hx.terminals, 'spawn').mockImplementationOnce(() => {
      throw new Error('posix_spawnp failed.');
    });
    await expect(
      hx.h['terminals:open'](t.id, { kind: 'copilot', label: 'Copilot CLI' }),
    ).rejects.toThrow(/posix_spawnp/);
    expect(f.spawnFailed).toEqual([
      { id: expect.any(String), kind: 'copilot' },
    ]);
  });
});

describe('handlers: reopen a finished task', () => {
  const finishWith = (o: {
    removeWorktree: boolean;
    deleteBranch: boolean;
  }) => ({
    closeTerminals: true,
    // The feature commit and the copied .env would be lost: confirmed, as Finish's danger button does (#244).
    confirmDiscardUnsaved: true,
    ...o,
  });
  const recording = () => {
    const base = testPlatform();
    const calls: { context: string | null; flags: string[] }[] = [];
    const platform = {
      ...base,
      claudeCommand: (context: string | null, flags: string[] = []) => {
        calls.push({ context, flags });
        return base.runCommand(`${echoCmd('claude')}; ${sleepCmd(5)}`);
      },
    };
    return { platform, calls };
  };
  async function finished(
    o: { removeWorktree: boolean; deleteBranch: boolean },
    over: Partial<Services> = {},
    opts: { commands?: string[]; beforeFinish?: (t: Task) => void } = {},
  ) {
    const rec = recording();
    const hx = await harness(fakeCrypto(), {
      platform: rec.platform,
      claudeSessionExists: () => true,
      ...over,
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ startClaude: true, commands: opts.commands ?? [] }),
    );
    await done;
    commitFile(t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    opts.beforeFinish?.(t);
    const before = hx.store.state.tasks[0].terminals;
    await hx.h['tasks:finish'](t.id, finishWith(o));
    return { ...hx, ...rec, t, before };
  }
  const reopenSetup = async (hx: Awaited<ReturnType<typeof finished>>) => {
    const done = hx.setupDone();
    expect(await hx.h['tasks:reopen'](hx.t.id)).toEqual({ setup: true });
    return done;
  };

  it('a folder an earlier cleanup left behind is replaced by the restored worktree (#91)', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: true });
    const wt = hx.t.worktreePath;
    // What a removal that git could not finish left on Windows (#87): files, no .git, no branch.
    mkdirSync(wt, { recursive: true });
    writeFileSync(path.join(wt, 'stray.txt'), 'left over');
    await reopenSetup(hx);
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('ready');
    expect(existsSync(path.join(wt, '.git'))).toBe(true);
    expect(existsSync(path.join(wt, 'stray.txt'))).toBe(false);
    expect(readFileSync(path.join(wt, 'feature.txt'), 'utf8')).toBe('a\n');
    expect(git(wt, 'branch', '--show-current').trim()).toBe(task.branch);
    await hx.terminals.killAllForTask(task.id);
  });

  it('a left-over folder stays when the branch cannot be restored (#91)', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: true });
    const wt = hx.t.worktreePath;
    mkdirSync(wt, { recursive: true });
    writeFileSync(path.join(wt, 'stray.txt'), 'left over');
    await hx.store.update((st) => {
      st.tasks[0].summary = null;
      st.tasks[0].baseSha = 'f'.repeat(40);
      st.tasks[0].baseRef = 'gone/base';
    });
    await expect(hx.h['tasks:reopen'](hx.t.id)).rejects.toThrow(
      /cannot be restored/,
    );
    expect(existsSync(path.join(wt, 'stray.txt'))).toBe(true);
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('reopening a task whose repo was removed says so clearly (#531)', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: false });
    await hx.h['repos:remove'](hx.added.id);
    const reopen = hx.h['tasks:reopen'](hx.t.id);
    await expect(reopen).rejects.toThrow(
      'The repo of this task was removed from Shellie; add it again to reopen the task',
    );
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('Finish that deletes the branch does not fail when the branch is already gone (#437)', async () => {
    const hx = await finished(
      { removeWorktree: false, deleteBranch: true },
      {},
      {
        beforeFinish: (t) => {
          git(t.worktreePath, 'checkout', '-q', '--detach');
          git(t.worktreePath, 'branch', '-D', t.branch);
        },
      },
    );
    expect(hx.store.state.tasks[0].status).toBe('done');
    expect(existsSync(hx.t.worktreePath)).toBe(true);
  });

  it('Finish keeps the tabs it closed, so Reopen can bring them back', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: false });
    expect(hx.store.state.tasks[0]).toMatchObject({
      status: 'done',
      terminals: [],
      closedTerminals: hx.before,
    });
    expect(hx.before.map((d) => d.kind)).toEqual(['claude', 'shell']);
  });

  const withExtra = async (hx: Awaited<ReturnType<typeof finished>>) => {
    const extraPath = mkdtempSync(path.join(os.tmpdir(), 'shellie-extra-'));
    git(extraPath, 'init', '-q');
    git(extraPath, 'config', 'user.email', 'tests@shellie.local');
    git(extraPath, 'config', 'user.name', 'Shellie tests');
    git(extraPath, 'config', 'core.autocrlf', 'false');
    await hx.store.update((st) => {
      st.tasks[0].extraWorkspaces.push({
        id: 'w2',
        repoId: 'other',
        branch: 'b',
        worktreePath: extraPath,
        baseRef: 'HEAD',
        baseSha: null,
        source: 'detected',
        summary: null,
        pullRequest: null,
        reopen: null,
        dropped: false,
      });
    });
    return extraPath;
  };

  it('Claude gets --add-dir for the extra worktree, on resume and on start; dropped ones are left out', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    const extra = await withExtra(hx);
    const id = hx.t.id;
    const claude = hx.before.find((d) => d.kind === 'claude')!;
    await hx.h['tasks:reopen'](id);
    expect(hx.calls.at(-1)?.flags).toEqual([
      '--resume',
      claude.sessionId,
      '--add-dir',
      extra,
    ]);
    await hx.h['terminals:open'](id, { kind: 'claude', label: 'Claude Code' });
    expect(hx.calls.at(-1)?.flags).toEqual([
      '--session-id',
      expect.any(String),
      '--add-dir',
      extra,
    ]);
    await hx.store.update((st) => {
      st.tasks[0].extraWorkspaces[0].dropped = true;
    });
    await hx.h['terminals:open'](id, { kind: 'claude', label: 'Claude Code' });
    expect(hx.calls.at(-1)?.flags).not.toContain('--add-dir');
    await hx.terminals.killAllForTask(id);
  });

  it("denies another repo's secret files by absolute path, and user secrets too", async () => {
    const denies: string[][] = [];
    const hx = await finished(
      { removeWorktree: false, deleteBranch: false },
      {
        claudeThemeSettings: ({ deny }) => {
          denies.push(deny ?? []);
          return null;
        },
      },
    );
    const extra = await withExtra(hx);
    const us = mkdtempSync(path.join(os.tmpdir(), 'shellie-us-'));
    mkdirSync(path.join(us, 'abc'));
    writeFileSync(path.join(us, 'abc', 'secrets.json'), '{"K":"v1"}');
    (
      hx.services.platform as { userSecretsDir: (id: string) => string | null }
    ).userSecretsDir = (id) => path.join(us, id);
    writeFileSync(
      path.join(extra, 'Api.csproj'),
      '<Project><PropertyGroup><UserSecretsId>abc</UserSecretsId></PropertyGroup></Project>',
    );
    writeFileSync(path.join(extra, '.env'), 'A=1\n');
    mkdirSync(path.join(extra, 'secrets'));
    writeFileSync(path.join(extra, 'secrets', 'k.json'), '{"x":"1"}');
    await hx.h['tasks:reopen'](hx.t.id);
    await hx.h['terminals:open'](hx.t.id, {
      kind: 'claude',
      label: 'Claude Code',
    });
    const rules = denies.at(-1)!;
    expect(rules).toContain('Read(./.env)');
    // Claude Code matches a Windows path in POSIX form (`C:\\x` is `/c/x`); an absolute rule starts with `//`.
    const claudePath = (p: string) =>
      p
        .split(path.sep)
        .join('/')
        .replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
    const abs = (f: string) => claudePath(path.join(extra, f));
    expect(rules).toContain(`Read(/${abs('.env')})`);
    expect(rules).toContain(`Read(/${abs('secrets')}/**)`);
    expect(rules).toContain(
      `Read(/${claudePath(path.join(us, 'abc', 'secrets.json'))})`,
    );
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('a discovery that throws means no rules and a tab that still starts', async () => {
    const denies: string[][] = [];
    const rec = recording();
    const hx = await harness(fakeCrypto(), {
      platform: {
        ...rec.platform,
        userSecretsDir: () => {
          throw new Error('boom');
        },
      },
      claudeThemeSettings: ({ deny }) => {
        denies.push(deny ?? []);
        return null;
      },
    });
    writeFileSync(
      path.join(hx.repo, 'Api.csproj'),
      '<Project><PropertyGroup><UserSecretsId>abc</UserSecretsId></PropertyGroup></Project>',
    );
    writeFileSync(
      path.join(hx.repo, '.shellie.yml'),
      'copy: [.env, Api.csproj]\n',
    );
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ startClaude: true }));
    await done;
    const claude = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'claude',
    )!;
    await hx.h['terminals:restart'](claude.id);
    expect(denies.at(-1)).toEqual([]);
    expect(rec.calls.length).toBeGreaterThan(1);
    await hx.terminals.killAllForTask(t.id);
  });

  it("reuses a worktree's discovery for 30 s, then reads it again, and never keeps a failure", async () => {
    let clock = Date.now();
    let fail = true;
    let asked = 0;
    const denies: string[][] = [];
    const rec = recording();
    const hx = await harness(fakeCrypto(), {
      now: () => clock,
      platform: {
        ...rec.platform,
        userSecretsDir: () => {
          asked++;
          if (fail) throw new Error('boom');
          return '/nonexistent/none';
        },
      },
      claudeThemeSettings: ({ deny }) => {
        denies.push(deny ?? []);
        return null;
      },
    });
    writeFileSync(
      path.join(hx.repo, 'Api.csproj'),
      '<Project><PropertyGroup><UserSecretsId>abc</UserSecretsId></PropertyGroup></Project>',
    );
    writeFileSync(
      path.join(hx.repo, '.shellie.yml'),
      'copy: [.env, Api.csproj]\n',
    );
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ startClaude: true }));
    await done;
    const claude = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'claude',
    )!;
    const restart = async () => {
      const before = asked;
      await hx.h['terminals:restart'](claude.id);
      return asked - before;
    };
    // The failure from the start is not kept: the next tab reads again, and finds the file.
    expect(await restart()).toBe(1);
    expect(denies.at(-1)).toEqual([]);
    fail = false;
    expect(await restart()).toBe(1);
    expect(denies.at(-1)).toContain('Read(./.env)');
    clock += 29_000;
    expect(await restart()).toBe(0);
    clock += 2_000;
    expect(await restart()).toBe(1);
    await hx.terminals.killAllForTask(t.id);
  });

  it('Claude gets no --add-dir for a workspace whose folder is gone', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    const extra = await withExtra(hx);
    await hx.h['tasks:reopen'](hx.t.id);
    rmSync(extra, { recursive: true, force: true });
    await hx.h['terminals:open'](hx.t.id, {
      kind: 'claude',
      label: 'Claude Code',
    });
    expect(hx.calls.at(-1)?.flags).toEqual([
      '--session-id',
      expect.any(String),
    ]);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('opens a shell in the workspace asked for, else in the active home', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    const extra = await withExtra(hx);
    await hx.terminals.killAllForTask(hx.t.id);
    await hx.store.update((st) => {
      st.tasks[0].status = 'ready';
    });
    const spy = vi.spyOn(hx.terminals, 'spawn');
    await hx.h['terminals:open'](hx.t.id, {
      kind: 'shell',
      label: 'sh',
      workspaceId: 'w2',
    });
    await hx.h['terminals:open'](hx.t.id, { kind: 'shell', label: 'sh' });
    expect(spy.mock.calls.map((c) => c[0].cwd)).toEqual([
      extra,
      hx.t.worktreePath,
    ]);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('summarises an extra worktree against its own baseRef', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    const extra = await withExtra(hx);
    commitFile(extra, 'a.txt', 'a\n', 'first');
    commitFile(extra, 'b.txt', 'b\n', 'second');
    await hx.store.update((st) => {
      st.tasks[0].extraWorkspaces[0].baseRef = 'HEAD~1';
    });
    writeFileSync(path.join(extra, 'c.txt'), 'c\n');
    const sum = await hx.h['tasks:gitSummary'](hx.t.id, 'w2');
    expect(sum.files.map((f) => f.path)).toEqual(['c.txt']);
    expect(sum.ahead).toBe(1);
    const home = await hx.h['tasks:gitSummary'](hx.t.id);
    expect(home.files.map((f) => f.path)).not.toContain('c.txt');
  });

  it('summarises a worktree folder with no .git as empty instead of failing (#184)', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    const extra = await withExtra(hx);
    rmSync(path.join(extra, '.git'), { recursive: true, force: true });
    await expect(hx.h['tasks:gitSummary'](hx.t.id, 'w2')).resolves.toEqual({
      branch: '',
      ahead: 0,
      behind: 0,
      hasUpstream: false,
      files: [],
    });
  });

  it('still fails the summary when the worktree folder is gone (#184)', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    const extra = await withExtra(hx);
    rmSync(extra, { recursive: true, force: true });
    const summary = vi.spyOn(hx.services.git, 'summary');
    await expect(hx.h['tasks:gitSummary'](hx.t.id, 'w2')).rejects.toThrow();
    // No git process in a missing folder, so no failed git.ms status per poll (#332).
    expect(summary).not.toHaveBeenCalled();
  });

  it('asks git for the summary again only after a change, while the task is watched', async () => {
    const hx = await harness();
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const run = vi.spyOn(hx.services.git, 'run');
    const statuses = async () => {
      run.mockClear();
      const s = await hx.h['tasks:gitSummary'](t.id);
      return {
        gits: run.mock.calls.length,
        files: s.files.map((f) => f.path),
      };
    };
    expect(await hx.h['review:watch'](t.id, true)).toEqual({ live: true });
    // Late events of the setup's own writes settle first.
    await vi.waitFor(async () => expect((await statuses()).gits).toBe(0), {
      timeout: 5000,
      interval: 200,
    });
    writeFileSync(path.join(t.worktreePath, 'fresh.txt'), 'x');
    await vi.waitFor(
      async () => expect((await statuses()).files).toContain('fresh.txt'),
      { timeout: 5000, interval: 100 },
    );
    await hx.h['review:watch'](t.id, false);
    expect((await statuses()).gits).toBeGreaterThan(0);
  });

  it('still fails the summary when .git is there but git fails', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    const extra = await withExtra(hx);
    rmSync(path.join(extra, '.git'), { recursive: true, force: true });
    writeFileSync(
      path.join(extra, '.git'),
      `gitdir: ${path.join(extra, 'missing')}\n`,
    );
    await expect(hx.h['tasks:gitSummary'](hx.t.id, 'w2')).rejects.toThrow();
  });

  it('a terminal of a removed or dropped workspace runs in the active home', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    await withExtra(hx);
    await hx.terminals.killAllForTask(hx.t.id);
    await hx.store.update((st) => {
      st.tasks[0].status = 'ready';
      st.tasks[0].extraWorkspaces[0].dropped = true;
    });
    const spy = vi.spyOn(hx.terminals, 'spawn');
    for (const workspaceId of ['w2', 'gone'])
      await hx.h['terminals:open'](hx.t.id, {
        kind: 'shell',
        label: 'sh',
        workspaceId,
      });
    expect(spy.mock.calls.map((c) => c[0].cwd)).toEqual([
      hx.t.worktreePath,
      hx.t.worktreePath,
    ]);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('reopens a task whose worktree was kept, without setup, resuming Claude', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    expect(await hx.h['tasks:reopen'](hx.t.id)).toEqual({ setup: false });
    const task = hx.store.state.tasks[0];
    expect(task).toMatchObject({
      status: 'ready',
      finishedAt: null,
      closedTerminals: [],
    });
    expect(task.openPeriods).toHaveLength(2);
    expect(task.openPeriods[0].end).not.toBeNull();
    expect(task.openPeriods[1].end).toBeNull();
    expect(task.terminals.map((d) => d.id)).toEqual(hx.before.map((d) => d.id));
    const claude = hx.before.find((d) => d.kind === 'claude')!;
    expect(hx.calls.at(-1)).toEqual({
      context: null,
      flags: ['--resume', claude.sessionId],
    });
    expect(hx.terminals.runningCount(hx.t.id)).toBe(2);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('reopens a kept task with a chosen agent in place of its agent tabs', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    expect(await hx.h['tasks:reopen'](hx.t.id, 'copilot')).toEqual({
      setup: false,
    });
    const task = hx.store.state.tasks[0];
    expect(task.terminals.map((d) => d.kind)).toEqual(['copilot', 'shell']);
    // The shell is the tab it had; nothing of the choice stays on the task.
    const shell = hx.before.find((d) => d.kind === 'shell')!;
    expect(task.terminals[1].id).toBe(shell.id);
    expect(task.reopenAgent).toBeUndefined();
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('reopens with the agent the task already had by resuming its tab', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    await hx.h['tasks:reopen'](hx.t.id, 'claude');
    expect(hx.store.state.tasks[0].terminals.map((d) => d.id)).toEqual(
      hx.before.map((d) => d.id),
    );
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('a reopen that makes the worktree again opens the chosen agent after setup', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: false });
    const done = hx.setupDone();
    expect(await hx.h['tasks:reopen'](hx.t.id, 'opencode')).toEqual({
      setup: true,
    });
    await done;
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('ready');
    expect(task.terminals.map((d) => d.kind)).toEqual(['opencode', 'shell']);
    expect(task.reopenAgent).toBeUndefined();
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('forgets why a task moved to an agent once it is reopened with another', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    const agentMoved = {
      from: 'codex',
      to: 'claude',
      vendor: 'openai',
      why: 'used',
    } as const;
    await hx.store.update((st) => {
      st.tasks[0].setup.agentMoved = agentMoved;
    });
    await hx.h['tasks:reopen'](hx.t.id, 'claude');
    expect(hx.store.state.tasks[0].setup.agentMoved).toEqual(agentMoved);
    await hx.terminals.killAllForTask(hx.t.id);
    await hx.store.update((st) => {
      st.tasks[0].status = 'done';
    });
    await hx.h['tasks:reopen'](hx.t.id, 'copilot');
    expect(hx.store.state.tasks[0].setup.agentMoved).toBeUndefined();
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('refuses a reopen with an agent it does not know', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    await expect(
      hx.h['tasks:reopen'](hx.t.id, 'gemini' as never),
    ).rejects.toThrow('Unknown agent');
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('reopening a task from before time tracking keeps creation to finish as its first period', async () => {
    const hx = await finished({ removeWorktree: false, deleteBranch: false });
    await hx.store.update((st) => {
      st.tasks[0].openPeriods = [];
    });
    const { createdAt, finishedAt } = hx.store.state.tasks[0];
    await hx.h['tasks:reopen'](hx.t.id);
    const periods = hx.store.state.tasks[0].openPeriods;
    expect(periods[0]).toEqual({ start: createdAt, end: finishedAt });
    expect(periods).toHaveLength(2);
    expect(periods[1].end).toBeNull();
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('does not run the Setup tab again when reopening a kept worktree', async () => {
    const hx = await finished(
      { removeWorktree: false, deleteBranch: false },
      {},
      { commands: [echoCmd('setup')] },
    );
    expect(hx.before.some((d) => d.setupCommands)).toBe(true);
    expect(await hx.h['tasks:reopen'](hx.t.id)).toEqual({ setup: false });
    expect(hx.store.state.tasks[0].terminals.map((d) => d.kind)).toEqual([
      'claude',
      'shell',
    ]);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('makes the worktree again from the local branch and runs the setup again', async () => {
    const hx = await finished(
      { removeWorktree: true, deleteBranch: false },
      {},
      { commands: [writeLineCmd('ok', 'ok.txt')] },
    );
    expect(existsSync(hx.t.worktreePath)).toBe(false);
    const oldSetupTab = hx.before.find((d) => d.setupCommands)!;
    expect(oldSetupTab).toBeDefined();
    const result = await reopenSetup(hx);
    expect(result.ok).toBe(true);
    expect(
      hx.store.state.tasks[0].openPeriods.map((p) => p.end === null),
    ).toEqual([false, true]);
    expect(existsSync(path.join(hx.t.worktreePath, 'feature.txt'))).toBe(true);
    await vi.waitFor(
      () =>
        expect(existsSync(path.join(hx.t.worktreePath, 'ok.txt'))).toBe(true),
      { timeout: 10_000 },
    );
    const tabs = hx.store.state.tasks[0].terminals;
    // A fresh Setup tab; the one from before Finish is not brought back.
    expect(tabs.filter((d) => d.setupCommands)).toHaveLength(1);
    expect(tabs.map((d) => d.id)).not.toContain(oldSetupTab.id);
    expect(hx.store.state.tasks[0]).toMatchObject({
      status: 'ready',
      reopen: null,
      extraWorkspaces: [],
      detachedPaths: [],
      homeDropped: false,
      connectionId: null,
      mainCheckoutEdits: [],
      environment: 'development',
      environmentUntil: null,
      pendingCleanup: [],
      finishedAt: null,
      baseSha: hx.t.baseSha ?? hx.store.state.tasks[0].baseSha,
    });
    expect(hx.store.state.tasks[0].terminals.map((d) => d.kind)).toEqual([
      'claude',
      'shell',
      'run',
    ]);
    expect(hx.calls.findLast((c) => c.flags.length > 0)?.flags[0]).toBe(
      '--resume',
    );
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('brings a deleted branch back from origin', async () => {
    const rec = recording();
    const hx = await harness(fakeCrypto(), { platform: rec.platform });
    addOrigin(hx.repo);
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    commitFile(t.worktreePath, 'pushed.txt', 'a\n', 'Pushed work');
    git(t.worktreePath, 'push', '-q', 'origin', t.branch);
    await hx.h['tasks:finish'](
      t.id,
      finishWith({ removeWorktree: true, deleteBranch: true }),
    );
    const finishedDone = hx.setupDone();
    expect(await hx.h['tasks:reopen'](t.id)).toEqual({ setup: true });
    expect(hx.store.state.tasks[0].reopen).toEqual({
      from: `origin/${t.branch}`,
    });
    expect((await finishedDone).ok).toBe(true);
    expect(existsSync(path.join(t.worktreePath, 'pushed.txt'))).toBe(true);
  });

  it('brings a deleted, unpushed branch back from its last commit', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: true });
    expect(await new GitClient().branchExists(hx.repo, hx.t.branch)).toBe(
      false,
    );
    const result = await reopenSetup(hx);
    expect(result.ok).toBe(true);
    expect(existsSync(path.join(hx.t.worktreePath, 'feature.txt'))).toBe(true);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('makes a branch that is gone for good again from its base (#178)', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: true });
    await hx.store.update((st) => {
      st.tasks[0].summary!.commits = [{ sha: 'f'.repeat(40), subject: 'x' }];
    });
    const base = git(
      hx.repo,
      'rev-parse',
      hx.store.state.tasks[0].baseSha ?? hx.store.state.tasks[0].baseRef,
    ).trim();
    const result = await reopenSetup(hx);
    expect(result.ok).toBe(true);
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('ready');
    expect(git(task.worktreePath, 'branch', '--show-current').trim()).toBe(
      task.branch,
    );
    expect(git(task.worktreePath, 'rev-parse', 'HEAD').trim()).toBe(base);
    await hx.terminals.killAllForTask(task.id);
  });

  it('makes the branch again from its base for a task finished before summaries (#178)', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: true });
    await hx.store.update((st) => {
      st.tasks[0].summary = null;
    });
    const result = await reopenSetup(hx);
    expect(result.ok).toBe(true);
    const task = hx.store.state.tasks[0];
    expect(git(task.worktreePath, 'branch', '--show-current').trim()).toBe(
      task.branch,
    );
    expect(existsSync(path.join(task.worktreePath, 'feature.txt'))).toBe(false);
    await hx.terminals.killAllForTask(task.id);
  });

  it('refuses when the branch and its base are gone, and the task stays done', async () => {
    const hx = await finished({ removeWorktree: true, deleteBranch: true });
    await hx.store.update((st) => {
      st.tasks[0].summary!.commits = [{ sha: 'f'.repeat(40), subject: 'x' }];
      st.tasks[0].baseSha = 'e'.repeat(40);
      st.tasks[0].baseRef = 'gone/base';
    });
    await expect(hx.h['tasks:reopen'](hx.t.id)).rejects.toThrow(
      `Branch ${hx.t.branch} cannot be restored`,
    );
    expect(hx.store.state.tasks[0].status).toBe('done');
    // Not left busy: a second try gives the same answer, not "Task is busy".
    await expect(hx.h['tasks:reopen'](hx.t.id)).rejects.toThrow(
      'cannot be restored',
    );
  });

  it('cancelling a failed reopen puts the task back to done and keeps it', async () => {
    const hx = await finished(
      { removeWorktree: true, deleteBranch: false },
      {},
      {
        beforeFinish: (t) =>
          commitFile(t.worktreePath, 'apm.yml', 'name: webshop\n'),
      },
    );
    hx.failSetup();
    const result = await reopenSetup(hx);
    expect(result.ok).toBe(false);
    expect(hx.store.state.tasks[0].status).toBe('setup-failed');
    await hx.h['tasks:cancelSetup'](hx.t.id);
    expect(hx.store.state.tasks).toHaveLength(1);
    expect(hx.store.state.tasks[0]).toMatchObject({
      status: 'done',
      reopen: null,
      extraWorkspaces: [],
      detachedPaths: [],
      homeDropped: false,
      connectionId: null,
      mainCheckoutEdits: [],
      environment: 'development',
      environmentUntil: null,
      pendingCleanup: [],
    });
    expect(
      hx.store.state.tasks[0].openPeriods.every((p) => p.end !== null),
    ).toBe(true);
    expect(existsSync(hx.t.worktreePath)).toBe(false);
    expect(await new GitClient().branchExists(hx.repo, hx.t.branch)).toBe(true);
  });

  it('continues the latest Claude session in the folder for a task finished before tabs were kept', async () => {
    const hx = await finished(
      { removeWorktree: false, deleteBranch: false },
      { claudeHasSessionsIn: () => true },
    );
    await hx.store.update((st) => {
      st.tasks[0].closedTerminals = [];
    });
    await hx.h['tasks:reopen'](hx.t.id);
    expect(hx.calls.at(-1)).toEqual({ context: null, flags: ['--continue'] });
    await hx.terminals.killAllForTask(hx.t.id);
  });
  /**
   * A task in `webshop` (home, no changes) plus a worktree on its branch in `api` with one commit, finished with
   * its worktrees removed and branches kept. `api`'s .shellie.yml copies .env and writes api.txt.
   */
  async function finishedMulti(
    o: {
      home?: 'keep' | 'drop';
      extra?: 'keep' | 'drop';
      apiSetup?: string[];
      /** Created without tabs; one Claude tab is opened by hand before Finish. */
      noInitialTabs?: boolean;
    } = {},
  ) {
    const rec = recording();
    const api = makeRepo('api');
    writeFileSync(path.join(api, '.env'), 'API=1');
    const apiSetup = o.apiSetup ?? [writeLineCmd('api', 'api.txt')];
    const hx = await harness(fakeCrypto(), {
      platform: rec.platform,
      claudeSessionExists: () => true,
      loadConfig: async (p) =>
        p === api
          ? { ...(await loadShellieConfig(p)), copy: ['.env'], setup: apiSetup }
          : loadShellieConfig(p),
    });
    // The copied .env is ignored, as in a real repo, so a home without commits can be dropped.
    commitFile(hx.repo, '.gitignore', '.env\n');
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({
        startClaude: !o.noInitialTabs,
        openShell: false,
        commands: [],
      }),
    );
    await done;
    if (o.noInitialTabs)
      await hx.h['terminals:open'](t.id, { kind: 'claude', label: 'Claude' });
    const added = await hx.h['repos:add'](api);
    const wt = path.join(path.dirname(api), 'api-wt');
    git(api, 'worktree', 'add', '-q', '-b', t.branch, wt, 'main');
    if (o.extra !== 'drop') commitFile(wt, 'api-work.txt', 'a\n', 'API work');
    await hx.store.update((st) => {
      st.tasks[0].extraWorkspaces.push({
        id: 'w2',
        repoId: added.id,
        branch: t.branch,
        worktreePath: wt,
        baseRef: 'main',
        baseSha: null,
        source: 'detected',
        summary: null,
        pullRequest: null,
        reopen: null,
        dropped: false,
      });
    });
    const before = hx.store.state.tasks[0].terminals;
    await hx.h['tasks:finish'](t.id, {
      ...finishWith({ removeWorktree: true, deleteBranch: false }),
      workspaces: [
        { workspaceId: 'home', action: o.home ?? 'keep' },
        { workspaceId: 'w2', action: o.extra ?? 'keep' },
      ],
    });
    expect(hx.store.state.tasks[0].status).toBe('done');
    expect(existsSync(t.worktreePath)).toBe(false);
    expect(existsSync(wt)).toBe(false);
    return { ...hx, ...rec, t, before, api, wt };
  }
  const extraOf = (hx: { store: TaskStore }) =>
    hx.store.state.tasks[0].extraWorkspaces[0];

  it('reopens every repo: reopen.from on each, both worktrees made again with their own setup', async () => {
    const hx = await finishedMulti();
    const done = hx.setupDone();
    expect(await hx.h['tasks:reopen'](hx.t.id)).toEqual({ setup: true });
    expect(hx.store.state.tasks[0].reopen).toEqual({ from: null });
    expect(extraOf(hx).reopen).toEqual({ from: null });
    expect((await done).ok).toBe(true);
    const state = await hx.h['tasks:setupState'](hx.t.id);
    expect(state!.steps.map((x) => x.def.label)).toEqual([
      'Restore worktree',
      'Copy local files',
      'Write task file',
      'Restore api worktree',
      'Copy local files (api)',
      writeLineCmd('api', 'api.txt'),
      'Restore terminals',
    ]);
    expect(existsSync(hx.t.worktreePath)).toBe(true);
    expect(existsSync(path.join(hx.wt, 'api-work.txt'))).toBe(true);
    expect(existsSync(path.join(hx.wt, '.env'))).toBe(true);
    expect(existsSync(path.join(hx.wt, 'api.txt'))).toBe(true);
    expect(existsSync(path.join(hx.t.worktreePath, 'api.txt'))).toBe(false);
    expect(hx.store.state.tasks[0]).toMatchObject({
      status: 'ready',
      reopen: null,
      finishedAt: null,
    });
    expect(extraOf(hx).reopen).toBeNull();
    expect(hx.calls.at(-1)?.flags).toEqual([
      '--resume',
      hx.before[0].sessionId,
      '--add-dir',
      hx.wt,
    ]);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('a dropped repo is not restored', async () => {
    const hx = await finishedMulti({ extra: 'drop' });
    expect(extraOf(hx).dropped).toBe(true);
    const done = hx.setupDone();
    await hx.h['tasks:reopen'](hx.t.id);
    expect(extraOf(hx).reopen).toBeNull();
    expect((await done).ok).toBe(true);
    const state = await hx.h['tasks:setupState'](hx.t.id);
    expect(state!.steps.map((x) => x.def.label)).toEqual([
      'Restore worktree',
      'Copy local files',
      'Write task file',
      'Restore terminals',
    ]);
    expect(existsSync(hx.wt)).toBe(false);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('a task whose home was dropped restores only the other repo, and Claude resumes there', async () => {
    const hx = await finishedMulti({ home: 'drop' });
    expect(hx.store.state.tasks[0].homeDropped).toBe(true);
    const spy = vi.spyOn(hx.terminals, 'spawn');
    const done = hx.setupDone();
    await hx.h['tasks:reopen'](hx.t.id);
    expect(hx.store.state.tasks[0].reopen).toBeNull();
    expect(extraOf(hx).reopen).toEqual({ from: null });
    expect((await done).ok).toBe(true);
    const state = await hx.h['tasks:setupState'](hx.t.id);
    expect(state!.steps.map((x) => x.def.label)).toEqual([
      'Restore api worktree',
      'Copy local files (api)',
      writeLineCmd('api', 'api.txt'),
      'Restore terminals',
    ]);
    expect(existsSync(hx.t.worktreePath)).toBe(false);
    expect(existsSync(path.join(hx.wt, 'api-work.txt'))).toBe(true);
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(spy.mock.calls.map((c) => c[0].cwd)).toEqual([hx.wt]);
    expect(hx.calls.at(-1)?.flags).toEqual([
      '--resume',
      hx.before[0].sessionId,
    ]);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('a task whose home was dropped is not "folder missing" once reopened', async () => {
    const hx = await finishedMulti({ home: 'drop' });
    const done = hx.setupDone();
    await hx.h['tasks:reopen'](hx.t.id);
    expect((await done).ok).toBe(true);
    expect(existsSync(hx.t.worktreePath)).toBe(false);
    const [view] = await hx.h['tasks:list']();
    expect(view.worktreeMissing).toBe(false);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('a dropped-home reopen of a task created without tabs brings back the tabs it had at Finish', async () => {
    const hx = await finishedMulti({ home: 'drop', noInitialTabs: true });
    expect(hx.before.map((d) => d.kind)).toEqual(['claude']);
    const done = hx.setupDone();
    await hx.h['tasks:reopen'](hx.t.id);
    expect((await done).ok).toBe(true);
    const state = await hx.h['tasks:setupState'](hx.t.id);
    expect(state!.steps.at(-1)!.def).toMatchObject({
      label: 'Restore terminals',
      detail: 'Claude',
    });
    // A reopen never touches the work item.
    expect(state!.steps.map((x) => x.def.kind)).not.toContain('workitem');
    expect(hx.store.state.tasks[0].terminals).toEqual(hx.before);
    expect(hx.calls.at(-1)?.flags).toEqual([
      '--resume',
      hx.before[0].sessionId,
    ]);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('names the repo whose branch cannot be restored', async () => {
    const hx = await finishedMulti();
    git(hx.api, 'branch', '-D', hx.t.branch);
    await hx.store.update((st) => {
      st.tasks[0].extraWorkspaces[0].summary = null;
      st.tasks[0].extraWorkspaces[0].baseSha = 'f'.repeat(40);
      st.tasks[0].extraWorkspaces[0].baseRef = 'gone/base';
    });
    await expect(hx.h['tasks:reopen'](hx.t.id)).rejects.toThrow(
      `api: branch ${hx.t.branch} cannot be restored`,
    );
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('a failing restore of a repo fails setup at its step, and Retry resumes there', async () => {
    const hx = await finishedMulti({ apiSetup: [failCmd(3)] });
    const failed = hx.setupDone();
    await hx.h['tasks:reopen'](hx.t.id);
    expect(await failed).toMatchObject({ ok: false, failedStep: 5 });
    expect(hx.store.state.tasks[0].status).toBe('setup-failed');
    const state = await hx.h['tasks:setupState'](hx.t.id);
    expect(state!.steps[5].def).toMatchObject({
      kind: 'command',
      detail: 'in api',
      workspaceId: 'w2',
    });
    // The repo's setup command is fixed; the retry starts at the failed step.
    const runSpy = vi.spyOn(hx.services.runner, 'run');
    const retried = hx.setupDone();
    hx.services.loadConfig = async (p) =>
      p === hx.api
        ? {
            ...(await loadShellieConfig(p)),
            copy: ['.env'],
            setup: [writeLineCmd('retried', 'api.txt')],
          }
        : loadShellieConfig(p);
    await hx.h['tasks:retrySetup'](hx.t.id);
    expect((await retried).ok).toBe(true);
    expect(runSpy.mock.calls[0][1].fromStep).toBe(5);
    expect(existsSync(path.join(hx.wt, 'api.txt'))).toBe(true);
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(extraOf(hx).reopen).toBeNull();
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it.each([
    ['nothing', false],
    ['only runs', true],
  ])(
    'a second repository with %s accepted is reopened without its page setup',
    async (_, runs) => {
      const hx = await finishedMulti();
      if (runs)
        await hx.services.repos.acceptCommands(extraOf(hx).repoId, { run: {} });
      hx.services.loadConfig = (p, opts) =>
        loadEffectiveConfig(
          p,
          {
            repos: () => hx.services.repos.list(),
            tasks: () => hx.store.state.tasks,
            pageSettings: (r) =>
              r.id === extraOf(hx).repoId
                ? { setupCommands: [writeLineCmd('page', 'page.txt')] }
                : null,
          },
          opts,
        );
      const done = hx.setupDone();
      await hx.h['tasks:reopen'](hx.t.id);
      expect((await done).ok).toBe(true);
      const state = await hx.h['tasks:setupState'](hx.t.id);
      expect(state!.steps.some((x) => x.def.kind === 'command')).toBe(false);
      expect(state!.steps.at(-1)).toMatchObject({
        status: 'warn',
        def: {
          label: "api's commands wait for someone to accept them in Shellie.",
        },
      });
      expect(existsSync(path.join(hx.wt, 'page.txt'))).toBe(false);
      await hx.terminals.killAllForTask(hx.t.id);
    },
  );

  it('cancelling a failed reopen removes every remade worktree and the task goes back to done', async () => {
    const hx = await finishedMulti({ apiSetup: [failCmd(3)] });
    const failed = hx.setupDone();
    await hx.h['tasks:reopen'](hx.t.id);
    expect((await failed).ok).toBe(false);
    expect(existsSync(hx.wt)).toBe(true);
    await hx.h['tasks:cancelSetup'](hx.t.id);
    expect(hx.store.state.tasks[0]).toMatchObject({
      status: 'done',
      reopen: null,
    });
    expect(extraOf(hx).reopen).toBeNull();
    expect(existsSync(hx.t.worktreePath)).toBe(false);
    expect(existsSync(hx.wt)).toBe(false);
    expect(await new GitClient().branchExists(hx.api, hx.t.branch)).toBe(true);
    expect(await new GitClient().branchExists(hx.repo, hx.t.branch)).toBe(true);
  });

  it('a kept home with a removed repo goes through setup for that repo only', async () => {
    const hx = await finishedMulti();
    git(hx.repo, 'worktree', 'add', '-q', hx.t.worktreePath, hx.t.branch);
    writeFileSync(path.join(hx.t.worktreePath, 'mine.txt'), 'x');
    const done = hx.setupDone();
    expect(await hx.h['tasks:reopen'](hx.t.id)).toEqual({ setup: true });
    expect(hx.store.state.tasks[0].reopen).toBeNull();
    expect((await done).ok).toBe(true);
    const state = await hx.h['tasks:setupState'](hx.t.id);
    expect(state!.steps[0].def.label).toBe('Restore api worktree');
    expect(existsSync(path.join(hx.wt, 'api-work.txt'))).toBe(true);
    expect(existsSync(path.join(hx.t.worktreePath, 'mine.txt'))).toBe(true);
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('reopens without setup when every repo kept its worktree', async () => {
    const hx = await finishedMulti();
    git(hx.repo, 'worktree', 'add', '-q', hx.t.worktreePath, hx.t.branch);
    git(hx.api, 'worktree', 'add', '-q', hx.wt, hx.t.branch);
    expect(await hx.h['tasks:reopen'](hx.t.id)).toEqual({ setup: false });
    expect(hx.store.state.tasks[0].status).toBe('ready');
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('refuses when every repo was removed without changes', async () => {
    const hx = await finishedMulti({ home: 'drop', extra: 'drop' });
    await expect(hx.h['tasks:reopen'](hx.t.id)).rejects.toThrow(
      'Nothing to reopen: every repo of this task was removed without changes',
    );
    expect(hx.store.state.tasks[0].status).toBe('done');
  });
});

describe('handlers: the brain at setup', () => {
  const recording = () => {
    const base = testPlatform();
    const calls: { prompt: string | null; flags: string[] }[] = [];
    const platform = {
      ...base,
      claudeCommand: (prompt: string | null, flags: string[] = []) => {
        calls.push({ prompt, flags });
        return base.runCommand(echoCmd('claude'));
      },
    };
    return { platform, calls };
  };

  /** A repo linked to a connection whose work item lives in project Acme Project. */
  async function brainSetup(over: Partial<Services> = {}) {
    const { platform, calls } = recording();
    const b = await brainServices();
    const hx = await harness(fakeCrypto(), {
      platform,
      brain: b.brain,
      ...over,
    });
    routeHealthyOrg(hx.server);
    const c = await hx.h['connections:save']({
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    await hx.services.repos.setWorkItemOnStart(hx.added.id, {
      moveToInProgress: false,
      assignToMe: false,
      stateOverrides: {},
    });
    vi.spyOn(
      adoClientOf(hx.services.trackers, c.id),
      'workItemDetails',
    ).mockResolvedValue({
      fields: {
        'System.Title': 'Show estimated delivery date',
        'System.TeamProject': 'Acme Project',
      },
      url: null,
      links: [],
      comments: [],
    });
    const create = async (over: Partial<CreateTaskInput> = {}) => {
      const done = hx.setupDone();
      const t = await hx.h['tasks:create'](
        hx.input({ openShell: false, startClaude: true, ...over }),
      );
      await done;
      const state = await hx.h['tasks:setupState'](t.id);
      const md = readFileSync(
        path.join(t.worktreePath, '.shellie', 'task.md'),
        'utf8',
      );
      return { t, state, md };
    };
    return { hx, b, c, calls, create };
  }

  it('setup with a brain appends the Context section and passes --add-dir', async () => {
    const { b, c, calls, create, hx } = await brainSetup();
    const brain = await b.add({
      connectionId: c.id,
      project: 'Acme Project',
      index: '# Index\n\n- [Scope](wiki/scope.md)\n',
    });
    const { t, state, md } = await create();
    expect(md).toContain(
      `## Context: Acme\nThe project's brain is at ${brain.path}. Read-only for this task: read pages, do not edit them.`,
    );
    expect(md).toContain('- [Scope](wiki/scope.md)');
    const step = state?.steps.find((s) => s.def.kind === 'brain');
    expect(step).toMatchObject({
      status: 'done',
      def: { label: 'Brain context', detail: 'Acme' },
    });
    // The project learned from the work item is stored on the task.
    expect(hx.store.state.tasks[0].workItem?.project).toBe('Acme Project');
    const flags = calls.at(-1)!.flags;
    const at = flags.indexOf('--add-dir');
    expect(flags.slice(at, at + 2)).toEqual(['--add-dir', brain.path]);
    // Claude starts knowing where the brain is and when to use it, without the user asking (#289).
    expect(calls.at(-1)!.prompt).toContain(
      `The project's brain (Acme) is at ${brain.path}, read-only: what the project knows`,
    );
    // No brain agent was made here, so none is named and no plugin is passed.
    expect(calls.at(-1)!.prompt).not.toContain('shellie:brain');
    expect(flags).not.toContain('--plugin-dir');
    await hx.terminals.killAllForTask(t.id);
  });

  it('an OpenCode tab gets the brain folder in its env context, only while the option is on', async () => {
    const ctxs: { kind: string; brainDir?: string; worktrees?: string[] }[] =
      [];
    const { b, c, create, hx } = await brainSetup({
      terminalEnv: (def, ctx) => {
        ctxs.push({ kind: def.kind, ...ctx });
        return {};
      },
    });
    const brain = await b.add({ connectionId: c.id, project: 'Acme Project' });
    const on = await create({ openOpencode: true });
    const forKind = (k: string) => ctxs.filter((x) => x.kind === k).at(-1);
    expect(forKind('opencode')?.brainDir).toBe(brain.path);
    // OpenCode matches edit rules by the path from the tab's folder (as given and real).
    expect(forKind('opencode')?.worktrees).toEqual(
      folderPaths(on.t.worktreePath),
    );
    expect(forKind('claude')?.brainDir).toBeUndefined();
    await b.brain.store.patch(brain.id, {
      options: { ...brain.options, addDirForClaude: false },
    });
    ctxs.length = 0;
    const tab = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'opencode',
    )!;
    await hx.h['terminals:restart'](tab.id);
    expect(forKind('opencode')).toBeDefined();
    expect(forKind('opencode')?.brainDir).toBeUndefined();
    await hx.terminals.killAllForTask(on.t.id);
  });

  it('an OpenCode tab gets the same task context Claude starts with, brain included', async () => {
    const ctxs: { kind: string; context?: string }[] = [];
    const { b, c, calls, create, hx } = await brainSetup({
      terminalEnv: (def, ctx) => {
        ctxs.push({ kind: def.kind, ...ctx });
        return {};
      },
    });
    const brain = await b.add({ connectionId: c.id, project: 'Acme Project' });
    const { t } = await create({ openOpencode: true });
    const context = ctxs.filter((x) => x.kind === 'opencode').at(-1)?.context;
    expect(context).toContain('The details are in .shellie/task.md.');
    expect(context).toContain(`The project's brain (Acme) is at ${brain.path}`);
    // The same text, but for the name of the brain agent: OpenCode has it in its config, this Claude tab has none.
    expect(context).toContain(
      'For a question the brain may answer, ask the brain agent:',
    );
    expect(
      context!.replace(
        ' For a question the brain may answer, ask the brain agent: it reads the brain for you and answers with the file paths it used.',
        '',
      ),
    ).toBe(calls.at(-1)!.prompt);
    // Only OpenCode gets it through its env: Claude has it in its system prompt.
    expect(
      ctxs.filter((x) => x.kind === 'claude').at(-1)?.context,
    ).toBeUndefined();
    await hx.terminals.killAllForTask(t.id);
  });

  it('a Claude tab gets the brain agent as a plugin folder and is told its name', async () => {
    const made: string[] = [];
    const { b, c, calls, create, hx } = await brainSetup({
      brainAgentPlugin: (brain) => {
        made.push(brain.id);
        return `/plugins/${brain.id}`;
      },
    });
    const brain = await b.add({ connectionId: c.id, project: 'Acme Project' });
    const { t } = await create();
    const flags = calls.at(-1)!.flags;
    const at = flags.indexOf('--plugin-dir');
    expect(flags.slice(at, at + 2)).toEqual([
      '--plugin-dir',
      `/plugins/${brain.id}`,
    ]);
    expect(made).toContain(brain.id);
    expect(calls.at(-1)!.prompt).toContain(
      'For a question the brain may answer, ask the shellie:brain agent:',
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it('a Claude tab starts without the brain agent when its folder could not be written', async () => {
    const { b, c, calls, create, hx } = await brainSetup({
      brainAgentPlugin: () => null,
    });
    await b.add({ connectionId: c.id, project: 'Acme Project' });
    const { t } = await create();
    expect(calls.at(-1)!.flags).not.toContain('--plugin-dir');
    expect(calls.at(-1)!.prompt).not.toContain('shellie:brain');
    expect(calls.at(-1)!.flags).toContain('--add-dir');
    await hx.terminals.killAllForTask(t.id);
  });

  it("a Claude tab started with the repo's own command gets no brain agent", async () => {
    const { b, c, calls, create, hx } = await brainSetup({
      brainAgentPlugin: () => '/plugins/x',
    });
    await b.add({ connectionId: c.id, project: 'Acme Project' });
    // What the repo's own command runs may not be a Claude Code that knows the flag.
    await hx.h['repos:setAgentCommands'](hx.added.id, {
      claude: 'my-claude --wrapped',
    });
    const { t } = await create();
    expect(calls.at(-1)!.flags).not.toContain('--plugin-dir');
    expect(calls.at(-1)!.prompt).not.toContain('shellie:brain');
    expect(calls.at(-1)!.flags).toContain('--add-dir');
    await hx.terminals.killAllForTask(t.id);
  });

  it('an OpenCode tab gets the brain agent for its config', async () => {
    const ctxs: {
      kind: string;
      brainAgent?: {
        description: string;
        prompt: string;
        model: string | null;
      };
    }[] = [];
    const { b, c, create, hx } = await brainSetup({
      terminalEnv: (def, ctx) => {
        ctxs.push({ kind: def.kind, ...ctx });
        return {};
      },
    });
    const brain = await b.add({ connectionId: c.id, project: 'Acme Project' });
    const { t } = await create({ openOpencode: true });
    const agent = ctxs.filter((x) => x.kind === 'opencode').at(-1)?.brainAgent;
    expect(agent?.description).toContain("the project's brain (Acme)");
    expect(agent?.prompt).toContain(`the brain in the folder ${brain.path}`);
    // The brain runs on Claude Code here: the helper takes the tab's own model.
    expect(agent?.model).toBeNull();
    expect(
      ctxs.filter((x) => x.kind === 'claude').at(-1)?.brainAgent,
    ).toBeUndefined();
    await hx.terminals.killAllForTask(t.id);
  });

  it('names the brain in the recorded summary when the work item project is known', async () => {
    const { b, c, create, hx } = await brainSetup();
    await b.add({ connectionId: c.id, project: 'Acme Project' });
    const known = await create({
      workItem: { ...hx.input().workItem!, project: 'Acme Project' },
    });
    expect(known.t.setup.summary?.brain).toBe('Acme');
    await hx.terminals.killAllForTask(known.t.id);
  });

  it('setup without a brain is unchanged', async () => {
    const { b, c, calls, create, hx } = await brainSetup();
    // A brain of another project does not count.
    await b.add({ connectionId: c.id, project: 'Other' });
    const { t, state, md } = await create();
    expect(md).not.toContain('## Context');
    expect(state?.steps.map((s) => s.def.kind)).not.toContain('brain');
    expect(calls.at(-1)!.flags).not.toContain('--add-dir');
    await hx.terminals.killAllForTask(t.id);
  });

  it("a task without a work item gets its connection project's brain (#359)", async () => {
    const { b, c, calls, create, hx } = await brainSetup();
    const brain = await b.add({ connectionId: c.id, project: 'Shellie' });
    const { t, state, md } = await create({
      workItem: null,
      name: 'Loose task',
    });
    expect(md).toContain(
      `## Context: Acme\nThe project's brain is at ${brain.path}.`,
    );
    expect(state?.steps.find((s) => s.def.kind === 'brain')).toMatchObject({
      status: 'done',
    });
    expect(calls.at(-1)!.flags).toContain('--add-dir');
    expect(t.setup.summary?.brain).toBe('Acme');
    expect((await hx.h['brain:forTask'](t.id))?.id).toBe(brain.id);
    await hx.terminals.killAllForTask(t.id);
  });

  it("reading:get names the open task's work item on the long read it bears on", async () => {
    const { b, c, create, hx } = await brainSetup();
    expect(await hx.h['reading:get']()).toEqual([]);
    const brain = await b.add({
      connectionId: c.id,
      project: 'Acme Project',
    });
    mkdirSync(path.join(brain.path, 'reads'), { recursive: true });
    writeFileSync(
      path.join(brain.path, 'reads', 'delivery.md'),
      '---\ntitle: The estimated delivery date\nsummary: Where the date comes from.\nwritten: 2026-11-09\n---\n\n# The estimated delivery date\n\nA promise.\n',
    );
    const { t } = await create();
    const list = await hx.h['reading:get']();
    expect(list.map((r) => r.brainId)).toEqual([brain.id]);
    expect(list[0].reads.map((r) => [r.path, r.work])).toEqual([
      [
        'reads/delivery.md',
        [{ id: 48231, title: 'Show estimated delivery date' }],
      ],
    ]);
    await hx.terminals.killAllForTask(t.id);
  });

  it('leaves out what the brain options turn off', async () => {
    const { b, c, calls, create, hx } = await brainSetup();
    await b.add({
      connectionId: c.id,
      project: 'Acme Project',
      options: { contextInTaskMd: false, addDirForClaude: false },
    });
    const { t, state, md } = await create();
    expect(md).not.toContain('## Context');
    expect(state?.steps.map((s) => s.def.kind)).not.toContain('brain');
    expect(calls.at(-1)!.flags).not.toContain('--add-dir');
    expect(calls.at(-1)!.prompt).not.toContain('brain');
    await hx.terminals.killAllForTask(t.id);
  });

  it('starting a task does not refresh a Confluence wiki', async () => {
    const { b, c, create, hx } = await brainSetup();
    // Nobody is signed in here: a refresh would fail, and say so.
    await b.add({
      connectionId: c.id,
      project: 'Acme Project',
      index: '# Index\n',
      confluence: {
        kind: 'confluence',
        siteUrl: 'https://acme.atlassian.net',
        spaceId: '1',
        spaceKey: 'HB',
        spaceName: 'Handbook',
        rootPageId: null,
        rootTitle: null,
      },
    });
    const { t, state, md } = await create();
    const step = state?.steps.find((s) => s.def.kind === 'brain');
    expect(step?.status).toBe('done');
    expect(step?.detail ?? '').not.toContain('not refreshed');
    expect(md).toContain('## Context: Acme');
    await hx.terminals.killAllForTask(t.id);
  });

  it('a wiki that cannot be refreshed is a warning; the context is still added', async () => {
    // real git: the wiki mirror is a clone made with git
    realGit();
    const { b, c, create, hx } = await brainSetup();
    await b.add({
      connectionId: c.id,
      project: 'Acme Project',
      index: '# Index\n',
      wiki: {
        wikiId: 'w1',
        wikiName: 'Acme.wiki',
        type: 'projectWiki',
        repositoryId: 'r1',
        gitUrl: `${hx.server.url}/unreliablewitness/Acme/_git/Acme.wiki`,
        version: 'wikiMaster',
        mappedPath: '/',
        rootPath: '/',
      },
    });
    const { t, state, md } = await create();
    expect(state?.steps.find((s) => s.def.kind === 'brain')).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(/^brain not refreshed: /),
    });
    expect(md).toContain('## Context: Acme');
    await hx.terminals.killAllForTask(t.id);
  });
});

describe('handlers: a task without a repo (#225)', () => {
  async function noRepoSetup() {
    const base = testPlatform();
    const calls: { prompt: string | null; flags: string[] }[] = [];
    const platform = {
      ...base,
      claudeCommand: (prompt: string | null, flags: string[] = []) => {
        calls.push({ prompt, flags });
        return base.runCommand(echoCmd('claude'));
      },
    };
    const b = await brainServices();
    const hx = await harness(fakeCrypto(), { platform, brain: b.brain });
    routeHealthyOrg(hx.server);
    const c = await hx.h['connections:save']({
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    const spies = (
      ['fetch', 'worktreeAdd', 'branchExists', 'validBranchName'] as const
    ).map((m) => vi.spyOn(hx.services.git, m));
    const create = async (over: Partial<CreateTaskInput> = {}) => {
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
          startClaude: true,
          openShell: true,
          ...over,
        }),
      );
      const finished = await done;
      return { t, finished, state: await hx.h['tasks:setupState'](t.id) };
    };
    return { hx, b, c, calls, spies, create };
  }

  it('makes a scratch folder with task.md and the tabs, without git', async () => {
    const { hx, b, calls, spies, create } = await noRepoSetup();
    const { t, finished, state } = await create();
    expect(finished.ok).toBe(true);
    expect(t).toMatchObject({ repoId: null, branch: '', baseRef: '' });
    expect(t.worktreePath).toBe(
      path.join(b.brain.userData, 'scratch', 'ask-the-brain'),
    );
    expect(state?.steps.map((s) => s.def.label)).toEqual([
      'Create folder',
      'Write task file',
      'Start terminals',
    ]);
    const md = readFileSync(
      path.join(t.worktreePath, '.shellie', 'task.md'),
      'utf8',
    );
    expect(md).toContain('# Task: Ask the brain');
    expect(md).toContain('(no repo)');
    expect(md).not.toContain('Branch');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('ready');
    expect(task.terminals.map((d) => d.kind)).toEqual(['claude', 'shell']);
    expect(calls.at(-1)!.prompt).toMatch(/without a repo/);
    expect(calls.at(-1)!.prompt).not.toMatch(/worktree add/);
    expect(calls.at(-1)!.flags).not.toContain('--add-dir');
    // Nothing scans for other repos or looks for git changes.
    expect(await hx.h['tasks:scanWorkspaces'](t.id)).toEqual([]);
    await hx.terminals.killAllForTask(t.id);
  });

  it('gives a second task with the same name its own folder', async () => {
    const { hx, b, create } = await noRepoSetup();
    const first = await create();
    const second = await create();
    expect(second.finished.ok).toBe(true);
    expect(first.t.worktreePath).toBe(
      path.join(b.brain.userData, 'scratch', 'ask-the-brain'),
    );
    expect(second.t.worktreePath).not.toBe(first.t.worktreePath);
    expect(second.t.worktreePath).toMatch(/scratch[\\/]ask-the-brain-/);
    expect(second.t.slug).toBe(path.basename(second.t.worktreePath));
    await hx.terminals.killAllForTask(first.t.id);
    await hx.terminals.killAllForTask(second.t.id);
  });

  it("gives Claude the project's brain without a work item", async () => {
    const { b, c, calls, create, hx } = await noRepoSetup();
    const brain = await b.add({
      connectionId: c.id,
      project: 'Shellie',
      index: '# Index\n\n- [Scope](wiki/scope.md)\n',
    });
    const { t, state } = await create();
    expect(state?.steps.find((s) => s.def.kind === 'brain')).toMatchObject({
      status: 'done',
    });
    const md = readFileSync(
      path.join(t.worktreePath, '.shellie', 'task.md'),
      'utf8',
    );
    expect(md).toContain('## Context: Acme');
    const flags = calls.at(-1)!.flags;
    const at = flags.indexOf('--add-dir');
    expect(flags.slice(at, at + 2)).toEqual(['--add-dir', brain.path]);
    expect((await hx.h['brain:forTask'](t.id))?.id).toBe(brain.id);
    await hx.terminals.killAllForTask(t.id);
  });

  it('finishes without git, deletes the folder when asked and cannot be reopened', async () => {
    const { create, hx, spies } = await noRepoSetup();
    const { t } = await create();
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: false,
    });
    const done = hx.store.state.tasks[0];
    expect(done.status).toBe('done');
    expect(done.terminals).toEqual([]);
    expect(existsSync(t.worktreePath)).toBe(false);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    await expect(hx.h['tasks:reopen'](t.id)).rejects.toThrow(
      'A task without a repo cannot be reopened',
    );
  });

  it('keeps the folder at Finish unless asked, and Discard deletes it', async () => {
    const { create, hx } = await noRepoSetup();
    const kept = await create({ name: 'Keep notes' });
    await hx.h['tasks:finish'](kept.t.id, {
      closeTerminals: true,
      removeWorktree: false,
      deleteBranch: false,
    });
    expect(existsSync(kept.t.worktreePath)).toBe(true);
    const gone = await create({ name: 'Throw away' });
    await hx.h['tasks:discard'](gone.t.id);
    expect(existsSync(gone.t.worktreePath)).toBe(false);
    expect(hx.store.state.tasks.map((x) => x.id)).toEqual([kept.t.id]);
  });
});

describe('handlers: task folders (project step 3)', () => {
  /** A data folder whose projects are `workspaces/shellie` and `workspaces/other`, two connections, the repo on the first. */
  async function folderSetup(
    o: { repoConnection?: boolean; over?: Partial<Services> } = {},
  ) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-root-'));
    const projectOf = new Map<string, string>();
    const hx = await harness(fakeCrypto(), {
      ...o.over,
      dataRoot: root,
      projectFolder: async (connectionId) => {
        const name = projectOf.get(connectionId);
        if (!name) return null;
        const folder = path.join(root, 'workspaces', name);
        mkdirSync(folder, { recursive: true });
        return folder;
      },
    });
    routeHealthyOrg(hx.server);
    hx.server.route('GET', '/unreliablewitness/_apis/projects/Other', {
      body: { name: 'Other' },
    });
    const c = await hx.h['connections:save']({
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    const c2 = await hx.h['connections:save']({
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Other',
      pat: 'p',
    });
    projectOf.set(c.id, 'shellie');
    projectOf.set(c2.id, 'other');
    if (o.repoConnection !== false) {
      await hx.h['repos:setConnection'](hx.added.id, c.id);
      await hx.services.repos.setWorkItemOnStart(hx.added.id, {
        moveToInProgress: false,
        assignToMe: false,
        stateOverrides: {},
      });
    }
    const create = async (over: Partial<CreateTaskInput> = {}) => {
      const done = hx.setupDone();
      const t = await hx.h['tasks:create'](
        hx.input({ openShell: false, ...over }),
      );
      const finished = await done;
      return { t, finished };
    };
    const tasksDir = (project: string) =>
      path.join(root, 'workspaces', project, 'tasks');
    return { hx, c, c2, root, create, tasksDir };
  }

  it('makes a task of a project in its task folder, with task.md beside the worktree and no git exclude', async () => {
    const { hx, create, tasksDir } = await folderSetup();
    const { t, finished } = await create();
    expect(finished.ok).toBe(true);
    const folder = path.join(tasksDir('shellie'), '48231-show-estimated');
    expect(t.taskFolder).toBe(folder);
    expect(t.worktreePath).toBe(path.join(folder, 'webshop'));
    expect(git(t.worktreePath, 'branch', '--show-current').trim()).toBe(
      t.branch,
    );
    expect(
      readFileSync(path.join(folder, '.shellie', 'task.md'), 'utf8'),
    ).toContain('48231');
    expect(existsSync(path.join(t.worktreePath, '.shellie'))).toBe(false);
    const exclude = path.join(hx.repo, '.git', 'info', 'exclude');
    expect(
      existsSync(exclude) ? readFileSync(exclude, 'utf8') : '',
    ).not.toContain('.shellie/');
    // The copied .env still lands in the worktree.
    expect(existsSync(path.join(t.worktreePath, '.env'))).toBe(true);
  });

  it("gives the work item's connection the task folder when it differs from the repository's", async () => {
    const { c2, create, tasksDir } = await folderSetup();
    const { t } = await create({ connectionId: c2.id });
    expect(path.dirname(t.taskFolder!)).toBe(tasksDir('other'));
    expect(path.dirname(t.worktreePath)).toBe(t.taskFolder);
  });

  it('gives a second task with the same slug its own task folder', async () => {
    const { create, tasksDir } = await folderSetup();
    const first = await create();
    const second = await create({ branch: 'feature/48231-again' });
    expect(second.finished.ok).toBe(true);
    expect(path.basename(first.t.taskFolder!)).toBe('48231-show-estimated');
    expect(second.t.taskFolder).toBe(
      path.join(tasksDir('shellie'), '48231-show-estimat-2'),
    );
  });

  it('gives two tasks of one title made at the same time their own task folders', async () => {
    const { hx, c, tasksDir } = await folderSetup();
    const both = hx.setupDone().then(() => hx.setupDone());
    const made = await Promise.all(
      [1, 2].map(() =>
        hx.h['tasks:create'](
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
        ),
      ),
    );
    await both;
    expect(made.map((t) => t.taskFolder).sort()).toEqual([
      path.join(tasksDir('shellie'), 'ask-the-brain'),
      path.join(tasksDir('shellie'), 'ask-the-brain-2'),
    ]);
  });

  it('keeps the old layout for a repository without a connection', async () => {
    const { hx, create } = await folderSetup({ repoConnection: false });
    const { t, finished } = await create();
    expect(finished.ok).toBe(true);
    expect(t.taskFolder).toBeNull();
    expect(t.worktreePath).toBe(path.join(worktreeRoot(hx.repo), t.slug));
    expect(existsSync(path.join(t.worktreePath, '.shellie', 'task.md'))).toBe(
      true,
    );
    expect(
      readFileSync(path.join(hx.repo, '.git', 'info', 'exclude'), 'utf8'),
    ).toContain('.shellie/');
  });

  it('puts a task without a repository of a project in the bare task folder', async () => {
    const { c, create, tasksDir } = await folderSetup();
    const { t, finished } = await create({
      repoId: null,
      connectionId: c.id,
      name: 'Ask the brain',
      workItem: null,
      branch: '',
      baseRef: '',
      copy: false,
    });
    expect(finished.ok).toBe(true);
    const folder = path.join(tasksDir('shellie'), 'ask-the-brain');
    expect(t.taskFolder).toBe(folder);
    expect(t.worktreePath).toBe(folder);
    expect(
      readFileSync(path.join(folder, '.shellie', 'task.md'), 'utf8'),
    ).toContain('# Task: Ask the brain');
  });

  it('removes the task folder at Finish once its worktree is gone', async () => {
    const { hx, create } = await folderSetup();
    const { t } = await create();
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: true,
      confirmDiscardUnsaved: true,
    });
    expect(hx.store.state.tasks[0].status).toBe('done');
    expect(hx.store.state.tasks[0].pendingCleanup).toEqual([]);
    expect(existsSync(t.worktreePath)).toBe(false);
    expect(existsSync(t.taskFolder!)).toBe(false);
  });

  it("removes the home worktree with its own folder's git and leaves that folder alone", async () => {
    const { hx, create } = await folderSetup();
    const { t } = await create();
    expect(hx.services.repos.get(t.repoId!).managed).toBe(false);
    const before = readdirSync(hx.repo).sort();
    // git lists worktrees by their long real path with forward slashes, while the temp folder may be a short 8.3 name
    // on Windows or a symlink on macOS: compare the part below the data folder, which is the same in both forms.
    const listed = t.worktreePath.split(/[\\/]/).slice(-3).join('/');
    const list = () => git(hx.repo, 'worktree', 'list').replace(/\\/g, '/');
    expect(list()).toContain(listed);
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: true,
      confirmDiscardUnsaved: true,
    });
    expect(existsSync(t.worktreePath)).toBe(false);
    expect(existsSync(t.taskFolder!)).toBe(false);
    expect(existsSync(hx.repo)).toBe(true);
    expect(readdirSync(hx.repo).sort()).toEqual(before);
    expect(list()).not.toContain(listed);
    expect(git(hx.repo, 'branch', '--list', t.branch).trim()).toBe('');
  });

  it('keeps the task folder when Finish keeps the worktree', async () => {
    const { hx, create } = await folderSetup();
    const { t } = await create();
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: false,
      deleteBranch: false,
    });
    expect(existsSync(t.worktreePath)).toBe(true);
    expect(existsSync(path.join(t.taskFolder!, '.shellie', 'task.md'))).toBe(
      true,
    );
  });

  it('removes the task folder when its setup is cancelled or the task is discarded', async () => {
    const { hx, create } = await folderSetup();
    hx.failSetup();
    const failed = await create();
    expect(failed.finished.ok).toBe(false);
    await hx.h['tasks:cancelSetup'](failed.t.id);
    expect(existsSync(failed.t.taskFolder!)).toBe(false);
    hx.fixSetup();
    const { t } = await create({ branch: 'feature/48231-other' });
    await hx.h['tasks:discard'](t.id, true);
    expect(existsSync(t.taskFolder!)).toBe(false);
  });

  it('leaves <repo>.worktrees as today when an old task finishes', async () => {
    const { hx, create } = await folderSetup({ repoConnection: false });
    const { t } = await create();
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: true,
      confirmDiscardUnsaved: true,
    });
    expect(existsSync(t.worktreePath)).toBe(false);
    expect(existsSync(worktreeRoot(hx.repo))).toBe(true);
  });

  it("writes an old task's task.md in its worktree when it is reopened", async () => {
    const { hx, create } = await folderSetup({ repoConnection: false });
    const { t } = await create();
    commitFile(t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: false,
      confirmDiscardUnsaved: true,
    });
    const done = hx.setupDone();
    await hx.h['tasks:reopen'](t.id);
    expect((await done).ok).toBe(true);
    expect(existsSync(path.join(t.worktreePath, '.shellie', 'task.md'))).toBe(
      true,
    );
    await hx.terminals.killAllForTask(t.id);
  });
  /** A task-folder setup whose Claude and OpenCode tabs are recorded: flags, settings asked for and OpenCode's env. */
  async function agentSetup(o: { repoConnection?: boolean } = {}) {
    const base = testPlatform();
    const calls: { flags: string[] }[] = [];
    const settings: { deny?: string[]; additionalDirectories?: string[] }[] =
      [];
    const envCtx: {
      kind: string;
      folders?: { read: string[]; denyEdit: string[]; denyRead: string[] };
      denyPaths?: string[];
    }[] = [];
    const setup = await folderSetup({
      ...o,
      over: {
        platform: {
          ...base,
          claudeCommand: (_prompt: string | null, flags: string[] = []) => {
            calls.push({ flags });
            return base.runCommand(echoCmd('claude'));
          },
        },
        claudeThemeSettings: (x) => {
          settings.push(x);
          return '/cfg/claude-settings.json';
        },
        terminalEnv: (def, ctx) => {
          envCtx.push({ kind: def.kind, ...ctx });
          return {};
        },
      },
    });
    return { ...setup, calls, settings, envCtx };
  }

  it("lets a task folder's agents read the task folder, repos/ and own folders, and edit only the task folder", async () => {
    const { hx, root, create, calls, settings, envCtx } = await agentSetup();
    const repos = path.join(root, 'workspaces', 'shellie', 'repos');
    mkdirSync(repos, { recursive: true });
    const { t } = await create({ startClaude: true, openOpencode: true });
    const claude = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'claude',
    )!;
    await hx.h['terminals:restart'](claude.id);
    const asked = settings.at(-1)!;
    const own = hx.added.path;
    expect(asked.additionalDirectories).toEqual([t.taskFolder, repos, own]);
    expect(asked.deny).toEqual(
      expect.arrayContaining(editDenyRulesFor([repos, own])),
    );
    expect(
      asked.deny!.some(
        (r) => r.startsWith('Edit(') && r.includes(t.taskFolder!),
      ),
    ).toBe(false);
    expect(calls.at(-1)!.flags).toContain('--settings');
    expect(calls.at(-1)!.flags).not.toContain('--add-dir');
    // OpenCode gets the same folders through its config.
    const oc = envCtx.filter((c) => c.kind === 'opencode').at(-1);
    expect(oc?.folders).toEqual({
      read: [t.taskFolder, repos, own],
      denyEdit: [repos, own, ...localFolders(root)],
      denyRead: localFolders(root),
    });
    expect(envCtx.find((c) => c.kind === 'shell')?.folders).toBeUndefined();
    await hx.terminals.killAllForTask(t.id);
  });

  /** The project's `local` folder, as given and as the disk has it. */
  const localFolders = (root: string) => {
    const project = path.join(root, 'workspaces', 'shellie');
    return [...new Set([project, realpathSync(project)])].map((p) =>
      path.join(p, 'local'),
    );
  };

  it('keeps agents out of the files Shellie keeps for its clones', async () => {
    const { hx, root, create, settings } = await agentSetup();
    const { t } = await create({ startClaude: true });
    const asked = settings.at(-1)!;
    // Also before the folder is there: a file may be chosen while the agent runs.
    for (const local of localFolders(root)) {
      expect(existsSync(local)).toBe(false);
      expect(asked.deny).toEqual(
        expect.arrayContaining([
          ...folderDenyRules(local),
          ...editDenyRulesFor([local]),
        ]),
      );
      expect(asked.additionalDirectories).not.toContain(local);
    }
    await hx.terminals.killAllForTask(t.id);
  });

  it('keeps agents out of the clones’ own copied files, and from a file or a folder while Shellie does not know which', async () => {
    // real git: clones the repository with git
    realGit();
    const { hx, root, c, create, settings, envCtx } = await agentSetup();
    const repos = path.join(root, 'workspaces', 'shellie', 'repos');
    mkdirSync(repos, { recursive: true });
    const api = makeRepo('api');
    commitFile(api, '.shellie.yml', 'copy: [.env, tracked.txt]\n');
    commitFile(api, 'tracked.txt', 'x\n');
    git(repos, 'clone', '-q', api, 'api');
    await hx.services.repos.addManaged(path.join(repos, 'api'), c.id);
    const { t } = await create({ startClaude: true, openOpencode: true });
    const oc = envCtx.filter((x) => x.kind === 'opencode').at(-1)!;
    for (const folder of [t.taskFolder!, repos])
      for (const dir of [false, true]) {
        const env = [{ path: '.env', dir }];
        expect(settings.at(-1)!.deny).toEqual(
          expect.arrayContaining(taskFolderCopyDenyRules(folder, env)),
        );
        expect(oc.denyPaths).toEqual(
          expect.arrayContaining(taskFolderCopyTargets(folder, env)),
        );
      }
    expect(oc.denyPaths!.some((p) => p.includes('tracked.txt'))).toBe(false);
    await hx.terminals.killAllForTask(t.id);
  });

  it('a registered repository whose folder is gone does not stop the agent tabs of its project', async () => {
    const { hx, c, create } = await agentSetup();
    const gone = makeRepo('gone');
    const goneRepo = await hx.h['repos:add'](gone);
    await hx.h['repos:setConnection'](goneRepo.id, c.id);
    rmSync(gone, { recursive: true });
    const webPage =
      '---\ntype: shellieRepository\naddress: https://github.com/acme/web\nrole: work\ndefaultBranch: main\nsetupCommands: [make]\n---\n';
    const pageSettings = pageSettingsOf({
      brainDirOf: () => '/brain',
      remoteUrl: gitRemoteUrl(hx.services.git),
      pages: async () => ({
        project: null,
        repositories: new Map([['wiki/shellie-repo-acme-web.md', webPage]]),
      }),
    });
    hx.services.loadConfig = (p, opts) =>
      loadEffectiveConfig(
        p,
        {
          repos: () => hx.services.repos.list(),
          tasks: () => hx.store.state.tasks,
          pageSettings,
        },
        opts,
      );
    const { t } = await create({ startClaude: true });
    await hx.h['terminals:open'](t.id, {
      kind: 'claude',
      label: 'Claude Code',
    });
    expect(
      hx.store.state.tasks[0].terminals.filter((x) => x.kind === 'claude'),
    ).toHaveLength(2);
    await hx.terminals.killAllForTask(t.id);
  });

  it('while the settings in the project cannot be read, agents are kept from the stored page list, and do not start without one', async () => {
    const { hx, c, create, settings } = await agentSetup();
    const api = makeRepo('api');
    const apiRepo = await hx.h['repos:add'](api);
    await hx.h['repos:setConnection'](apiRepo.id, c.id);
    // As a launch finds it: the list is on the record, nothing was read yet.
    await hx.services.repos.setPageSeen(apiRepo.id, ['app.local']);
    await hx.h['repos:setOverride'](apiRepo.id, 'copy', ['mine.local']);
    const why = "Shellie could not read api's settings in the project. X.";
    const load = hx.services.loadConfig;
    hx.services.loadConfig = (p, opts) =>
      p === api
        ? loadEffectiveConfig(
            p,
            {
              repos: () => hx.services.repos.list(),
              tasks: () => [],
              pageSettings: () => ({ unreadable: why }),
            },
            opts,
          )
        : load(p, opts);
    const { t } = await create({ startClaude: true });
    expect(settings.at(-1)!.deny).toEqual(
      expect.arrayContaining(
        taskFolderCopyDenyRules(t.taskFolder!, [
          { path: 'app.local', dir: false },
          { path: 'mine.local', dir: false },
        ]),
      ),
    );
    await hx.services.repos.setPageSeen(apiRepo.id, null);
    const started = settings.length;
    await expect(
      hx.h['terminals:open'](t.id, { kind: 'claude', label: 'Claude Code' }),
    ).rejects.toThrow(why);
    expect(settings).toHaveLength(started);
    await hx.terminals.killAllForTask(t.id);
  });

  it('an OpenCode start without the project config says so to the config Shellie gives it', async () => {
    const { hx, create, envCtx } = await agentSetup();
    const { t } = await create({ openOpencode: true });
    const tab = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'opencode',
    )!;
    expect(envCtx.at(-1)).not.toHaveProperty('withoutProjectConfig');
    await hx.h['terminals:restart'](tab.id, { withoutProjectConfig: true });
    expect(envCtx.at(-1)).toMatchObject({
      kind: 'opencode',
      withoutProjectConfig: true,
    });
    await hx.terminals.killAllForTask(t.id);
  });

  it('a folder entry kept only in the local folder is denied as a folder', async () => {
    // real git: clones the repository with git
    realGit();
    const { hx, root, c, create, settings } = await agentSetup();
    const project = path.join(root, 'workspaces', 'shellie');
    mkdirSync(path.join(project, 'repos'), { recursive: true });
    const api = makeRepo('api');
    commitFile(api, '.shellie.yml', 'copy: [conf]\n');
    git(path.join(project, 'repos'), 'clone', '-q', api, 'api');
    await hx.services.repos.addManaged(
      path.join(project, 'repos', 'api'),
      c.id,
    );
    mkdirSync(path.join(project, 'local', 'api', 'conf'), { recursive: true });
    const { t } = await create({ startClaude: true });
    expect(settings.at(-1)!.deny).toEqual(
      expect.arrayContaining(
        taskFolderCopyDenyRules(t.taskFolder!, [{ path: 'conf', dir: true }]),
      ),
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it("keeps a tab that started before a use from the project's copy: entries in any worktree of the task folder", async () => {
    const { hx, c, create, settings, envCtx } = await agentSetup();
    const api = makeRepo('api');
    mkdirSync(path.join(api, 'conf'));
    writeFileSync(path.join(api, 'conf', 'local.json'), '{}');
    commitFile(api, '.shellie.yml', 'copy: [.env, conf]\n');
    const apiRepo = await hx.h['repos:add'](api);
    await hx.h['repos:setConnection'](apiRepo.id, c.id);
    const { t } = await create({ startClaude: true, openOpencode: true });
    const entries = [
      { path: '.env', dir: false },
      { path: 'conf', dir: true },
    ];
    // The worktree a later `shellie use api` makes: <taskFolder>/api, matched by the folder glob.
    expect(settings.at(-1)!.deny).toEqual(
      expect.arrayContaining(taskFolderCopyDenyRules(t.taskFolder!, entries)),
    );
    expect(taskFolderCopyDenyRules(t.taskFolder!, entries)[0]).toMatch(
      /^Read\(\/\/.*\/\*\/\.env\)$/,
    );
    const oc = envCtx.filter((x) => x.kind === 'opencode').at(-1);
    expect(oc?.denyPaths).toEqual(
      expect.arrayContaining(taskFolderCopyTargets(t.taskFolder!, entries)),
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it('reads what the repositories track with a time limit, and keeps every entry denied when git does not answer', async () => {
    const { hx, c, create, settings } = await agentSetup();
    const api = makeRepo('api');
    commitFile(api, '.shellie.yml', 'copy: [config/local.json]\n');
    const apiRepo = await hx.h['repos:add'](api);
    await hx.h['repos:setConnection'](apiRepo.id, c.id);
    mkdirSync(path.join(hx.added.path, 'config'), { recursive: true });
    commitFile(hx.added.path, 'config/local.json', '{"tracked":true}');
    const run = hx.services.git.run.bind(hx.services.git);
    const lsFiles: unknown[] = [];
    vi.spyOn(hx.services.git, 'run').mockImplementation(
      async (cwd, args, opts) => {
        // Only the spawn's read of tracked copy: entries.
        if (
          args[0] !== 'ls-files' ||
          !args.some((a) => a.startsWith(':(literal)'))
        )
          return run(cwd, args, opts);
        lsFiles.push(opts);
        throw new Error('git ls-files timed out after 10 s');
      },
    );
    const { t } = await create({ startClaude: true });
    expect(lsFiles.length).toBeGreaterThan(0);
    for (const o of lsFiles) expect(o).toMatchObject({ timeoutMs: 10_000 });
    expect(settings.at(-1)!.deny).toEqual(
      expect.arrayContaining(
        taskFolderCopyDenyRules(t.taskFolder!, [
          { path: 'config/local.json', dir: false },
        ]),
      ),
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it("does not deny a copy: entry that another of the project's repositories tracks", async () => {
    const { hx, c, create, settings, envCtx } = await agentSetup();
    const api = makeRepo('api');
    mkdirSync(path.join(api, 'config'));
    writeFileSync(path.join(api, 'config', 'local.json'), '{}');
    commitFile(api, '.shellie.yml', 'copy: [.env, config/local.json]\n');
    const apiRepo = await hx.h['repos:add'](api);
    await hx.h['repos:setConnection'](apiRepo.id, c.id);
    // The home repository tracks config/local.json.
    mkdirSync(path.join(hx.added.path, 'config'), { recursive: true });
    commitFile(hx.added.path, 'config/local.json', '{"tracked":true}');
    const { t } = await create({ startClaude: true, openOpencode: true });
    const deny = settings.at(-1)!.deny!;
    const tracked = taskFolderCopyDenyRules(t.taskFolder!, [
      { path: 'config/local.json', dir: false },
    ]);
    const env = taskFolderCopyDenyRules(t.taskFolder!, [
      { path: '.env', dir: false },
    ]);
    expect(deny).toEqual(expect.arrayContaining(env));
    expect(deny.some((r) => tracked.includes(r))).toBe(false);
    const oc = envCtx.filter((x) => x.kind === 'opencode').at(-1)!;
    expect(oc.denyPaths).toEqual(
      expect.arrayContaining(
        taskFolderCopyTargets(t.taskFolder!, [{ path: '.env', dir: false }]),
      ),
    );
    expect(oc.denyPaths!.some((p) => p.endsWith('/*/config/local.json'))).toBe(
      false,
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it("denies edits in a managed clone of another connection that the task's workspaces use", async () => {
    const { hx, c, c2, create, settings } = await agentSetup();
    const other = makeRepo('other');
    const managed = await hx.services.repos.addManaged(other, c2.id);
    const { t } = await create({
      repoId: managed.id,
      connectionId: c.id,
      startClaude: true,
    });
    expect(t.taskFolder).not.toBeNull();
    expect(settings.at(-1)!.deny).toEqual(
      expect.arrayContaining(editDenyRulesFor([managed.path])),
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it('a worktree made in the task folder after the tab started is inside a folder Claude may read', async () => {
    const { hx, create, settings } = await agentSetup();
    const { t } = await create({ startClaude: true });
    const later = path.join(t.taskFolder!, 'api');
    const api = makeRepo('api');
    git(api, 'worktree', 'add', '-q', '-b', t.branch, later);
    expect(
      settings
        .at(-1)!
        .additionalDirectories!.some((d) => later.startsWith(d + path.sep)),
    ).toBe(true);
    await hx.terminals.killAllForTask(t.id);
  });

  it("gives an old task's tab today's flags and settings, without folders", async () => {
    const { hx, create, calls, settings, envCtx } = await agentSetup({
      repoConnection: false,
    });
    const { t } = await create({ startClaude: true, openOpencode: true });
    expect(t.taskFolder).toBeNull();
    expect(settings.every((x) => !('additionalDirectories' in x))).toBe(true);
    expect(calls.at(-1)!.flags).toEqual([
      '--session-id',
      expect.any(String),
      '--settings',
      '/cfg/claude-settings.json',
    ]);
    expect(envCtx.every((c) => c.folders === undefined)).toBe(true);
    await hx.terminals.killAllForTask(t.id);
  });
});
