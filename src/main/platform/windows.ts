import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ONEDRIVE_TIMEOUT_MS,
  type Command,
  type OneDriveAccount,
  type OneDriveLibrary,
  type Platform,
  type RunCommand,
} from './Platform';
import { isInside } from '../paths';
import { execProgram, taskkill } from './program';
import { run as execRun, runHere } from './run';
import { spawnDetached } from './spawnDetached';
import { npmWay, scriptWay, wingetWay } from './setupWays';
import type { SetupWay } from '../../shared/setup';
import { escapeRegExp } from '../../shared/text';

/** Makes a prompt safe to pass through a .cmd/.bat shim: no quotes or cmd.exe metacharacters. */
export function shimSafePrompt(s: string): string {
  return s
    .replaceAll('"', "'")
    .replace(/[&|<>^%]/g, '')
    .replace(/ {2,}/g, ' ');
}

/** PowerShell treats U+2018..U+201B like an ASCII single quote inside '...' strings, so double them too. */
const SINGLE_QUOTES = new RegExp(
  `['${[0x2018, 0x2019, 0x201a, 0x201b].map((c) => String.fromCharCode(c)).join('')}]`,
  'g',
);
const psQuote = (s: string): string =>
  `'${s.replace(SINGLE_QUOTES, (q) => q + q)}'`;

/**
 * Runs a setup command line and turns its outcome into an exit code, the same on PowerShell 5.1 and 7.
 * Fails with the last native exit code, or with 1 when a cmdlet error or a missing command was reported.
 * Native stderr never fails the command: 5.1 wraps it in NativeCommandError records when output is
 * redirected, so those are passed through to stderr as text and not counted (no $ErrorActionPreference
 * = 'Stop', which would make them terminating). `$?` is not used: it stays true after `& { ... }` even
 * when an error was written inside. The command sits on its own lines so a trailing # comment is harmless.
 */
const psSetupWrapper = (cmd: string): string =>
  [
    '$shellieFailed = $false',
    '& {',
    cmd,
    '} 2>&1 | ForEach-Object {',
    '  if ($_ -is [System.Management.Automation.ErrorRecord]) {',
    `    if ("$($_.FullyQualifiedErrorId)" -notlike 'NativeCommandError*') { $shellieFailed = $true }`,
    '    [Console]::Error.WriteLine("$_")',
    '  } else { $_ }',
    '}',
    'if ($LASTEXITCODE) { exit $LASTEXITCODE }',
    'if ($shellieFailed) { exit 1 }',
  ].join('\n');

/**
 * Runs a command line in a pty (a `run` terminal such as the dev server) and passes on the last native
 * exit code. No pipe: the program writes straight to the console, so it sees a TTY, its UTF-8 output
 * is not decoded through the OEM code page and its logs are not block-buffered. In a real console
 * PowerShell 5.1 does not wrap native stderr in error records, so the setup wrapper is not needed here.
 * A `throw` still exits 1 under -Command. The command sits on its own lines (trailing # comments).
 */
const psRunWrapper = (cmd: string): string =>
  ['& {', cmd, '}', 'if ($LASTEXITCODE) { exit $LASTEXITCODE }'].join('\n');

/** The start of every PowerShell command line Shellie builds. */
const BASE_ARGS = ['-NoLogo', '-ExecutionPolicy', 'Bypass'];

/**
 * Killing git.exe (or an agent) leaves its helpers (a credential prompt, ssh, a hook's shell) running, and they keep
 * the worktree locked, so taskkill /T takes the whole tree first.
 */
export const windowsKillTree: Platform['killTree'] = (pid, kill, done) => {
  if (pid === undefined) {
    kill();
    done();
    return;
  }
  const after = () => {
    kill();
    done();
  };
  void execProgram(taskkill(pid)).then(after, after);
};

/**
 * The accounts in `reg query HKCU\Software\Microsoft\OneDrive\Accounts /s`: a `Business<n>` key with a
 * `UserFolder` is a work account (named by `DisplayName`), `Personal` the personal one. Keys without a folder are skipped.
 */
