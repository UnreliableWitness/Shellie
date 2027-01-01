import { existsSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ONEDRIVE_TIMEOUT_MS,
  type AppleStub,
  type Command,
  type OneDriveAccount,
  type Platform,
  type RunCommand,
} from './Platform';
import { run as execRun } from './run';
import { spawnDetached } from './spawnDetached';
import { shellQuote } from './shellQuote';
import { brewWay, npmWay, scriptWay } from './setupWays';
import type { SetupWay } from '../../shared/setup';

/**
 * APFS clonefile(2) on a folder clones the whole tree in one call: about 1 s for 70 000 files, where `cp -cR`
 * clones file by file and takes as long as `npm ci` with a warm cache. JavaScript for Automation ships with macOS
 * and can call it; a failure (other volume, `dest` exists) exits non-zero.
 */
const CLONE_DIR = [
  'function run(argv) {',
  "  ObjC.bindFunction('clonefile', ['int', ['char *', 'char *', 'int']]);",
  "  if ($.clonefile(argv[0], argv[1], 0) !== 0) throw new Error('clonefile failed');",
  '}',
].join('\n');

/** Before the PATH in what the shell prints: a `.zshrc` can print text of its own. */
const PATH_MARKER = '---PATH---';

/** `kill` is enough on macOS: open folders do not block a worktree's removal. */
export const darwinKillTree: Platform['killTree'] = (_pid, kill, done) => {
  kill();
  done();
};

/**
 * For a process started in a group of its own: the whole group goes, so helpers it started (git's index-pack)
 * do not outlive it. A group already gone is fine; anything else falls back to `kill`.
 */
export const darwinKillGroup: Platform['killTree'] = (pid, kill, done) => {
  try {
    if (pid === undefined) kill();
    else process.kill(-pid, 'SIGKILL');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ESRCH') kill();
  }
  done();
};

