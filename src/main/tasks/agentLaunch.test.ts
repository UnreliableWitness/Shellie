import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Brain, BrainSchema } from '../../shared/brain';
import { claudeContext } from '../../shared/naming';
import type { Repo, Task } from '../../shared/types';
import { denyRulesFor } from '../secrets/deny';
import { testTask } from '../test-helpers/task';
import type { CodexTask } from '../services/codexProfile';
import { telemetryEnv } from '../usage/telemetryEnv';
import {
  createAgentLaunch,
  type LaunchDef,
  terminalWorkspace,
} from './agentLaunch';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const CLAUDE: LaunchDef = { kind: 'claude', label: 'x', sessionId: 'ses-1' };
const OPENCODE: LaunchDef = { kind: 'opencode', label: 'x' };

type Deps = Parameters<typeof createAgentLaunch>[0];

/** A task without a single tab, in repository web with a joined worktree of api; both hold a `.env`. */
function make(over: Partial<Deps> = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-agent-launch-'));
  dirs.push(root);
  const worktree = (name: string) => {
    const dir = path.join(root, name);
    mkdirSync(dir);
    writeFileSync(path.join(dir, '.env'), 'X=1');
    return dir;
  };
  const web = worktree('web');
  const api = worktree('api');
  const task: Task = testTask({
    repoId: 'web',
    worktreePath: web,
    extraWorkspaces: [
      {
        id: 'x1',
        repoId: 'api',
        branch: 'feature/1-x',
        worktreePath: api,
        baseRef: 'origin/main',
        baseSha: null,
        source: 'detected',
        summary: null,
        pullRequest: null,
        reopen: null,
        dropped: false,
      },
    ],
  });
  const repo = (id: string) =>
    ({ id, name: id, path: `/r/${id}`, connectionId: 'c1' }) as Repo;
  const claudeSettings = vi.fn<Deps['claudeSettings']>(() => '/cfg/s.json');
  const terminalEnv = vi.fn<Deps['terminalEnv']>(() => ({ FROM_MAIN: '1' }));
  const discover = vi.fn<Deps['discover']>(async () => ({
    found: [],
    skipped: 0,
    files: [{ path: '.env', tracked: false }],
    secretDirs: [],
  }));
  const launch = createAgentLaunch({
    platform: {
      claudeCommand: (context, flags = [], base) => ({
        command: 'claude',
        args: [
          ...flags,
          ...(context === null ? [] : [`context=${context}`]),
          ...(base ? [`base=${base}`] : []),
        ],
        env: { FROM_COMMAND: '1' },
      }),
      opencodeCommand: () => ({ command: 'opencode', args: [] }),
      copilotCommand: () => ({ command: 'copilot', args: [] }),
      codexCommand: () => ({ command: 'codex', args: [] }),
      setupCommands: (c) => ({ command: 'setup', args: c }),
      runCommand: (c, a = []) => ({ command: c, args: a }),
      interactiveShell: () => ({ command: 'shell', args: [] }),
    },
    repos: { find: repo, list: () => ['web', 'api'].map(repo) },
    git: { run: async () => '' },
    brainOf: () => null,
    copyOf: async () => ['.env'],
    discover,
    hasSecrets: () => false,
    sessionExists: () => true,
    claudeSettings,
    brainAgentPlugin: () => null,
    terminalEnv,
    colorScheme: () => null,
    receiverPort: () => 4319,
    usageDir: '/usage',
    now: () => 0,
    ...over,
  });
  return {
    root,
    web,
    api,
    task,
    launch,
    claudeSettings,
    terminalEnv,
    discover,
  };
}

const denyOf = (x: ReturnType<typeof make>) =>
  x.claudeSettings.mock.calls.at(-1)![0].deny!;