function parseOneDriveAccounts(out: string): OneDriveAccount[] {
  const accounts: OneDriveAccount[] = [];
  let key: string | null = null;
  let values: Record<string, string> = {};
  const flush = () => {
    const folder = values.UserFolder;
    const personal = key !== null && /^personal$/i.test(key);
    if (key && folder && (personal || /^business\d*$/i.test(key))) {
      accounts.push({
        kind: personal ? 'personal' : 'work',
        name: personal
          ? 'Personal'
          : values.DisplayName || path.win32.basename(folder),
        root: folder,
      });
    }
  };
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const k = /^HKEY_\w+\\.*\\Accounts\\([^\\]+)$/i.exec(line);
    if (k) {
      flush();
      key = k[1];
      values = {};
      continue;
    }
    if (/^HKEY_/i.test(line)) {
      flush();
      key = null;
      values = {};
      continue;
    }
    const v = /^\s+(\w+)\s+REG_\w+\s+(.*)$/.exec(line);
    if (v && key) values[v[1]] = v[2];
  }
  flush();
  return accounts;
}

/** What a byte that is not UTF-8 is read as: `reg` prints in the console's code page. */
const UNREADABLE = '\ufffd';

/**
 * The accounts with each folder that could not be read replaced by the one in OneDrive's own environment variable,
 * which Node gets in Unicode. Left out without one, or when another account has that folder: a path that does not exist
 * helps nobody.
 */
function repairRoots(
  accounts: OneDriveAccount[],
  env: NodeJS.ProcessEnv,
): OneDriveAccount[] {
  const taken = new Set(accounts.map((a) => a.root.toLowerCase()));
  return accounts.flatMap((a) => {
    if (!a.root.includes(UNREADABLE)) return [a];
    const root =
      a.kind === 'work' ? env.OneDriveCommercial : env.OneDriveConsumer;
    if (!root || taken.has(root.toLowerCase())) return [];
    taken.add(root.toLowerCase());
    const name = a.name.includes(UNREADABLE)
      ? path.win32.basename(root).replace(/^OneDrive - /, '')
      : a.name;
    return [{ ...a, name, root }];
  });
}

/** The `MountPoint` of every key in `reg query HKCU\Software\SyncEngines\Providers\OneDrive /s`: each folder OneDrive syncs. */
const parseMountPoints = (out: string): string[] =>
  [...out.matchAll(/^[ \t]+MountPoint[ \t]+REG_\w+[ \t]+(.*)$/gim)]
    .map((m) => m[1].trim())
    .filter((p) => path.win32.isAbsolute(p));

/** The names `name` can stand for: each stretch the console could not print was one or more letters beyond ASCII. */
const readsAs = (name: string): RegExp =>
  new RegExp(
    `^${name
      .split(/\ufffd+/)
      .map(escapeRegExp)
      .join('[\\u0080-\\uffff]+')}$`,
    'i',
  );

/**
 * A path the console could not print, found by listing the folders under the home folder (whose own name is known).
 * Null when it is not under there, or when not exactly one folder fits.
 */
function underHome(
  broken: string,
  home: string,
  folders: (dir: string) => string[],
): string | null {
  const parts = broken.split('\\').filter(Boolean);
  const homeParts = home.split('\\').filter(Boolean);
  if (!homeParts.every((p, i) => readsAs(parts[i] ?? '').test(p))) return null;
  let at = home;
  for (const part of parts.slice(homeParts.length)) {
    const fits = part.includes(UNREADABLE)
      ? folders(at).filter((n) => readsAs(part).test(n))
      : [part];
    if (fits.length !== 1) return null;
    at = path.win32.join(at, fits[0]);
  }
  return at;
}

const foldersIn = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => !e.isFile())
      .map((e) => e.name);
  } catch {
    return [];
  }
};