export function darwinPlatform(
  env: NodeJS.ProcessEnv,
  deps: {
    run?: RunCommand;
    home?: string;
    exists?: (p: string) => boolean;
  } = {},
): Platform {
  const run = deps.run ?? execRun;
  const exists = deps.exists ?? existsSync;
  const home = deps.home ?? os.homedir();
  const t = { timeoutMs: ONEDRIVE_TIMEOUT_MS };
  const opened = async (args: string[]) =>
    (await run('open', args, t)).code === 0;
  const oneDriveAccounts = (): OneDriveAccount[] => {
    const dir = path.join(home, 'Library', 'CloudStorage');
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return [];
    }
    return names.flatMap((n) => {
      if (!n.startsWith('OneDrive-') || n.length <= 'OneDrive-'.length)
        return [];
      try {
        if (!statSync(path.join(dir, n)).isDirectory()) return [];
      } catch {
        return [];
      }
      const org = n.slice('OneDrive-'.length);
      return [
        {
          kind: org === 'Personal' ? ('personal' as const) : ('work' as const),
          // 'OneDrive-SharedLibraries-Contoso' holds what was added with Sync
          name: org.replace(/^SharedLibraries-(?=.)/, ''),
          root: path.join(dir, n),
        },
      ];
    });
  };

  const oneDriveRunning = async () => {
    // 1 is pgrep's "no match"; anything else is trouble
    const { code } = await run('pgrep', ['-x', 'OneDrive'], t);
    return code === 0 ? true : code === 1 ? false : null;
  };

  const shell = env.SHELL && env.SHELL.length > 0 ? env.SHELL : '/bin/zsh';
  const login = (args: string[]): Command => ({
    command: shell,
    args: ['-l', ...args],
  });
  const toolCommand = (name: string, args: string[]): Command =>
    login(['-c', [name, ...args].map(shellQuote).join(' ')]);

  return {
    shellLabel: path.basename(shell),
    interactiveShell: () => login([]),
    shellCommand: (cmd) => login(['-c', cmd]),
    // "$@" holds the arguments, given to the shell as argv ($0 is `shellie`), so none is ever parsed as shell.
    runCommand: (cmd, args = []) =>
      args.length === 0
        ? login(['-c', cmd])
        : login(['-c', `${cmd} "$@"`, 'shellie', ...args]),
    setupCommands: (cmds) =>
      login([
        '-c',
        [
          'set -e',
          ...cmds.flatMap((c) => [`printf '%s\\n' ${shellQuote(`$ ${c}`)}`, c]),
        ].join('\n'),
      ]),
    // sips reads TIFF, BMP and GIF (not EMF or WMF).
    rasterizeCommand: (src, dest) =>
      /\.(tiff?|bmp|gif)$/i.test(src)
        ? { command: 'sips', args: ['-s', 'format', 'png', src, '--out', dest] }
        : null,
    cloneDir: (src, dest) => ({
      command: '/usr/bin/osascript',
      args: ['-l', 'JavaScript', '-e', CLONE_DIR, src, dest],
    }),
    // A repo's own command is the user's shell text, so it is not quoted; Shellie's flags are.
    claudeCommand: (context, flags = [], base, prompt) =>
      login([
        '-c',
        [
          `exec ${base?.trim() || 'claude'}`,
          ...[
            ...flags,
            ...(context === null ? [] : ['--append-system-prompt', context]),
            ...(prompt ? [prompt] : []),
          ].map(shellQuote),
        ].join(' '),
      ]),
    probeCommand: (name) =>
      login(['-c', `command -v ${name} && ${name} --version`]),
    shellPath: {
      // Claude Code's own installer puts `claude` here and only tells the user to add it to `.zshrc`.
      known: [path.posix.join(home, '.local', 'bin')],
      marker: PATH_MARKER,
      // printenv, not $PATH: fish prints that one with spaces.
      probe: login([
        '-i',
        '-c',
        `echo; echo '${PATH_MARKER}'; /usr/bin/printenv PATH`,
      ]),
    },
    gitToolsProbe: () => ({ command: 'xcode-select', args: ['-p'] }),
    pythonVersionArgs: () => [
      ['python3', '--version'],
      ['python', '--version'],
    ],
    appleStub: (name) => macAppleStub(toolCommand, name),
    installers: ['brew', 'npm'],
    installWays: (check, has): SetupWay[] => {
      const brew = (formula: string, cask = false) =>
        has.brew ? [brewWay(formula, cask)] : [];
      switch (check) {
        case 'git':
          return [
            {
              id: 'xcode',
              label: "Apple's command line tools",
              commandLine: 'xcode-select --install',
              // It opens Apple's installer window and exits at once.
              handsOff: true,
            },
          ];
        case 'node':
          return brew('node');
        case 'az':
          return brew('azure-cli');
        case 'claude':
          return [
            scriptWay('curl -fsSL https://claude.ai/install.sh | bash'),
            ...brew('claude-code', true),
          ];
        case 'opencode':
          return [...brew('opencode'), ...npmWay('opencode', has)];
        case 'copilot':
          return [...brew('copilot-cli', true), ...npmWay('copilot', has)];
        case 'codex':
          return [...brew('codex', true), ...npmWay('codex', has)];
      }
    },
    setupStandIn: (text, fail) =>
      `echo ${shellQuote(text)} && ${fail ? 'exit 1' : 'sleep 2'}`,
    toolCommand,
    copilotCommand: () => login(['-c', 'exec copilot']),
    codexCommand: (base, args = []) =>
      login([
        '-c',
        [`exec ${base?.trim() || 'codex'}`, ...args.map(shellQuote)].join(' '),
      ]),
    opencodeCommand: (base, args = [], prompt) =>
      login([
        '-c',
        [
          `exec ${base?.trim() || 'opencode'}`,
          ...[...args, ...(prompt ? ['--prompt', prompt] : [])].map(shellQuote),
        ].join(' '),
      ]),
    userSecretsDir: (id) =>
      env.HOME
        ? path.posix.join(env.HOME, '.microsoft', 'usersecrets', id)
        : null,
    editorCommand: (p) => ({ command: 'code', args: [p] }),
    editorGotoCommand: (wt, f, line, col) => ({
      command: 'code',
      args: [wt, '-g', `${f}:${line ?? 1}:${col ?? 1}`],
    }),
    killTree: darwinKillTree,
    spawnDetached,
    oneDrive: async () => {
      const accounts = oneDriveAccounts();
      return {
        installed: accounts.length > 0 || exists('/Applications/OneDrive.app'),
        running: await oneDriveRunning(),
        accounts,
        libraries: [],
      };
    },
    oneDriveRunning,
    openTeams: async () => {
      if (!(await opened(['-a', 'Microsoft Teams'])))
        await opened(['https://teams.microsoft.com']);
    },
    openOneDrive: async () => {
      await opened(['-a', 'OneDrive']);
    },
  };
}

/**
 * Apple's stand-ins in /usr/bin: python3 runs only with the command line tools there (`xcode-select -p`), java only
 * when `java_home` finds a JDK. `command -v` says where a name resolves without running it.
 */
export function macAppleStub(
  toolCommand: (name: string, args: string[]) => Command,
  name: string,
): AppleStub | null {
  const guard: Record<string, Command> = {
    python3: { command: 'xcode-select', args: ['-p'] },
    java: { command: '/usr/libexec/java_home', args: [] },
  };
  if (!Object.hasOwn(guard, name)) return null;
  return {
    path: `/usr/bin/${name}`,
    lookup: toolCommand('command', ['-v', name]),
    guard: guard[name],
  };
}
