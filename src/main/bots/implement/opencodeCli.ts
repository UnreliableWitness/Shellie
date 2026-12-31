import { LOOK_SERVER, LOOK_TOOL } from '../look/lookServer';
import { reportKind, type ReportKind } from './buildCli';
import { closeSync, existsSync, fstatSync, openSync, readSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOT_AGENT_LABELS, BOT_JOB_TITLE } from '../../../shared/bots';
import { isOpencodeModel } from '../../../shared/brain';
import type { Task } from '../../../shared/types';
import { OUT_OF_USAGE } from '../../brain/jobReason';
import { openCodeTokens } from '../../budget/openCode';
import { isInside, sameFolder, toRel } from '../../paths';
import type { Platform } from '../../platform/Platform';
import { sizeOf, type Sized } from '../../pricing/requests';
import {
  terminalWorkspace,
  type AgentLaunch,
  type LaunchDef,
  type Unwatched,
} from '../../tasks/agentLaunch';
import { processAlive } from '../../terminalHost/pidFile';
import { BRAIN_AGENT } from '../../../shared/brainAgent';
import { usedOf } from '../../agents/claudeOutput';
import { obj } from '../report';
import {
  lastReport,
  pushNowhere,
  PUSHES,
  START,
  type BuildAgentCall,
  type BuildCli,
  type Listener,
  type Started,
} from './buildCli';
import {
  GUARD_SOURCE,
  type GuardLine,
  type GuardOptions,
} from './opencodeGuard';
import { askOpencode } from './opencodeHere';
import {
  agentFile,
  narrowed,
  packageAgents,
  packageSkills,
  type Rules,
} from './opencodePackages';
import { pluginBlock } from './opencodePlugins';
import { providerSettings } from './opencodeProviders';

/**
 * The builder and the reviewer as OpenCode. It loads a configuration that Shellie wrote for this one call and nothing of
 * the person or the repository but the sign-ins and the settings of the providers, and for the builder the skills and
 * helpers of the repositories (`opencodePackages.ts`). OpenCode's rules cannot say all that
 * Claude Code's can, so a plugin of Shellie's own holds the agents to the rest (`opencodeGuard.ts`).
 */

const BUILDER = 'shellie-builder';
const HELPER = 'shellie-helper';
const REVIEWER = 'shellie-reviewer';
/** How the folder of a call begins, before the process and what nobody can guess. */
const HOME = 'shellie-call-';

const remove = (folder: string) =>
  fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });

/**
 * What a Shellie that is gone could not clean up, with settings of providers in it: the process is in the name, so the
 * folder of one that runs stays. Never fails.
 */
export const cleanLeftCalls = async (): Promise<void> => {
  const names = await fs.readdir(os.tmpdir()).catch((): string[] => []);
  for (const name of names) {
    const pid = Number(new RegExp(`^${HOME}(\\d+)-`).exec(name)?.[1] ?? 0);
    if (pid > 0 && !processAlive(pid))
      await remove(path.join(os.tmpdir(), name)).catch(() => undefined);
  }
};

/** The name of a call's session, by which it is found when Shellie stopped before it knew the id. */
export const buildTitle = (mark: string): string =>
  `${BOT_JOB_TITLE} build ${mark}`;

type Folders = Pick<Unwatched, 'brain' | 'secrets'> & {
  worktrees: string[];
  /** Where it stands. */
  cwd: string;
  out: string;
  /** The names of the helpers from the repositories. */
  helpers: string[];
};

const each = (keys: string[], v: 'allow' | 'deny') =>
  Object.fromEntries(keys.map((k) => [k, v]));
const LOOKS = each(['glob', 'grep', 'list', 'doom_loop'], 'allow') as Rules;
const FOLDER = /[\\/]\*\*$/;
/** OpenCode asks its rules with the path from the folder it stands in, and for some tools with the whole one. */
const bothWays = (cwd: string, files: string[]) =>
  files.flatMap((f) => [toRel(cwd, f), f.replaceAll('\\', '/')]);