/** What OneDrive syncs changes when the person does something, and starting processes is slow here. */
const REGISTRY_MS = 60_000;

/** Windows: PowerShell 7 if installed, else Windows PowerShell 5.1. */
export function windowsPlatform(
  env: NodeJS.ProcessEnv,
  deps: {
    which: (name: string) => string | null;
    exists?: (p: string) => boolean;
    run?: RunCommand;
    folders?: (dir: string) => string[];
    now?: () => number;
  },
): Platform {
  const run = deps.run ?? execRun;
  const now = deps.now ?? (() => performance.now());
  const home = env.USERPROFILE ?? os.homedir();
  const t = { timeoutMs: ONEDRIVE_TIMEOUT_MS };
  const localAppData =
    env.LOCALAPPDATA ?? path.win32.join(home, 'AppData', 'Local');
  const oneDriveExe = path.win32.join(
    localAppData,
    'Microsoft',
    'OneDrive',
    'OneDrive.exe',
  );
  const start = async (target: string) =>
    (await (deps.run ?? runHere)('cmd', ['/c', 'start', '', target], t))
      .code === 0;
  type Registry = { accounts: OneDriveAccount[]; mounts: string[] };
  let known: Registry = { accounts: [], mounts: [] };
  /** Null: the question did not start or ran out of time, which is no answer. */
  const query = async (key: string): Promise<string | null> => {
    const r = await run('reg', ['query', key, '/s'], t);
    return r.code === -1 ? null : r.code === 0 ? r.stdout : '';
  };
  const readRegistry = async (): Promise<Registry> => {
    const said = await query('HKCU\\Software\\Microsoft\\OneDrive\\Accounts');
    const accounts =
      said === null ? known.accounts : parseOneDriveAccounts(said);
    const engines = accounts.some((a) => a.kind === 'work')
      ? await query('HKCU\\Software\\SyncEngines\\Providers\\OneDrive')
      : '';
    known = {
      accounts,
      mounts: engines === null ? known.mounts : parseMountPoints(engines),
    };
    return known;
  };
  let asked: { at: number; answer: Promise<Registry> } | null = null;
  /** The registry as it was at most a minute ago: a guide looks every few seconds. */
  const registry = (): Promise<Registry> => {
    if (!asked || now() - asked.at >= REGISTRY_MS)
      asked = { at: now(), answer: readRegistry() };
    return asked.answer;
  };
  /** The folders added with "Sync"; `accounts` as they can be used, the registry's as it printed them. */
  const librariesOf = (
    r: Registry,
    accounts: OneDriveAccount[],
  ): OneDriveLibrary[] => {
    // entries stay after signing out
    if (!accounts.some((a) => a.kind === 'work')) return [];
    const inAccount = (p: string) =>
      [...r.accounts, ...accounts].some((a) => isInside(a.root, p, path.win32));
    const found = new Map<string, OneDriveLibrary>();
    for (const mount of r.mounts) {
      if (inAccount(mount)) continue;
      const at = mount.includes(UNREADABLE)
        ? underHome(mount, home, deps.folders ?? foldersIn)
        : path.win32.resolve(mount);
      if (at && !inAccount(at) && exists(at) && !found.has(at.toLowerCase()))
        found.set(at.toLowerCase(), {
          path: at,
          name: path.win32.basename(at),
        });
    }
    return [...found.values()];
  };
  const oneDriveRunning = async () => {
    const r = await run(
      'tasklist',
      ['/FI', 'IMAGENAME eq OneDrive.exe', '/NH', '/FO', 'CSV'],
      t,
    );
    return r.code === 0 ? /"OneDrive\.exe"/i.test(r.stdout) : null;
  };
  const exists = deps.exists ?? existsSync;
  const shell = deps.which('pwsh') ?? 'powershell.exe';
  const ps = (command: string): Command => ({
    command: shell,
    args: [...BASE_ARGS, '-NoProfile', '-Command', command],
  });

  const toolCommand = (name: string, args: string[]): Command =>
    ps(`& ${[name, ...args].map(psQuote).join(' ')}`);

  /**
   * VS Code's own Code.exe next to the `bin\code.cmd` on PATH, started directly (#73): no hidden
   * PowerShell and cmd.exe in between, and no ELECTRON_RUN_AS_NODE trip through its CLI script.
   */
  const vscode = (args: string[]): Command => {
    const shim = deps.which('code');
    if (!shim) throw new Error('VS Code (code) is not on PATH');
    const exe = path.win32.join(
      path.win32.dirname(path.win32.dirname(shim)),
      'Code.exe',
    );
    if (exists(exe)) return { command: exe, args };
    return ps(
      `& code ${args.map((a) => (a === '-g' ? a : psQuote(a))).join(' ')}`,
    );
  };

  /** Native .exe runs directly (node-pty quotes args for ConPTY); shims go through PowerShell. */
  const nonInteractive = (command: string): Command => ({
    command: shell,
    args: [...BASE_ARGS, '-NoProfile', '-NonInteractive', '-Command', command],
  });

  /**
   * `flags` are Shellie's own tokens (no user text), so they are quoted for PowerShell; a prompt goes through an env var.
   * `base` is a repo's own command line, the user's PowerShell text: it always runs through PowerShell, unquoted.
   */
  const tool = (
    name: string,
    flags: string[],
    promptEnv: string | null = null,
    base?: string,
    /** A positional argument after everything else (Claude's first message, OpenCode's --prompt value), passed like `promptEnv`. */
    positional: string | null = null,
  ): Command => {
    const own = base?.trim();
    const found = own ? null : deps.which(name);
    const texts = [promptEnv, positional];
    if (found && found.toLowerCase().endsWith('.exe'))
      return {
        command: found,
        args: [...flags, ...texts.filter((t) => t !== null)],
      };
    // Not on PATH, or an npm shim: the same command line either way, so a missing tool fails in PowerShell
    // with the flags it was given ("not recognized") instead of a bare name that drops them.
    const line = [`& ${own || name}`, ...flags.map(psQuote)];
    const env: Record<string, string> = {};
    if (promptEnv !== null) {
      line.push('$env:SHELLIE_CLAUDE_PROMPT');
      env.SHELLIE_CLAUDE_PROMPT = shimSafePrompt(promptEnv);
    }
    if (positional !== null) {
      line.push('$env:SHELLIE_CLAUDE_FIRST_MESSAGE');
      env.SHELLIE_CLAUDE_FIRST_MESSAGE = shimSafePrompt(positional);
    }
    return Object.keys(env).length
      ? { ...ps(line.join(' ')), env }
      : ps(line.join(' '));
  };

  return {
    shellLabel: 'PowerShell',
    interactiveShell: () => ({
      command: shell,
      args: [...BASE_ARGS],
    }),
    // Looking a command up costs far less than starting it to find out.
    shellCommand: (cmd, needs) =>
      nonInteractive(
        needs
          ? `if (-not (Get-Command ${psQuote(needs)} -ErrorAction SilentlyContinue)) { exit 127 }\n${psSetupWrapper(cmd)}`
          : psSetupWrapper(cmd),
      ),
    // The arguments travel as JSON in an env var, read as data and splatted: never part of the command text.
    runCommand: (cmd, args = []) =>
      args.length === 0
        ? nonInteractive(psRunWrapper(cmd))
        : {
            ...nonInteractive(
              [
                '$shellieArgs = [string[]](ConvertFrom-Json $env:SHELLIE_RUN_ARGS)',
                psRunWrapper(`${cmd} @shellieArgs`),
              ].join('\n'),
            ),
            env: { SHELLIE_RUN_ARGS: JSON.stringify(args) },
          },
    setupCommands: (cmds) =>
      nonInteractive(
        cmds
          .map((c) =>
            [`Write-Host ${psQuote(`$ ${c}`)}`, psRunWrapper(c)].join('\n'),
          )
          .join('\n'),
      ),
    // The context is the value of the last flag, so it can travel in the env var like any prompt.
    claudeCommand: (context, flags = [], base, prompt) =>
      tool(
        'claude',
        context === null ? flags : [...flags, '--append-system-prompt'],
        context,
        base,
        prompt || null,
      ),
    probeCommand: (name) =>
      ps(`(Get-Command ${name} -ErrorAction Stop).Source; & ${name} --version`),
    pathProbe: () =>
      ps(
        [
          `(Get-Item 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')`,
          `'---'`,
          `(Get-Item 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')`,
        ].join('; '),
      ),
    // The py launcher first: `python` may be the Store's stand-in.
    pythonVersionArgs: () => [
      ['py', '-3', '--version'],
      ['python', '--version'],
    ],
    installers: ['winget', 'npm'],
    codexSandbox: 'chosen',
    installWays: (check, has): SetupWay[] => {
      const winget = (id: string) => (has.winget ? [wingetWay(id)] : []);
      switch (check) {
        case 'git':
          return winget('Git.Git');
        case 'node':
          return winget('OpenJS.NodeJS.LTS');
        case 'az':
          return winget('Microsoft.AzureCLI');
        case 'claude':
          return [
            scriptWay('irm https://claude.ai/install.ps1 | iex'),
            ...winget('Anthropic.ClaudeCode'),
          ];
        case 'opencode':
          return npmWay('opencode', has);
        case 'copilot':
          return [...winget('GitHub.Copilot'), ...npmWay('copilot', has)];
        case 'codex':
          return npmWay('codex', has);
      }
    },
    setupStandIn: (text, fail) =>
      `Write-Output ${psQuote(text)}; ${fail ? 'exit 1' : 'Start-Sleep 2'}`,
    toolCommand,
    copilotCommand: () => tool('copilot', []),
    codexCommand: (base, args = [], prompt) =>
      tool('codex', args, null, base, prompt || null),
    // The prompt is the value of the last flag, passed like Claude's first message (an env var through a shim).
    opencodeCommand: (base, args = [], prompt) =>
      tool(
        'opencode',
        prompt ? [...args, '--prompt'] : args,
        null,
        base,
        prompt || null,
      ),
    userSecretsDir: (id) => {
      const appData =
        env.APPDATA ??
        (env.USERPROFILE
          ? path.win32.join(env.USERPROFILE, 'AppData', 'Roaming')
          : null);
      return appData === null
        ? null
        : path.win32.join(appData, 'Microsoft', 'UserSecrets', id);
    },
    // System.Drawing reads EMF, WMF, TIFF and BMP (GDI+), on Windows PowerShell 5.1 and PowerShell 7 alike.
    rasterizeCommand: (src, dest) =>
      /\.(emf|wmf|tiff?|bmp)$/i.test(src)
        ? ps(
            [
              'Add-Type -AssemblyName System.Drawing',
              `$img = [System.Drawing.Image]::FromFile(${psQuote(src)})`,
              `$img.Save(${psQuote(dest)}, [System.Drawing.Imaging.ImageFormat]::Png)`,
              '$img.Dispose()',
            ].join('\n'),
          )
        : null,
    editorCommand: (p) => vscode([p]),
    editorGotoCommand: (wt, f, line, col) =>
      vscode([wt, '-g', `${f}:${line ?? 1}:${col ?? 1}`]),
    killTree: windowsKillTree,
    spawnDetached,
    oneDrive: async () => {
      const r = await registry();
      const accounts = repairRoots(r.accounts, env);
      return {
        installed: r.accounts.length > 0 || exists(oneDriveExe),
        running: await oneDriveRunning(),
        accounts,
        libraries: librariesOf(r, accounts),
      };
    },
    oneDriveRunning,
    openTeams: async () => {
      if (!(await start('msteams:')))
        await start('https://teams.microsoft.com');
    },
    openOneDrive: async () => {
      await start(oneDriveExe);
    },
  };
}
