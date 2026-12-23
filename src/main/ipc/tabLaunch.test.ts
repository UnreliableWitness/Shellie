// What a tab is started with: the exact command, arguments, settings file and environment, for each kind of tab.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  brainAgentDescription,
  brainAgentPrompt,
} from '../../shared/brainAgent';
import { claudeContext } from '../../shared/naming';
import type { Task, TerminalDef } from '../../shared/types';
import { folderPaths } from '../paths';
import {
  editDenyRulesFor,
  folderDenyRules,
  taskFolderCopyDenyRules,
  taskFolderCopyTargets,
} from '../secrets/deny';
import { RunHub } from '../secrets/RunHub';
import { claudeSettingsFile } from '../services/claudeTheme';
import type { SpawnOptions } from '../services/TerminalManager';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { testPlatform } from '../test-helpers/shell';
import { telemetryEnv } from '../usage/telemetryEnv';
import type { Services } from './handlers';
import {
  brainServices,
  connDirs,
  harness,
  routeHealthyOrg,
} from './handlersHarness';

/** What the tab got, with the settings file read instead of named. */
type Launch = {
  command: string;
  args: string[];
  cwd: string;
  filtered?: boolean;
  settings: unknown;
  env: Record<string, unknown>;
};

/** A repository with a stored secret and a run command, in a project with a brain; tabs are recorded, not started. */
async function setup(o: { taskFolder: boolean }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-launch-'));
  connDirs.push(root);
  const project = path.join(root, 'workspaces', 'shop');
  mkdirSync(path.join(project, 'repos'), { recursive: true });
  const b = await brainServices();
  const over: Partial<Services> = {
    brain: b.brain,
    runs: new RunHub(),
    platform: {
      ...testPlatform(),
      claudeCommand: (context, flags = [], base) => ({
        command: 'claude',
        args: [...flags, `context=${context}`, `base=${base}`],
        env: { FROM_COMMAND: 'claude' },
      }),
      opencodeCommand: (base, args = []) => ({
        command: 'opencode',
        args: [...args, `base=${base}`],
      }),
      interactiveShell: () => ({ command: 'shell', args: ['-l'] }),
    },
    claudeSessionExists: () => true,
    colorScheme: () => 'light',
    claudeThemeSettings: (x) =>
      claudeSettingsFile(path.join(root, 'claude'), { theme: 'auto', ...x }),
    brainAgentPlugin: (brain) => `/plugins/${brain.id}`,
    // All main is told about the tab, readable in the environment it gets.
    terminalEnv: (def, ctx) => ({
      KIND: def.kind,
      CONTEXT: JSON.stringify(ctx),
    }),
    ...(o.taskFolder
      ? { dataRoot: root, projectFolder: async () => project }
      : {}),
  };
  const hx = await harness(fakeCrypto(), over);
  routeHealthyOrg(hx.server);
  const c = await hx.h['connections:save']({
    organizationUrl: `${hx.server.url}/unreliablewitness`,
    project: 'Shellie',
    pat: 'p',
  });
  await hx.h['repos:setConnection'](hx.added.id, c.id);
  const brain = await b.add({ connectionId: c.id, project: 'Shellie' });
  writeFileSync(
    path.join(hx.repo, '.shellie.yml'),
    'copy: [.env]\nrun:\n  show: echo x\n',
  );
  await hx.services.secrets.save({
    scope: { repoId: hx.added.id },
    name: 'DB',
    givenTo: ['shell'],
    values: { development: { value: 'stored-value-123' } },
  });
  const done = hx.setupDone();
  const { id } = await hx.h['tasks:create'](
    hx.input({ workItem: null, name: 'Loose task', openShell: false }),
  );
  await done;
  const spawned: SpawnOptions[] = [];
  vi.spyOn(hx.terminals, 'spawn').mockImplementation(async (x) => {
    spawned.push(x);
  });
  const task = (): Task => hx.store.state.tasks.find((t) => t.id === id)!;
  const last = (): Launch => {
    const { command, args = [], cwd, filtered, env = {} } = spawned.at(-1)!;
    const at = args.indexOf('--settings');
    return {
      command,
      args: args.map((a, i) => (at >= 0 && i === at + 1 ? '<file>' : a)),
      cwd,
      filtered,
      settings: at >= 0 ? JSON.parse(readFileSync(args[at + 1], 'utf8')) : null,
      env: { ...env, CONTEXT: JSON.parse(env.CONTEXT) },
    };
  };
  const open = async (kind: TerminalDef['kind']) => {
    const def = await hx.h['terminals:open'](id, { kind, label: kind });
    return { def, launch: last() };
  };
  const restart = async (def: TerminalDef) => {
    await hx.h['terminals:restart'](def.id);
    return last();
  };
  return { hx, task, brain, project, open, restart };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** The folders and rules of a task folder's agents, as the handler gave them before the move. */
const folderRules = (x: Setup) => {
  const folder = x.task().taskFolder!;
  const projects = folderPaths(x.project);
  const repos = path.join(x.project, 'repos');
  const locals = projects.map((p) => path.join(p, 'local'));
  const env = [{ path: '.env', dir: false }];
  const roots = [folder, ...projects.map((p) => path.join(p, 'repos'))];
  return {
    folders: {
      read: [folder, repos, x.hx.added.path],
      denyEdit: [repos, x.hx.added.path, ...locals],
      denyRead: locals,
    },
    copyRules: roots.flatMap((r) => taskFolderCopyDenyRules(r, env)),
    copyTargets: roots.flatMap((r) => taskFolderCopyTargets(r, env)),
    localRules: locals.flatMap(folderDenyRules),
  };
};

const ENV_RULES = [
  'Read(./.env)',
  'Bash(cat .env:*)',
  'Bash(type .env:*)',
  'Bash(Get-Content .env:*)',
];

describe.each([{ taskFolder: true }, { taskFolder: false }])(
  'what a tab is started with (task folder: $taskFolder)',
  (o) => {
    const shared = (x: Setup) => ({
      ...telemetryEnv(
        x.task().id,
        x.hx.settings.get().receiverPort,
        x.hx.usageDir,
      ),
      COLORFGBG: '0;15',
    });
    const settings = (x: Setup) => {
      if (!o.taskFolder)
        return { theme: 'auto', permissions: { deny: ENV_RULES } };
      const r = folderRules(x);
      return {
        theme: 'auto',
        permissions: {
          deny: [
            ...ENV_RULES,
            ...r.copyRules,
            ...r.localRules,
            ...editDenyRulesFor(r.folders.denyEdit),
          ],
          additionalDirectories: r.folders.read,
        },
      };
    };
    const claude = (x: Setup, session: string[], context: string | null) => ({
      command: 'claude',
      args: [
        ...session,
        '--add-dir',
        x.brain.path,
        '--plugin-dir',
        `/plugins/${x.brain.id}`,
        '--settings',
        '<file>',
        `context=${context}`,
        'base=undefined',
      ],
      cwd: x.task().worktreePath,
      filtered: true,
      settings: settings(x),
      env: {
        ...shared(x),
        KIND: 'claude',
        CONTEXT: {
          taskId: x.task().id,
          runNames: ['show'],
          denyPaths: ['.env'],
        },
        FROM_COMMAND: 'claude',
      },
    });

    it('a Claude Code tab, new and resumed', async () => {
      const x = await setup(o);
      const { def, launch } = await x.open('claude');
      expect(launch).toEqual(
        claude(
          x,
          ['--session-id', def.sessionId!],
          claudeContext(x.task(), ['show'], {
            name: x.brain.name,
            path: x.brain.path,
            agent: 'shellie:brain',
          }),
        ),
      );
      expect(await x.restart(def)).toEqual(
        claude(x, ['--resume', def.sessionId!], null),
      );
    });

    it('an OpenCode tab', async () => {
      const x = await setup(o);
      const { launch } = await x.open('opencode');
      const r = o.taskFolder ? folderRules(x) : null;
      expect(launch).toEqual({
        command: 'opencode',
        args: ['base=undefined'],
        cwd: x.task().worktreePath,
        filtered: true,
        settings: null,
        env: {
          ...shared(x),
          KIND: 'opencode',
          CONTEXT: {
            taskId: x.task().id,
            runNames: ['show'],
            denyPaths: ['.env', ...(r?.copyTargets ?? [])],
            worktrees: folderPaths(x.task().worktreePath),
            brainDir: x.brain.path,
            ...(r ? { folders: r.folders } : {}),
            brainAgent: {
              description: brainAgentDescription(x.brain.name),
              prompt: brainAgentPrompt(x.brain.path),
              model: null,
            },
            context: claudeContext(x.task(), ['show'], {
              name: x.brain.name,
              path: x.brain.path,
              agent: 'brain',
            }),
          },
        },
      });
    });

    it('a shell tab', async () => {
      const x = await setup(o);
      const { launch } = await x.open('shell');
      expect(launch).toEqual({
        command: 'shell',
        args: ['-l'],
        cwd: x.task().worktreePath,
        filtered: false,
        settings: null,
        env: {
          ...shared(x),
          DB: 'stored-value-123',
          ASPNETCORE_ENVIRONMENT: 'Development',
          DOTNET_ENVIRONMENT: 'Development',
          NODE_ENV: 'development',
          KIND: 'shell',
          CONTEXT: { taskId: x.task().id },
        },
      });
    });
  },
);