const allIn = (folders: string[]) =>
  folders.flatMap((f) => [`${f}/*`, `${f}/**`]);

function builderRules(o: Folders, servers: Rules): Rules {
  const secrets = each(bothWays(o.cwd, o.secrets), 'deny');
  const others = o.worktrees.filter((w) => !sameFolder(w, o.cwd));
  return {
    '*': 'deny',
    ...servers,
    ...LOOKS,
    ...(each(
      ['todowrite', 'webfetch', 'websearch', 'skill'],
      'allow',
    ) as Rules),
    read: { '*': 'allow', ...secrets },
    // The last rule that fits counts.
    edit: {
      '*': 'allow',
      ...each(['../**', '/**', '?:/**'], 'deny'),
      ...each(
        [...others, o.out].map((f) => `${toRel(o.cwd, f)}/**`),
        'allow',
      ),
      ...each(['.git', '.git/**'], 'deny'),
      ...each(
        others.map((f) => `${toRel(o.cwd, f)}/.git`),
        'deny',
      ),
      ...secrets,
    },
    bash: {
      '*': 'allow',
      ...each(
        PUSHES.flatMap((p) => [p, `${p} *`]),
        'deny',
      ),
    },
    // A command may stand elsewhere (`cd ..`), as for Claude Code; the tools for files are held by `edit`.
    external_directory: 'allow',
    task: {
      '*': 'deny',
      [HELPER]: 'allow',
      ...(o.brain ? { [BRAIN_AGENT]: 'allow' } : {}),
      ...each(o.helpers, 'allow'),
    },
  };
}

/** The one that answers from the brain only reads. */
const brainRules = (o: Folders): Rules => ({
  '*': 'deny',
  ...LOOKS,
  read: { '*': 'allow', ...each(bothWays(o.cwd, o.secrets), 'deny') },
  external_directory: {
    '*': 'deny',
    ...each(allIn(o.brain ? [o.brain] : []), 'allow'),
  },
});

/** The servers of the person, each that is a program with the environment a command gets: it looks there for its settings. */
const withEnvironment = (
  servers: Record<string, unknown>,
  env: Record<string, string>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(servers).map(([name, s]) => {
      const server = obj(s);
      return [
        name,
        Array.isArray(server?.command)
          ? { ...server, environment: { ...env, ...obj(server.environment) } }
          : s,
      ];
    }),
  );