describe('createAgentLaunch', () => {
  it('starts Claude Code for a task without tabs, in its home, kept from the secret files of every worktree', async () => {
    const x = make();
    expect(x.task.terminals).toEqual([]);
    const prepared = await x.launch.prepare(x.task, CLAUDE);
    const envFile = path.join(x.api, '.env');
    expect(prepared).toEqual({
      env: {},
      def: CLAUDE,
      denyPaths: ['.env', envFile],
      looked: [x.web, x.api],
    });
    expect(x.launch.build(x.task, CLAUDE, prepared)).toEqual({
      command: 'claude',
      args: [
        '--session-id',
        'ses-1',
        '--add-dir',
        x.api,
        '--settings',
        '/cfg/s.json',
        `context=${claudeContext(x.task)}`,
      ],
      cwd: x.web,
      env: {
        ...telemetryEnv('t1', 4319, '/usage'),
        FROM_MAIN: '1',
        FROM_COMMAND: '1',
      },
    });
    expect(denyOf(x)).toContain('Read(./.env)');
    expect(denyOf(x)).toHaveLength(8);
  });

  it("adds a caller's flags and deny rules to those every tab gets, for a start and a resume", async () => {
    const x = make();
    const prepared = await x.launch.prepare(x.task, CLAUDE);
    x.launch.build(x.task, CLAUDE, prepared);
    const usual = denyOf(x);
    const claude = { flags: ['-p'], deny: ['Bash(git push:*)'] };
    const first = x.launch.build(x.task, CLAUDE, prepared, { claude });
    expect(denyOf(x)).toEqual(['Bash(git push:*)', ...usual]);
    expect(first.args.slice(-3)).toEqual([
      '/cfg/s.json',
      '-p',
      `context=${claudeContext(x.task)}`,
    ]);
    const next = x.launch.build(x.task, CLAUDE, prepared, {
      claude,
      resume: true,
    });
    expect(next.args).toEqual([
      '--resume',
      'ses-1',
      '--add-dir',
      x.api,
      '--settings',
      '/cfg/s.json',
      '-p',
    ]);
    expect(denyOf(x)).toEqual(['Bash(git push:*)', ...usual]);
  });

  it("starts nothing when a caller's deny rules cannot be given; a tab without any starts as before", async () => {
    const x = make({ claudeSettings: () => null });
    const prepared = await x.launch.prepare(x.task, CLAUDE);
    const deny = ['Bash(git push:*)'];
    expect(() =>
      x.launch.build(x.task, CLAUDE, prepared, { claude: { deny } }),
    ).toThrow('its settings file with the deny rules could not be written');
    expect(() =>
      x.launch.build(x.task, OPENCODE, prepared, { claude: { deny } }),
    ).toThrow('Only Claude Code takes extra flags and deny rules');
    expect(x.launch.build(x.task, CLAUDE, prepared).args).not.toContain(
      '--settings',
    );
  });

  it('starts a bot with plain claude and its own words about starting, whatever the repository starts with', async () => {
    const own = { claude: 'claude --permission-mode plan' };
    const x = make({
      repos: {
        find: (id) => ({ id, path: `/r/${id}`, agentCommands: own }) as Repo,
        list: () => [],
      },
    });
    const prepared = await x.launch.prepare(x.task, CLAUDE);
    const last = (claude?: { start: string }) =>
      x.launch.build(x.task, CLAUDE, prepared, { claude }).args.slice(-2);
    expect(last()).toEqual([
      `context=${claudeContext(x.task)}`,
      `base=${own.claude}`,
    ]);
    expect(last({ start: 'Go.' })).toEqual([
      '/cfg/s.json',
      `context=${claudeContext(x.task, undefined, undefined, 'Go.')}`,
    ]);
  });

  it('starts no bot after a failed search for secret files; a tab starts, as before', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const x = make({ discover: () => Promise.reject(new Error('EACCES')) });
    const prepared = await x.launch.prepare(x.task, CLAUDE);
    expect(prepared.secretsUnread).toBe(true);
    const words = 'could not look for the secret files';
    expect(() =>
      x.launch.build(x.task, CLAUDE, prepared, { claude: {} }),
    ).toThrow(words);
    expect(() => x.launch.readOnly(x.task, prepared)).toThrow(words);
    expect(x.launch.build(x.task, CLAUDE, prepared).args).toContain(
      '--add-dir',
    );
    vi.restoreAllMocks();
  });

  it('starts no bot without a settings file, also when it only gives flags', async () => {
    const x = make({ claudeSettings: () => null });
    const prepared = await x.launch.prepare(x.task, CLAUDE);
    expect(() =>
      x.launch.build(x.task, CLAUDE, prepared, { claude: { flags: ['-p'] } }),
    ).toThrow('its settings file with the deny rules could not be written');
  });

  it('refuses a second settings file, and another terminal than the prepared one', async () => {
    const x = make();
    const prepared = await x.launch.prepare(x.task, CLAUDE);
    for (const flags of [['--settings', '/x'], ['--settings=/x']])
      expect(() =>
        x.launch.build(x.task, CLAUDE, prepared, { claude: { flags } }),
      ).toThrow('gets its settings file from Shellie');
    for (const over of [
      { kind: 'opencode' as const },
      { workspaceId: 'x1' },
      { sessionId: 'ses-2' },
    ])
      expect(() =>
        x.launch.build(x.task, { ...CLAUDE, ...over }, prepared),
      ).toThrow('not the terminal that was prepared');
  });

  it('gives no folder of a repository that joined after its secret files were looked for', async () => {
    const x = make();
    const alone = { ...x.task, extraWorkspaces: [] };
    const prepared = await x.launch.prepare(alone, CLAUDE);
    expect(x.launch.build(x.task, CLAUDE, prepared).args).not.toContain(x.api);
    expect(() =>
      x.launch.build(x.task, CLAUDE, prepared, { claude: {} }),
    ).toThrow('a repository joined the task just now');
  });

  it('gives a reader that stands elsewhere the same rules with whole paths', async () => {
    const x = make();
    const { read, deny, env } = x.launch.readOnly(
      x.task,
      await x.launch.prepare(x.task, CLAUDE),
    );
    expect(read).toEqual([x.web, x.api]);
    const own = denyRulesFor([path.join(x.web, '.env')]);
    for (const rule of [...own, ...denyRulesFor([path.join(x.api, '.env')])])
      expect(deny).toContain(rule);
    expect(deny.some((r) => r.includes('./'))).toBe(false);
    expect(env).toEqual(telemetryEnv('t1', 4319, '/usage'));
  });

  it('gives an OpenCode of a bot plain paths, and nothing of the configuration of a tab', async () => {
    const x = make({
      terminalEnv: () => ({ FROM_MAIN: '1', OPENCODE_CONFIG_CONTENT: '{}' }),
    });
    const given = x.launch.unwatched(
      x.task,
      await x.launch.prepare(x.task, OPENCODE),
      'BEGIN AT ONCE',
    );
    expect(given).toMatchObject({
      cwd: x.web,
      worktrees: [{ path: x.web }, { path: x.api }],
      brain: null,
      secrets: [path.join(x.web, '.env'), path.join(x.api, '.env')],
      copies: { under: [], entries: [] },
    });
    expect(given.context).toContain('BEGIN AT ONCE');
    expect(given.env).toEqual({
      ...telemetryEnv('t1', 4319, '/usage'),
      FROM_MAIN: '1',
    });
  });

  it('tells OpenCode the rules of the agent packages, in a tab and for a bot', async () => {
    const seen: (string | undefined)[] = [];
    const x = make({
      terminalEnv: (_: unknown, ctx: { context?: string }) => {
        seen.push(ctx.context);
        return {};
      },
    });
    mkdirSync(path.join(x.web, '.shellie'), { recursive: true });
    writeFileSync(path.join(x.web, '.shellie/package-rules.md'), 'TEAM-RULE\n');
    const prepared = await x.launch.prepare(x.task, OPENCODE);
    x.launch.build(x.task, OPENCODE, prepared);
    expect(seen.at(-1)).toMatch(/Shellie task[^]*\n\nTEAM-RULE$/);
    expect(x.launch.unwatched(x.task, prepared, 'GO').context).toMatch(
      /GO[^]*TEAM-RULE$/,
    );
  });

  it('starts no OpenCode of a bot when the secret files are not known', async () => {
    const x = make({
      discover: async () => {
        throw new Error('no');
      },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const prepared = await x.launch.prepare(x.task, OPENCODE);
    expect(() => x.launch.unwatched(x.task, prepared, '')).toThrow(
      'OpenCode was not started',
    );
    vi.restoreAllMocks();
  });

  it('puts extra environment over everything else', async () => {
    const x = make({ colorScheme: () => 'dark' });
    const prepared = await x.launch.prepare(x.task, CLAUDE);
    const { env } = x.launch.build(x.task, CLAUDE, prepared, {
      extraEnv: { FROM_MAIN: '2', FROM_COMMAND: '2', EXTRA: '2' },
    });
    expect(env).toMatchObject({
      COLORFGBG: '15;0',
      FROM_MAIN: '2',
      FROM_COMMAND: '2',
      EXTRA: '2',
    });
  });

  it('resumes the latest session without a session id, and starts one that was never saved again', async () => {
    const x = make({ sessionExists: () => false });
    const { sessionId: _, ...old } = CLAUDE;
    const args = async (def: LaunchDef) =>
      x.launch.build(x.task, def, await x.launch.prepare(x.task, def), {
        resume: true,
      }).args;
    expect((await args(old))[0]).toBe('--continue');
    expect((await args(CLAUDE)).slice(0, 2)).toEqual(['--session-id', 'ses-1']);
  });

  it('goes on in an OpenCode conversation, and starts a new one when it is gone', async () => {
    const def = { ...OPENCODE, sessionId: 'ses-1' };
    const args = async (exists: () => boolean | null) => {
      const x = make({
        opencodeSessionExists: exists,
        platform: {
          opencodeCommand: (_: string | undefined, a: string[] = []) => ({
            command: 'opencode',
            args: a,
          }),
        } as unknown as Deps['platform'],
      });
      return x.launch.build(x.task, def, await x.launch.prepare(x.task, def), {
        resume: true,
      }).args;
    };
    const goesOn = ['--session', 'ses-1'];
    expect(await args(() => true)).toEqual(goesOn);
    expect(await args(() => false)).toEqual([]);
    // Not known: OpenCode says it itself.
    expect(await args(() => null)).toEqual(goesOn);
  });

  it('gives a new conversation the tab’s model, and one that goes on keeps its own', async () => {
    const def = { ...CLAUDE, model: 'opus' };
    const args = async (exists: boolean) => {
      const x = make({ sessionExists: () => exists });
      return x.launch.build(x.task, def, await x.launch.prepare(x.task, def), {
        resume: true,
      }).args;
    };
    expect((await args(false)).slice(0, 4)).toEqual([
      '--session-id',
      'ses-1',
      '--model',
      'opus',
    ]);
    expect(await args(true)).not.toContain('--model');
    const x = make({
      opencodeSessionExists: () => true,
      platform: {
        opencodeCommand: (_: string | undefined, a: string[] = []) => ({
          command: 'opencode',
          args: a,
        }),
      } as unknown as Deps['platform'],
    });
    const open = async (o: Partial<LaunchDef>) => {
      const d = { ...OPENCODE, model: 'zai/glm-5', ...o };
      return x.launch.build(x.task, d, await x.launch.prepare(x.task, d)).args;
    };
    expect(await open({})).toEqual(['-m', 'zai/glm-5']);
    expect(await open({ sessionId: 'ses-1' })).toEqual(['--session', 'ses-1']);
  });

  it('gives OpenCode its files, brain and context through main, and says when the project config is left out', async () => {
    const brainDir = mkdtempSync(path.join(os.tmpdir(), 'shellie-brain-'));
    dirs.push(brainDir);
    const brain: Brain = BrainSchema.parse({
      id: 'b1',
      name: 'Shop',
      connectionId: 'c1',
      project: 'P',
      path: brainDir,
      wiki: null,
      options: {},
      createdAt: '2026-12-01T09:00:00.000Z',
    });
    const x = make({ brainOf: () => brain });
    const prepared = await x.launch.prepare(x.task, OPENCODE);
    x.launch.build(x.task, OPENCODE, prepared, {
      extraEnv: { OPENCODE_DISABLE_PROJECT_CONFIG: '1' },
    });
    expect(x.terminalEnv.mock.calls[0][1]).toMatchObject({
      taskId: 't1',
      denyPaths: ['.env', path.join(x.api, '.env')],
      brainDir,
      withoutProjectConfig: true,
      context: expect.stringContaining(brainDir),
    });
    expect(x.claudeSettings).not.toHaveBeenCalled();
  });

  it('names the `shellie run` commands only when the repo has a stored secret', async () => {
    const names = vi.fn(async () => ({
      names: ['dev'],
      refusal: null,
      fromPage: false,
    }));
    const without = make({ runs: { names } });
    expect(
      await without.launch.prepare(without.task, CLAUDE),
    ).not.toHaveProperty('runNames');
    expect(names).not.toHaveBeenCalled();
    const x = make({ runs: { names }, hasSecrets: () => true });
    expect((await x.launch.prepare(x.task, CLAUDE)).runNames).toEqual(['dev']);
    expect(names).toHaveBeenCalledWith('t1', x.web);
  });

  it('prepares nothing when the copied files of a task folder cannot be told', async () => {
    const x = make({ copyOf: () => Promise.reject(new Error('unreadable')) });
    const task = { ...x.task, taskFolder: path.join(x.root, 'tasks', '1-x') };
    await expect(x.launch.prepare(task, CLAUDE)).rejects.toThrow('unreadable');
  });

  it('looks for secret files once for two agents started together, and again later', async () => {
    let at = 0;
    const x = make({ now: () => at });
    await x.launch.prepare(x.task, CLAUDE);
    await x.launch.prepare(x.task, OPENCODE);
    expect(x.discover).toHaveBeenCalledTimes(2);
    at = 30_000;
    await x.launch.prepare(x.task, CLAUDE);
    expect(x.discover).toHaveBeenCalledTimes(4);
  });

  it('passes the extra arguments of a run command as arguments', () => {
    const x = make();
    const def: LaunchDef = { kind: 'run', label: 'x', command: 'make' };
    expect(
      x.launch.build(x.task, def, { env: { A: '1' }, def }, { runArgs: ['b'] }),
    ).toMatchObject({ command: 'make', args: ['b'], env: { A: '1' } });
  });
});

describe('terminalWorkspace', () => {
  it('is the workspace named, else the home', () => {
    const { task, web, api } = make();
    expect(terminalWorkspace(task, { workspaceId: 'x1' }).worktreePath).toBe(
      api,
    );
    expect(terminalWorkspace(task, {}).worktreePath).toBe(web);
    task.extraWorkspaces[0].dropped = true;
    expect(terminalWorkspace(task, { workspaceId: 'x1' }).worktreePath).toBe(
      web,
    );
  });
});

describe('Codex', () => {
  const CODEX: LaunchDef = { kind: 'codex', label: 'Codex' };
  const withCodex = (own?: string, session: string | null = null) => {
    const codexProfile = vi.fn(
      (id: string, _t: CodexTask): string | null => `shellie-${id}`,
    );
    const x = make({
      codexProfile,
      codexSession: async () => session,
      platform: {
        codexCommand: (base?: string, args: string[] = []) => ({
          command: base ?? 'codex',
          args,
        }),
      } as never,
      ...(own
        ? {
            repos: {
              find: (id: string) => ({
                id,
                name: id,
                path: `/r/${id}`,
                connectionId: 'c1',
                agentCommands: { codex: own },
              }),
              list: () => [],
            } as never,
          }
        : {}),
    });
    const start = async (o = {}, task = x.task, def = CODEX) =>
      x.launch.build(task, def, await x.launch.prepare(task, def), o);
    return { ...x, codexProfile, start };
  };
  const FLAGS = [
    '--profile',
    'shellie-t1',
    '-c',
    'default_permissions=shellie-t1',
  ];

  it('starts on the tab’s model, unless the repo’s own command names one or a session goes on', async () => {
    const def = { ...CODEX, model: 'gpt-6.3-astra' };
    const args = async (own?: string, session: string | null = null) => {
      const x = withCodex(own, session);
      return (await x.start({ resume: true }, x.task, def)).args;
    };
    expect(await args()).toEqual(['-m', 'gpt-6.3-astra', ...FLAGS]);
    expect(await args('codex --model gpt-6-sol')).toEqual(FLAGS);
    expect(await args('codex -c model=gpt-6-sol')).toEqual(FLAGS);
    expect(await args(undefined, 's1')).toEqual(['resume', 's1', ...FLAGS]);
  });

  it('starts with the task, kept from the secret files of every worktree', async () => {
    const x = withCodex();
    expect((await x.start()).args).toEqual(FLAGS);
    const [id, t] = x.codexProfile.mock.calls[0]!;
    expect(id).toBe('t1');
    expect(t.brief).toBe(claudeContext(x.task));
    expect(t.write).toEqual(expect.arrayContaining([x.web, x.api]));
    expect(t.deny).toEqual(
      expect.arrayContaining([
        path.join(x.web, '.env'),
        path.join(x.api, '.env'),
      ]),
    );
    expect(t.deny.every((p) => path.isAbsolute(p))).toBe(true);
  });

  it('is kept from the secret files of the repositories’ main folders too: it may read the whole disk', async () => {
    const x = withCodex();
    const main = mkdtempSync(path.join(os.tmpdir(), 'shellie-codex-main-'));
    dirs.push(main);
    writeFileSync(path.join(main, '.env'), 'X=1');
    const y = make({
      codexProfile: x.codexProfile,
      repos: {
        find: (id: string) => ({
          id,
          name: id,
          path: main,
          connectionId: 'c1',
        }),
        list: () => [],
      } as never,
    });
    const prepared = await y.launch.prepare(y.task, CODEX);
    y.launch.build(y.task, CODEX, prepared);
    expect(x.codexProfile.mock.calls.at(-1)![1].deny).toContain(
      path.join(main, '.env'),
    );
    // Another agent asks before it reads there, and its rules stay as they were.
    expect((await y.launch.prepare(y.task, CLAUDE)).denyPaths).not.toContain(
      path.join(main, '.env'),
    );
  });

  it('goes on with the folder’s last session, starts anew without one, and asks when tabs share the folder', async () => {
    const x = withCodex(undefined, 's1');
    expect((await x.start()).args).toEqual(FLAGS);
    expect((await x.start({ resume: true })).args).toEqual([
      'resume',
      's1',
      ...FLAGS,
    ]);
    expect((await withCodex().start({ resume: true })).args).toEqual(FLAGS);
    const two = {
      ...x.task,
      terminals: ['a', 'b'].map((id) => ({ ...CODEX, id })),
    } as Task;
    expect((await x.start({ resume: true }, two)).args).toEqual([
      'resume',
      ...FLAGS,
    ]);
  });

  it('leaves a profile of the person’s own in place, and only then', async () => {
    for (const own of ['codex -p mine', 'codex --profile=mine']) {
      const x = withCodex(own);
      expect((await x.start()).args).toEqual([]);
      expect(x.codexProfile).not.toHaveBeenCalled();
    }
    expect((await withCodex('codex --search').start()).args).toEqual(FLAGS);
  });

  it.each([
    'codex -s workspace-write',
    'codex --sandbox=read-only',
    'codex --dangerously-bypass-approvals-and-sandbox',
    'codex --yolo',
    'codex -c sandbox_mode=read-only',
    'codex --config default_permissions=":read-only"',
  ])('leaves the level of `%s` alone, and still briefs', async (own) => {
    const x = withCodex(own);
    expect((await x.start()).args).toEqual(['--profile', 'shellie-t1']);
    // The permissions stay in the file: an older conversation of the task asks for them by name.
    expect(x.codexProfile.mock.calls[0]![1].briefOnly).toBeUndefined();
  });

  it('only briefs when the command changes the normal level without naming one', async () => {
    const x = withCodex('codex -c sandbox_workspace_write.network_access=true');
    expect((await x.start()).args).toEqual(['--profile', 'shellie-t1']);
    expect(x.codexProfile.mock.calls[0]![1].briefOnly).toBe(true);
  });

  it('gets the access the task has', async () => {
    const at = async (codexAccess: 'normal' | 'network' | 'full') => {
      const x = withCodex(undefined, 's1');
      const { args } = await x.start(
        { resume: true },
        { ...x.task, codexAccess },
      );
      return { args, network: x.codexProfile.mock.calls[0]![1].network };
    };
    const normal = { args: ['resume', 's1', ...FLAGS], network: undefined };
    expect(await at('normal')).toEqual(normal);
    expect(await at('network')).toEqual({ ...normal, network: true });
    expect(await at('full')).toEqual({
      args: [
        'resume',
        's1',
        '--profile',
        'shellie-t1',
        '-c',
        'default_permissions=:danger-full-access',
      ],
      network: undefined,
    });
  });

  it('goes by the person’s own command before the task’s access', async () => {
    for (const [own, args] of [
      ['codex --sandbox read-only', ['--profile', 'shellie-t1']],
      ['codex -p mine', []],
    ] as const) {
      const x = withCodex(own);
      const task = { ...x.task, codexAccess: 'full' as const };
      expect((await x.start({}, task)).args).toEqual(args);
    }
  });

  it('still opens for a person when the file cannot be written', async () => {
    const x = withCodex();
    x.codexProfile.mockReturnValue(null);
    expect((await x.start()).args).toEqual([]);
    // One that goes on would otherwise bring back the access it had.
    const y = withCodex(undefined, 's1');
    y.codexProfile.mockReturnValue(null);
    expect((await y.start({ resume: true })).args).toEqual([
      'resume',
      's1',
      '-c',
      'default_permissions=:workspace',
    ]);
  });
});