function reviewerRules(o: Folders, looks: boolean): Rules {
  return {
    '*': 'deny',
    ...LOOKS,
    read: { '*': 'allow', ...each(bothWays(o.cwd, o.secrets), 'deny') },
    ...(looks
      ? { edit: 'deny', [`${LOOK_SERVER}_${LOOK_TOOL}`]: 'allow' }
      : { edit: { '*': 'deny', [`${toRel(o.cwd, o.out)}/**`]: 'allow' } }),
    external_directory: {
      '*': 'deny',
      ...each(
        allIn([...o.worktrees, ...(o.brain ? [o.brain] : []), o.out]),
        'allow',
      ),
    },
  };
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const read = (line: string): Record<string, unknown> | null => {
  try {
    return obj(JSON.parse(line));
  } catch {
    return null;
  }
};

/** What is over until someone pays or a day passes. */
const USED_UP =
  /usage limit|quota|credit|insufficient (balance|funds)|payment required|out of (extra )?usage|(?<!context )limit reached/i;
/** What is over in a moment, mostly. OpenCode tries for ever: after this many tries it is not. */
const TOO_FAST = /rate.?limit|too many requests|\b429\b/i;
const TRIES = 5;
/** A next try later than this is not waited for. */
const WAIT_MS = 5 * 60_000;

const isLimit = (r: Extract<GuardLine, { says: 'retry' }>): boolean =>
  r.why !== null ||
  USED_UP.test(r.message) ||
  r.next - Date.now() > WAIT_MS ||
  (r.attempt >= TRIES && TOO_FAST.test(r.message));

export function opencodeListener(
  kind: ReportKind,
  model: string,
  /** Whether Shellie's guard is there. */
  guarded: () => boolean,
): Listener {
  const open = new Set<unknown>();
  /** The line that says a tool is done can come before the guard's own that it began. */
  const done = new Set<unknown>();
  const requests = new Map<string, Sized>();
  const helpers = new Set<string>();
  let peak = 0;
  let said: string[] = [];
  let checked = false;
  let over = false;

  const end = (failed: string, limit = false) => {
    heard.result = { failed, limit };
    over = true;
  };
  const count = (message: string, of: string, tokens: unknown) => {
    if (message) {
      const { reasoningTokens: _, ...all } = openCodeTokens(tokens);
      requests.set(message, { model: of, t: all, size: sizeOf(all) });
    }
  };
  function guard(e: GuardLine): void | false {
    switch (e.says) {
      case 'session':
        if (e.parent === null) heard.session ??= e.id;
        else helpers.add(e.id);
        return;
      case 'end':
        open.delete(e.call);
        done.add(e.call);
        return;
      case 'used':
        return count(e.message, e.model, e.tokens);
      case 'retry':
        if (isLimit(e)) end(e.message || 'it is out of usage', true);
        // No sign of life: OpenCode tries for ever.
        return false;
    }
  }

  const heard: { -readonly [K in keyof Listener]: Listener[K] } = {
    session: null,
    result: null,
    said: () => lastReport(said.join('\n'), kind),
    silent: () => said.join('').trim() === '',
    toolRuns: () => open.size > 0,
    // OpenCode does not wait for what a command left running.
    inBackground: () => false,
    leftRunning: () => false,
    over: () => over,
    helpers: () => [...helpers],
    used: () => usedOf([...requests.values()]),
    peak: () => peak,
    take(line) {
      const e = read(line);
      if (!e || over) return;
      if (e.type === 'shellie') return guard(e as unknown as GuardLine);
      if (!checked && e.type !== 'error') {
        checked = true;
        if (!guarded())
          return end('it ran without Shellie’s guard, so it was ended');
      }
      if (typeof e.sessionID === 'string' && e.sessionID)
        heard.session ??= e.sessionID;
      const part = obj(e.part) ?? {};
      switch (e.type) {
        case 'step_start':
          heard.result = null;
          said = [];
          return;
        case 'text':
          said.push(text(part.text));
          return;
        case 'tool_use': {
          const status = obj(part.state)?.status;
          if (status === 'completed' || status === 'error') {
            open.delete(part.callID);
            done.add(part.callID);
          } else if (
            // What a helper does is told by itself; while its provider does not answer, that is nothing.
            part.tool !== 'task' &&
            !done.has(part.callID)
          )
            open.add(part.callID);
          return;
        }
        case 'step_finish':
          count(text(part.messageID), model, part.tokens);
          // OpenCode prints the steps of its own session only: those of a helper come from the guard.
          peak = Math.max(peak, sizeOf(openCodeTokens(part.tokens)));
          // `tool-calls` as the last one: it was refused a question, and nothing was handed in.
          if (part.reason === 'stop') {
            open.clear();
            heard.result = { failed: null, limit: false };
          }
          return;
        case 'error': {
          const error = obj(e.error) ?? {};
          const data = obj(error.data) ?? {};
          const why = text(data.message) || text(error.name) || 'an error';
          heard.result = {
            failed: why,
            limit:
              data.statusCode === 429 ||
              USED_UP.test(why) ||
              OUT_OF_USAGE.test(why),
          };
        }
      }
    },
  };
  return heard;
}

/** An error line holds the answer of the provider with its headers: only what went wrong is kept. */
function tidy(line: string): string {
  const e = read(line);
  if (e?.type !== 'error') return line;
  const error = obj(e.error) ?? {};
  const data = obj(error.data) ?? {};
  return JSON.stringify({
    type: 'error',
    sessionID: e.sessionID,
    error: {
      name: error.name,
      data: { message: data.message, statusCode: data.statusCode },
    },
  });
}

/** What the guard wrote since the last look, as lines. A tool that starts looks as OpenCode's own line for one. */
function follower(file: string): () => string[] {
  let at = 0;
  let rest = Buffer.alloc(0);
  return () => {
    let fd: number;
    try {
      fd = openSync(file, 'r');
    } catch {
      return [];
    }
    try {
      const more = Buffer.alloc(Math.max(0, fstatSync(fd).size - at));
      const n = readSync(fd, more, 0, more.length, at);
      at += n;
      const all = Buffer.concat([rest, more.subarray(0, n)]);
      const cut = all.lastIndexOf(10) + 1;
      rest = all.subarray(cut);
      return all
        .subarray(0, cut)
        .toString('utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const e = read(line) as GuardLine | null;
          return e?.says === 'start'
            ? JSON.stringify({
                type: 'tool_use',
                part: {
                  callID: e.call,
                  tool: e.tool,
                  state: { status: 'running', input: e.input },
                },
              })
            : line;
        });
    } finally {
      closeSync(fd);
    }
  };
}

/** Without these OpenCode first gets its plugin package from npm, and waits for that when there is a plugin. */
const DEPENDENCIES = { '@opencode-ai/plugin': '*' };
const SEED: Record<string, unknown> = {
  'package.json': { dependencies: DEPENDENCIES },
  'package-lock.json': {
    lockfileVersion: 3,
    packages: { '': { dependencies: DEPENDENCIES } },
  },
  'node_modules/.keep': '',
};

/** What a repository tells its agents, which OpenCode does not read now that it reads nothing of the repository. */
async function instructionsOf(worktrees: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const w of worktrees)
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      const file = path.join(w, name);
      const real = await fs.realpath(file).catch(() => null);
      if (!real || !isInside(await fs.realpath(w), real)) continue;
      found.push(file);
      break;
    }
  return found;
}

export function opencodeCli(d: {
  launch: Pick<AgentLaunch, 'prepare' | 'unwatched'>;
  platform: Pick<Platform, 'opencodeCommand'>;
  git: { run: (cwd: string, args: string[]) => Promise<unknown> };
  /** The folder a session belongs to; null when OpenCode does not have it. */
  sessionFolder: (id: string) => string | null | Promise<string | null>;
  /** The names of the remotes in the task's worktrees. */
  remotes: (task: Task) => Promise<string[]>;
  env: NodeJS.ProcessEnv;
}): BuildCli {
  const DEF: LaunchDef = { kind: 'opencode', label: 'Implementer' };

  /** The folder of each call that runs, by its `out`. */
  const homes = new Map<string, string>();
  /** Beside `out`: OpenCode names this file to the agent, so it does not lie with the keys. */
  const contextOf = (o: BuildAgentCall) =>
    path.join(path.dirname(o.out), 'opencode-context.md');

  async function start(
    o: BuildAgentCall,
    session: string | null,
    mark: string,
  ): Promise<Started> {
    const { model } = o;
    // It holds a copy of the provider settings, so nothing the agent is told or can guess leads there.
    const home = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), `${HOME}${process.pid}-`)),
    );
    homes.set(o.out, home);
    const builds = o.kind === 'build';
    const look = o.kind === 'review' ? o.look : undefined;
    const put = async (name: string, content: unknown) => {
      const file = path.join(home, name);
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await fs.writeFile(
        file,
        typeof content === 'string' ? content : JSON.stringify(content),
        { mode: 0o600 },
      );
      return file;
    };
    const prepared = await d.launch.prepare(o.task, DEF);
    const given = d.launch.unwatched(o.task, prepared, START);
    // OpenCode knows a session by the real folder, and waits for ever in another.
    const cwd = await fs.realpath(builds ? given.cwd : o.work);
    const out = await fs.realpath(o.out);
    const worktrees = await Promise.all(
      given.worktrees.map((w) => fs.realpath(w.path)),
    );
    // A folder of its own to OpenCode: else it looks for a repository in the folders above.
    if (!builds) await d.git.run(o.work, ['init', '-q', '--template=']);

    const provider = await providerSettings(
      d.env,
      undefined,
      builds ? cwd : null,
    );
    const { servers, rules: serverRules } = provider.mcp;
    const secrets = [
      ...given.secrets,
      `${home}/**`,
      ...provider.files,
      // What the builder noted down is not for who judges its work.
      ...(builds ? [] : worktrees.map((w) => `${w}/.shellie/**`)),
    ];
    const theirs = builds ? await packageAgents(worktrees) : [];
    const folders: Folders = {
      cwd,
      out,
      worktrees,
      brain: given.brain,
      secrets,
      helpers: theirs.map((a) => a.name),
    };
    const noPush = pushNowhere(await d.remotes(o.task), d.env);
    const helper: Rules = {
      ...builderRules(folders, serverRules),
      task: 'deny',
    };
    const rules: Record<string, Rules> = builds
      ? {
          [BUILDER]: builderRules(folders, serverRules),
          [HELPER]: helper,
          ...Object.fromEntries(
            theirs.map((a) => [a.name, narrowed(helper, a.own)]),
          ),
          ...(given.brainAgent ? { [BRAIN_AGENT]: brainRules(folders) } : {}),
        }
      : { [REVIEWER]: reviewerRules(folders, look !== undefined) };
    const guard: GuardOptions = {
      ready: path.join(home, 'ready'),
      events: path.join(home, 'events'),
      agents: rules,
      secrets: secrets.map((s) => ({
        path: s.replace(FOLDER, ''),
        dir: FOLDER.test(s),
      })),
      copies: given.copies.under.flatMap((under) =>
        given.copies.entries.map((c) => ({ under, path: c.path, dir: c.dir })),
      ),
      read: builds
        ? null
        : [cwd, out, ...worktrees, ...(given.brain ? [given.brain] : [])],
      write: builds ? [...worktrees, out] : look ? [] : [out],
      keep: worktrees.map((w) => path.join(w, '.git')),
      commandEnv: {
        ...noPush,
        // The commands are the person's own and look for their settings where those are. Nothing leads them to the
        // folder of the call, which holds a copy of the provider settings.
        XDG_CONFIG_HOME:
          d.env.XDG_CONFIG_HOME || path.join(provider.home, '.config'),
        OPENCODE_TEST_HOME: '',
        ...(d.env.OPENCODE_CONFIG_DIR
          ? { OPENCODE_CONFIG_DIR: d.env.OPENCODE_CONFIG_DIR }
          : {}),
      },
    };
    await put('guard.json', guard);
    const plugin = await put('guard.js', GUARD_SOURCE);
    for (const [name, content] of Object.entries(SEED))
      await put(path.join('opencode', name), content);
    // As files and not in the configuration, where OpenCode fills in `{env:…}` and `{file:…}`.
    for (const a of theirs)
      await put(
        path.join('opencode', 'agent', `${a.name}.md`),
        agentFile(a, model),
      );
    await fs.mkdir(path.join(home, 'home'), { mode: 0o700 });
    if (builds)
      await fs.writeFile(contextOf(o), given.context, { mode: 0o600 });
    const instructions = builds
      ? [
          contextOf(o),
          ...(await instructionsOf(given.worktrees.map((w) => w.path))),
        ]
      : [];
    const deny = { '*': 'deny' };
    await put(path.join('opencode', 'opencode.json'), {
      ...provider.settings,
      model,
      small_model: model,
      default_agent: builds ? BUILDER : REVIEWER,
      share: 'disabled',
      autoupdate: false,
      lsp: false,
      formatter: false,
      snapshot: false,
      experimental: { continue_loop_on_deny: true },
      plugin: [plugin],
      ...(look
        ? { mcp: { [LOOK_SERVER]: { type: 'remote', ...look, oauth: false } } }
        : builds
          ? { mcp: withEnvironment(servers, guard.commandEnv) }
          : {}),
      instructions,
      ...(builds ? { skills: { paths: await packageSkills(worktrees) } } : {}),
      // Nothing is allowed here: the guard puts the rules in.
      permission: deny,
      agent: {
        ...(builds
          ? {
              [BUILDER]: { mode: 'primary', model, permission: deny },
              [HELPER]: {
                mode: 'subagent',
                model,
                description: 'Does a part of the work and reports back',
                permission: deny,
              },
              ...(given.brainAgent
                ? {
                    [BRAIN_AGENT]: {
                      mode: 'subagent',
                      model,
                      ...given.brainAgent,
                      permission: deny,
                    },
                  }
                : {}),
            }
          : { [REVIEWER]: { mode: 'primary', model, permission: deny } }),
        title: { disable: true },
      },
    });

    // Last of all: the builder itself can have written one in the call before.
    const blocked = builds && (await pluginBlock(model, given.worktrees));
    if (blocked) throw new Error(blocked);
    const cmd = d.platform.opencodeCommand(undefined, [
      'run',
      '--format',
      'json',
      '-m',
      model,
      ...(session === null
        ? ['--title', buildTitle(mark)]
        : ['--session', session]),
    ]);
    return {
      command: cmd.command,
      args: cmd.args,
      cwd,
      named: session ?? buildTitle(mark),
      secrets: [
        ...provider.keys,
        ...(look ? [look.headers.authorization] : []),
      ],
      follow: follower(guard.events),
      ready: () => existsSync(guard.ready),
      env: {
        ...(builds ? given.env : {}),
        ...cmd.env,
        ...(builds
          ? {
              SHELLIE_TASK_ID: o.task.id,
              MIAC_TASK_ID: o.task.id,
              SHELLIE_TERMINAL_ID: '',
            }
          : {}),
        ...noPush,
        PWD: cwd,
        XDG_CONFIG_HOME: home,
        OPENCODE_TEST_HOME: path.join(home, 'home'),
        OPENCODE_DISABLE_PROJECT_CONFIG: '1',
        OPENCODE_DISABLE_CLAUDE_CODE: '1',
        OPENCODE_DISABLE_AUTOUPDATE: '1',
        // Never empty: that is an error to OpenCode. `1` for the first would leave the guard out.
        OPENCODE_PURE: '0',
        OPENCODE_AUTO_SHARE: '0',
        OPENCODE_PERMISSION: '',
        OPENCODE_CONFIG: '',
        OPENCODE_CONFIG_CONTENT: '',
        // Empty, it would be read as the folder it stands in.
        ...(d.env.OPENCODE_CONFIG_DIR
          ? { OPENCODE_CONFIG_DIR: path.join(home, 'opencode') }
          : {}),
      },
    };
  }

  const clean = async (o: BuildAgentCall) => {
    const home = homes.get(o.out);
    homes.delete(o.out);
    await fs.rm(contextOf(o), { force: true });
    if (home) await remove(home);
  };

  return {
    name: BOT_AGENT_LABELS.opencode,
    program: 'opencode',
    newSession: () => null,
    sessionExists: async (id, o) => {
      const folder = await askOpencode(() => d.sessionFolder(id));
      return (
        folder !== null &&
        sameFolder(folder, terminalWorkspace(o.task, DEF).worktreePath)
      );
    },
    start: async (o, session, mark) => {
      if (!isOpencodeModel(o.model))
        throw new Error(`Not a model of ${BOT_AGENT_LABELS.opencode}`);
      await clean(o);
      await cleanLeftCalls();
      try {
        return await start(o, session, mark);
      } catch (e) {
        await clean(o);
        throw e;
      }
    },
    clean,
    listen: (o, _resumed, started) =>
      opencodeListener(reportKind(o), o.model, started.ready ?? (() => false)),
    tidy,
    saysGone: (why) => /session not found/i.test(why),
  };
}
