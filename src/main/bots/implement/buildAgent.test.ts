import { rulePaths } from '../../agents/claudeOutput';
import { noteCopy } from '../../agents/closedPlaces';
import { claudeSessionExists } from '../../services/claudeSessions';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeContext } from '../../../shared/naming';
import { shimSafePrompt } from '../../platform/windows';
import type { Repo } from '../../../shared/types';
import { endMarked } from '../../platform';
import { claudeSettingsFile } from '../../services/claudeTheme';
import { CLAUDE_UNATTENDED } from '../../agents/claudeUnattended';
import { runWithInput } from '../../agents/run';
import { createAgentLaunch } from '../../tasks/agentLaunch';
import { isWindows, testPlatform } from '../../test-helpers/shell';
import { testTask } from '../../test-helpers/task';
import { telemetryEnv } from '../../usage/telemetryEnv';
import { BotLimitReached } from '../opencodeBot';
import { createRunLogs } from '../runLog';
import {
  buildAgent,
  buildLogId,
  BUILD_TIMES,
  CALL_MARK,
  type BuildAgentCall,
  type BuildAgentDeps,
} from './buildAgent';
import { pushNowhere } from './buildCli';
import { BUILDER_DENY } from './claudeCli';
import type { AgentEnd } from './pipeline';

/** What the stand-in for Claude Code does, one after the other. */
type Act =
  | { say: unknown }
  | { raw: string }
  | { wait: number }
  | { write: string; text: string }
  /** Starts a process in a group of its own, as Claude Code does for each command, and writes its number. */
  | { leave: string }
  /** The same with a plain loop of a shell, whose environment macOS hides. */
  | { loop: string }
  | { stderr: string }
  | { exit: number };

let root: string;
let worktree: string;
let out: string;
let work: string;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-buildagent-')),
  );
  worktree = path.join(root, 'wt');
  out = path.join(root, 'call', 'out');
  work = path.join(root, 'call', 'work');
  for (const f of [worktree, work]) fs.mkdirSync(f, { recursive: true });
  fs.writeFileSync(path.join(worktree, '.env'), 'KEY=1');
});
afterEach(() =>
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 }),
);

const SHELL = fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh';
const SCRIPT = `const fs=require('node:fs');const path=require('node:path');const cp=require('node:child_process');
let input='';process.stdin.on('data',(d)=>(input+=d));process.stdin.on('end',async()=>{
fs.writeFileSync(path.join(__dirname,'call.json'),JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),input,env:process.env}));
for(const a of JSON.parse(fs.readFileSync(path.join(__dirname,'acts.json'),'utf8'))){
if('say' in a)process.stdout.write(JSON.stringify(a.say)+'\\n');
if('raw' in a)process.stdout.write(a.raw+'\\n');
if('stderr' in a)process.stderr.write(a.stderr+'\\n');
if('write' in a)fs.writeFileSync(a.write,a.text);
if('leave' in a){const c=cp.spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{detached:true,stdio:'ignore'});c.unref();fs.writeFileSync(a.leave,String(c.pid));}
if('loop' in a){const c=cp.spawn(${JSON.stringify(SHELL)},['-c','while true; do echo x; sleep 1; done'],{detached:true,stdio:'ignore'});c.unref();fs.appendFileSync(a.loop,c.pid+'\\n');}
if('wait' in a)await new Promise((r)=>setTimeout(r,a.wait));
if('exit' in a)process.exitCode=a.exit;
}});`;

const init = { type: 'system', subtype: 'init', session_id: 'new-1' };
const says = (id: string, content: unknown[], output = 10, over = {}) => ({
  type: 'assistant',
  session_id: 'new-1',
  parent_tool_use_id: null,
  message: {
    id,
    model: 'claude-haiku-5-5',
    content,
    usage: { input_tokens: 5, output_tokens: output },
  },
  ...over,
});
const uses = (id: string, name = 'Bash', input: unknown = {}) => ({
  type: 'tool_use',
  id,
  name,
  input,
});
const answers = (id: string) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id }] },
});
const result = (over: Record<string, unknown> = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  session_id: 'new-1',
  result: 'done',
  modelUsage: {
    'claude-haiku-5-5': { inputTokens: 100, outputTokens: 50 },
    'claude-sonnet-5-6': { inputTokens: 7, outputTokens: 3 },
  },
  ...over,
});

/** `endMarked` looks at the whole computer: another run of these tests beside this one has the same numbers. */
const ownMark = (mark: string) => `${mark}-${process.pid}`;

function make(
  acts: Act[],
  over: Partial<BuildAgentDeps> = {},
  launchOver: Partial<Parameters<typeof createAgentLaunch>[0]> = {},
) {
  fs.writeFileSync(path.join(root, 'claude.cjs'), SCRIPT);
  fs.writeFileSync(path.join(root, 'acts.json'), JSON.stringify(acts));
  const quoted = [process.execPath, path.join(root, 'claude.cjs')].map((s) =>
    isWindows ? `'${s.replaceAll("'", "''")}'` : `'${s}'`,
  );
  const real = testPlatform();
  const bases: (string | undefined)[] = [];
  const platform = {
    ...real,
    claudeCommand: (
      context: string | null,
      flags?: string[],
      base?: string,
    ) => {
      bases.push(base);
      return real.claudeCommand(context, flags, quoted.join(' '));
    },
  };
  const repo = {
    id: 'r1',
    name: 'shop',
    path: path.join(root, 'shop'),
    agentCommands: { claude: 'claude --permission-mode plan' },
  } as unknown as Repo;
  const order: string[] = [];
  const heard = {
    sessions: [] as string[],
    marks: [] as string[],
    used: [] as unknown[],
  };
  const task = testTask({ worktreePath: worktree });
  const logs = createRunLogs(path.join(root, 'logs'));
  let n = 0;
  const agent = buildAgent({
    remotes: async () => [],
    launch: createAgentLaunch({
      platform,
      repos: { find: () => repo, list: () => [repo] },
      git: { run: async () => '' },
      brainOf: () => null,
      copyOf: async () => [],
      discover: async () => ({
        found: [],
        skipped: 0,
        files: [{ path: '.env', tracked: false }],
        secretDirs: [],
      }),
      hasSecrets: () => false,
      sessionExists: (id) => id === 'old-1',
      claudeSettings: (o) => claudeSettingsFile(path.join(root, 'cfg'), o),
      brainAgentPlugin: () => null,
      terminalEnv: () => ({ FROM_MAIN: '1' }),
      colorScheme: () => null,
      receiverPort: () => 4319,
      usageDir: path.join(root, 'usage'),
      now: () => 0,
      ...launchOver,
    }),
    platform,
    run: (cmd, o) => {
      order.push('start');
      const mark = o.env?.[CALL_MARK];
      return runWithInput(
        cmd,
        mark ? { ...o, env: { ...o.env, [CALL_MARK]: ownMark(mark) } } : o,
      );
    },
    endMarked: (name, value) => endMarked(name, ownMark(value)),
    sessionExists: (id) => id === 'old-1',
    logs,
    newId: () => `new-${(n += 1)}`,
    ...over,
  });
  const call = (o: Partial<BuildAgentCall> = {}): Promise<AgentEnd> =>
    agent.run({
      kind: 'build',
      resume: null,
      timeLeftMs: 20_000,
      work,
      task,
      model: 'claude-code:haiku',
      prompt: 'Build "it".\nNow.',
      out,
      practising: false,
      log: { project: 'c1', id: buildLogId('b1', 'build', 1) },
      mask: (t: string) => t,
      heard: {
        session: async (id: string) => {
          order.push(`session ${id}`);
          heard.sessions.push(id);
        },
        mark: async (mark: string) => {
          order.push('mark');
          heard.marks.push(mark);
        },
        used: async (u: unknown) => {
          heard.used.push(u);
        },
      },
      signal: new AbortController().signal,
      ...o,
    } as BuildAgentCall);
  const started = () =>
    JSON.parse(fs.readFileSync(path.join(root, 'call.json'), 'utf8')) as {
      args: string[];
      cwd: string;
      input: string;
      env: Record<string, string>;
    };
  const settings = () => {
    const { args } = started();
    return JSON.parse(
      fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8'),
    );
  };
  return { call, started, settings, order, heard, task, logs, bases };
}

const REPORT = '{"result":"done"}';
const written = (): Act => ({
  write: path.join(out, 'report.json'),
  text: REPORT,
});
const good = (): Act[] => [{ say: init }, written(), { say: result() }];

describe('how the builder is started', () => {
  it('as an agent of the task that is asked nothing, with its deny rules and no push', async () => {
    const x = make(good());
    expect(await x.call()).toEqual({ end: 'report', text: REPORT });
    const { args, cwd, input } = x.started();
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(cwd).toBe(worktree);
    expect(input).toBe('Build "it".\nNow.');
    expect(after('--permission-mode')).toBe('bypassPermissions');
    expect(after('--output-format')).toBe('stream-json');
    expect(after('--model')).toBe('haiku');
    expect(after('--session-id')).toBe('new-1');
    // The person's own settings and their servers are left on, as in a tab.
    expect(args).not.toContain('--setting-sources');
    expect(args).not.toContain('--strict-mcp-config');
    // Never the repository's own start command.
    expect(x.bases).toEqual([undefined]);
    const { deny } = x.settings().permissions;
    expect(deny.slice(0, BUILDER_DENY.length)).toEqual(BUILDER_DENY);
    expect(deny).toContain('Bash(git push:*)');
    expect(deny).toContain('Read(./.env)');
    expect(deny).toContain('Bash(cat .env:*)');
    const told = after('--append-system-prompt');
    expect(told).not.toContain('wait for the user');
    const context = claudeContext(
      x.task,
      undefined,
      undefined,
      'You work on it by yourself: nobody watches or answers. The first message says what to do.',
    );
    // What the shell of Windows would read as its own is left out there, as in a tab.
    expect(told).toBe(
      process.platform === 'win32' ? shimSafePrompt(context) : context,
    );
  });

  it('saves the session before the process is there', async () => {
    const x = make(good());
    await x.call();
    expect(x.order).toEqual(['session new-1', 'mark', 'start']);
    expect(x.heard.marks).toEqual(['new-2']);
  });

  it('goes on in a session Claude Code still has, and says when it is gone', async () => {
    const x = make(good());
    expect(await x.call({ resume: 'old-1' })).toMatchObject({ end: 'report' });
    const { args } = x.started();
    expect(args[args.indexOf('--resume') + 1]).toBe('old-1');
    expect(args).not.toContain('--append-system-prompt');
    expect(x.settings().permissions.deny).toContain('Bash(git push:*)');
    // The stream names another session than the one that was asked for: that one is kept.
    expect(x.heard.sessions).toEqual(['new-1']);
    const y = make(good());
    expect(await y.call({ resume: 'other' })).toEqual({ end: 'session-gone' });
    expect(y.order).toEqual([]);
    const z = make([
      { stderr: 'No conversation found with session ID: old-1' },
      { exit: 1 },
    ]);
    expect(await z.call({ resume: 'old-1' })).toEqual({ end: 'session-gone' });
  });

  it('looks for the session where Claude Code keeps them', async () => {
    // The app's own function has a second argument: the folder to look in.
    const projects = path.join(root, 'claude', 'projects', 'any');
    fs.mkdirSync(projects, { recursive: true });
    fs.writeFileSync(path.join(projects, 'old-1.jsonl'), '');
    vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
    try {
      const x = make(good(), { sessionExists: claudeSessionExists });
      expect(await x.call({ resume: 'old-1' })).toMatchObject({
        end: 'report',
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('pushes nowhere, after what the environment tells git already', async () => {
    vi.stubEnv('GIT_CONFIG_COUNT', '1');
    vi.stubEnv('GIT_CONFIG_KEY_0', 'core.pager');
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'cat');
    vi.stubEnv('SHELLIE_TERMINAL_ID', 'someone-elses');
    try {
      const x = make(good());
      await x.call();
      expect(x.started().env).toMatchObject({
        GIT_CONFIG_COUNT: '4',
        GIT_CONFIG_KEY_0: 'core.pager',
        GIT_CONFIG_VALUE_0: 'cat',
        GIT_CONFIG_KEY_1: 'remote.origin.pushurl',
        GIT_CONFIG_VALUE_1: '',
        GIT_CONFIG_KEY_2: 'remote.origin.pushurl',
        GIT_CONFIG_VALUE_2: 'shellie-does-the-pushing://no',
        GIT_CONFIG_KEY_3: 'url.shellie-does-the-pushing://no/.pushInsteadOf',
        GIT_CONFIG_VALUE_3: '',
        FROM_MAIN: '1',
        SHELLIE_TASK_ID: 't1',
        SHELLIE_TERMINAL_ID: '',
      });
    } finally {
      vi.unstubAllEnvs();
    }
    for (const bad of [undefined, 'x', '-1', '1.5'])
      expect(pushNowhere([], { GIT_CONFIG_COUNT: bad }).GIT_CONFIG_COUNT).toBe(
        '3',
      );
  });

  it('pushes nowhere at each remote the task’s worktrees have, and does not start when those cannot be read', async () => {
    const x = make(good(), { remotes: async () => ['origin', 'my.fork'] });
    await x.call();
    const { env } = x.started();
    const n = Number(env.GIT_CONFIG_COUNT);
    expect(env).toMatchObject({
      [`GIT_CONFIG_KEY_${n - 3}`]: 'remote.my.fork.pushurl',
      [`GIT_CONFIG_VALUE_${n - 3}`]: '',
      [`GIT_CONFIG_KEY_${n - 2}`]: 'remote.my.fork.pushurl',
      [`GIT_CONFIG_VALUE_${n - 2}`]: 'shellie-does-the-pushing://no',
    });
    const y = make(good(), {
      remotes: async () => {
        throw new Error('not a repository');
      },
    });
    expect(await y.call()).toEqual({
      end: 'failed',
      reason: 'not a repository',
    });
  });

  it('pushes nowhere, whatever the settings of the person or the repository put in the environment', async () => {
    const put = (file: string, count: unknown) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(
        file,
        JSON.stringify({ env: { GIT_CONFIG_COUNT: count } }),
      );
    };
    const config = path.join(root, 'home');
    const env = { CLAUDE_CONFIG_DIR: config, GIT_CONFIG_COUNT: '1' };
    const at = async () => {
      const x = make(good(), { env });
      await x.call({ practising: true });
      const told = x.settings().env;
      const n = Number(told.GIT_CONFIG_COUNT) - 3;
      expect(told).toEqual({
        ...pushNowhere([], { GIT_CONFIG_COUNT: n }),
        ...CLAUDE_UNATTENDED,
        OTEL_METRICS_EXPORTER: 'none',
      });
      expect(x.started().env).toMatchObject(told);
      return n;
    };
    expect(await at()).toBe(1);
    put(path.join(config, 'settings.json'), '2');
    expect(await at()).toBe(2);
    put(path.join(worktree, '.claude', 'settings.json'), 3);
    expect(await at()).toBe(3);
    put(path.join(worktree, '.claude', 'settings.local.json'), '5');
    expect(await at()).toBe(5);
    // Claude Code reads the main checkout's local settings from a worktree too.
    const main = path.join(root, 'main');
    const gitDir = path.join(main, '.git', 'worktrees', 'wt');
    fs.mkdirSync(gitDir, { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'commondir'), '../..\n');
    fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${gitDir}\n`);
    put(path.join(main, '.claude', 'settings.local.json'), '6');
    expect(await at()).toBe(6);
    // As an editor on Windows saves it.
    fs.writeFileSync(
      path.join(config, 'settings.json'),
      '\uFEFF{"env":{"GIT_CONFIG_COUNT":"7"}}',
    );
    expect(await at()).toBe(7);
    fs.writeFileSync(path.join(config, 'settings.json'), 'no json');
    expect(await at()).toBe(6);
  });

  it('counts active time, but not while practising; the cost is told either way', async () => {
    const usual = telemetryEnv('t1', 4319, path.join(root, 'usage'));
    const x = make(good());
    await x.call();
    expect(x.started().env).toMatchObject(usual);
    await x.call({ practising: true });
    const { env } = x.started();
    expect(env.OTEL_METRICS_EXPORTER).toBe('none');
    expect(env).not.toHaveProperty('OTEL_EXPORTER_OTLP_METRICS_ENDPOINT');
    for (const k of [
      'OTEL_LOGS_EXPORTER',
      'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT',
      'OTEL_RESOURCE_ATTRIBUTES',
    ])
      expect(env[k]).toBe(usual[k]);
  });

  it('not at all when a rule may be missing, or with another agent', async () => {
    const ended = async (
      launchOver: Parameters<typeof make>[2],
      o: Partial<BuildAgentCall> = {},
    ) => {
      const x = make(good(), {}, launchOver);
      const end = await x.call(o);
      expect(x.order).toEqual([]);
      return end.end === 'failed' ? end.reason : end.end;
    };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unread = { discover: () => Promise.reject(new Error('EACCES')) };
    expect(await ended(unread)).toContain('could not look for the secret');
    expect(await ended(unread, { kind: 'review' })).toContain(
      'could not look for the secret',
    );
    expect(await ended({ claudeSettings: () => null })).toContain(
      'settings file',
    );
    expect(await ended({}, { model: 'opencode/x' })).toBe(
      'Only Claude Code can build and review',
    );
    vi.restoreAllMocks();
  });
});

describe('how the reviewer is started', () => {
  it('says in the log when the brain is closed to it', async () => {
    const copy = path.join(work, 'brain');
    fs.mkdirSync(path.join(copy, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(copy, '.claude', 'settings.json'),
      JSON.stringify({
        permissions: { deny: [`Read(${rulePaths(copy)[0]})`] },
      }),
    );
    noteCopy(copy, path.join(root, 'team-brain'));
    const x = make(good());
    await x.call({ kind: 'review' });
    expect((await x.logs.read('c1', 'b1-build-1')).log).toContain(
      'Closed to this run by settings on this computer: brain',
    );
  });

  it('from its own folder, reading only, with nothing of the person or the repository', async () => {
    fs.mkdirSync(path.join(worktree, '.claude'));
    fs.writeFileSync(
      path.join(worktree, '.claude', 'settings.local.json'),
      '{"permissions":{"allow":["Bash"]}}',
    );
    const x = make(good());
    expect(await x.call({ kind: 'review' })).toMatchObject({ end: 'report' });
    const { args, cwd, env } = x.started();
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(cwd).toBe(work);
    expect(after('--tools')).toBe('Read,Glob,Grep,Write');
    expect(after('--permission-mode')).toBe('dontAsk');
    expect(after('--setting-sources')).toBe('local');
    expect(after('--session-id')).toBe('new-1');
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--disable-slash-commands');
    expect(args.join(' ')).not.toMatch(/bypass|resume|Bash/);
    expect(env.OTEL_RESOURCE_ATTRIBUTES).toContain('t1');
    expect(env).not.toHaveProperty('FROM_MAIN');
    const s = x.settings();
    expect(s.disableAllHooks).toBe(true);
    expect(s.permissions.additionalDirectories).toEqual([worktree, work, out]);
    const p = (f: string) =>
      isWindows
        ? `//${f[0].toLowerCase()}${f.slice(2).replaceAll('\\', '/')}`
        : `/${f}`;
    expect(s.permissions.allow).toContain(`Read(${p(worktree)}/**)`);
    expect(
      s.permissions.allow.filter((r: string) => !r.startsWith('Read(')),
    ).toContain(`Edit(${p(out)}/**)`);
    expect(
      s.permissions.allow.some((r: string) =>
        r.startsWith(`Edit(${p(worktree)}`),
      ),
    ).toBe(false);
    expect(s.permissions.deny).toContain(`Edit(${p(worktree)}/**)`);
    expect(s.permissions.deny).toContain(`Read(${p(worktree)}/.shellie/**)`);
    expect(
      s.permissions.deny.some(
        (r: string) => r.startsWith('Read(//') && r.endsWith('/wt/.env)'),
      ),
    ).toBe(true);
  });

  it('looks at a log with one tool of Shellie and none that writes, and keeps no answer of it', async () => {
    const authorization = 'Bearer very-secret-of-this-look';
    const read = uses('t1', 'mcp__shellie__read_log', { log: 'dev/shop' });
    const x = make([
      { say: init },
      { say: says('m1', [read]) },
      {
        say: {
          type: 'user',
          message: {
            content: [
              { type: 'tool_result', tool_use_id: 't1', content: 'RAW-LINE' },
            ],
          },
        },
      },
      { say: says('m2', [{ type: 'text', text: '{"found":"Sum fails"}' }]) },
      { say: result({ result: '{"found":"Sum fails"}' }) },
    ]);
    const heard: string[] = [];
    const end = await x.call({
      kind: 'review',
      look: { url: 'http://127.0.0.1:1/mcp', headers: { authorization } },
      onLine: (l: string) => void heard.push(l),
    } as Partial<BuildAgentCall>);
    expect(end).toEqual({ end: 'report', text: '{"found":"Sum fails"}' });
    const { args } = x.started();
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(after('--tools')).toBe('Read,Glob,Grep');
    expect(after('--permission-mode')).toBe('dontAsk');
    expect(args).toContain('--strict-mcp-config');
    expect(args.join(' ')).not.toContain('very-secret');
    expect(JSON.parse(fs.readFileSync(after('--mcp-config'), 'utf8'))).toEqual({
      mcpServers: {
        shellie: {
          type: 'http',
          url: 'http://127.0.0.1:1/mcp',
          headers: { authorization },
        },
      },
    });
    const { allow } = x.settings().permissions;
    expect(allow).toContain('mcp__shellie__read_log');
    expect(allow.some((r: string) => r.startsWith('Edit('))).toBe(false);
    expect(heard.join()).toContain('Sum fails');
    expect(heard.join()).not.toContain('RAW-LINE');
  });

  it('never with settings in its own folder', async () => {
    fs.mkdirSync(path.join(work, '.claude'));
    const x = make(good());
    expect(await x.call({ kind: 'review' })).toMatchObject({ end: 'failed' });
    expect(x.order).toEqual([]);
  });
});

describe('the report', () => {
  it('is the file of this call, never one from before', async () => {
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'report.json'), '{"result":"old"}');
    const x = make([{ say: result() }]);
    expect(await x.call()).toEqual({ end: 'report', text: '' });
  });

  it('is never one the agent said earlier', async () => {
    const x = make([
      { say: says('m1', [{ type: 'text', text: REPORT }]) },
      { say: says('m2', [{ type: 'text', text: 'Done.' }]) },
      { say: result() },
    ]);
    expect(await x.call()).toEqual({ end: 'report', text: '' });
  });

  it('may be in a fence of any language, or in the result', async () => {
    const text = [
      '```ts',
      'const a = {};',
      '```',
      '```jsonc',
      '{"result":"done","n":1}',
      '```',
      '~~~JSON title="x"',
      '{"result":"done","n":2}',
      '~~~',
      '```sh',
      'npm test',
      '```',
    ].join('\n');
    const want = { end: 'report', text: '{"result":"done","n":2}' };
    const x = make([
      { say: says('m1', [{ type: 'text', text }]) },
      { say: result() },
    ]);
    expect(await x.call()).toEqual(want);
    const y = make([{ say: result({ result: text }) }]);
    expect(await y.call()).toEqual(want);
  });

  it('is the last JSON the agent said when there is no file', async () => {
    const say = (id: string, text: string, over = {}): Act => ({
      say: says(id, [{ type: 'text', text }], 10, over),
    });
    const x = make([
      say('m1', '```json\n{"result":"stuck"}\n```'),
      say(
        'm2',
        'See:\n```json\n{"result":"done","n":1}\n```\nor\n```json\n{"result":"done","n":2}\n```\n```json\n{"name":"shop"}\n```',
      ),
      say('m3', '{"result":"sub"}', { parent_tool_use_id: 'a1' }),
      { say: result({ result: 'All done.' }) },
    ]);
    expect(await x.call()).toEqual({
      end: 'report',
      text: '{"result":"done","n":2}',
    });
  });

  it('is never looked for in a worktree, whose files would be gone', async () => {
    const x = make(good());
    for (const bad of [worktree, path.join(worktree, 'out'), root])
      expect(await x.call({ out: bad })).toMatchObject({ end: 'failed' });
    expect(fs.existsSync(path.join(worktree, '.env'))).toBe(true);
    expect(x.order).toEqual([]);
  });
});

describe('what it used', () => {
  it('counts each message once as it comes, and every model in the end', async () => {
    const x = make([
      { say: init },
      { say: says('m1', [], 1) },
      { say: says('m1', [], 10) },
      { say: says('m2', [], 20) },
      written(),
      { say: result() },
    ]);
    await x.call();
    expect(x.heard.used.map((u) => (u as { tokens: number }).tokens)).toEqual([
      6, 15, 40, 160,
    ]);
  });

  it('tells the largest context of the agent itself, not of a helper', async () => {
    const of = (id: string, read: number, parent: string | null = null) => {
      const m = says(id, [], 1, { parent_tool_use_id: parent });
      m.message.usage = {
        input_tokens: 5,
        cache_read_input_tokens: read,
        output_tokens: 1,
      } as never;
      return { say: m };
    };
    const x = make([
      of('m1', 900),
      of('h1', 5000, 'tool-1'),
      of('m2', 100),
      written(),
      { say: result() },
    ]);
    await x.call();
    expect(x.heard.used.at(-1)).toMatchObject({ peak: 905 });
  });

  it('counts of a session that goes on only what is new', async () => {
    const x = make([
      { say: says('m9', [], 1) },
      written(),
      // The totals by model are of the whole session, `usage` is of this call.
      { say: result({ usage: { input_tokens: 5, output_tokens: 30 } }) },
    ]);
    await x.call({ resume: 'old-1' });
    expect(x.heard.used.at(-1)).toMatchObject({ tokens: 35 });
  });

  it('has the price of small requests when all of them are small', async () => {
    const usedOf = async (reads: number[]) => {
      const x = make([
        ...reads.map((read, i): Act => {
          const m = says(`m${i}`, [], 0);
          m.message.model = 'claude-haiku-5-5';
          m.message.usage = { cache_read_input_tokens: read } as never;
          return { say: m };
        }),
        written(),
        {
          say: result({
            usage: {
              cache_read_input_tokens: reads.reduce((n, r) => n + r, 0),
            },
          }),
        },
      ]);
      await x.call({ resume: 'old-1' });
      return x.heard.used.at(-1) as { tokens: number; eur: number };
    };
    const one = await usedOf([60_000]);
    // Together over 100K of input, where a request costs five times as much on this model.
    const three = await usedOf([60_000, 60_000, 60_000]);
    expect(three.tokens).toBe(180_000);
    expect(three.eur).toBeCloseTo(3 * one.eur, 6);
  });

  it('adds up the results of a session that goes on', async () => {
    const usage = { input_tokens: 5, output_tokens: 30 };
    const x = make([
      { say: says('m1', [], 1) },
      { say: result({ usage }) },
      { say: says('m2', [], 1) },
      written(),
      { say: result({ usage }) },
    ]);
    await x.call({ resume: 'old-1' });
    expect(x.heard.used.at(-1)).toMatchObject({ tokens: 70 });
  });

  it('counts once, with a price, when Claude Code itself writes the last message', async () => {
    const limit = says('m2', [{ type: 'text', text: 'Limit' }], 0);
    limit.message.model = '<synthetic>';
    const x = make([
      { say: says('m1', [], 1) },
      { say: limit },
      {
        say: result({
          is_error: true,
          api_error_status: 429,
          usage: { input_tokens: 5, output_tokens: 30 },
        }),
      },
      { exit: 1 },
    ]);
    expect(await x.call({ resume: 'old-1' })).toEqual({
      end: 'limit',
      unused: false,
    });
    expect(x.heard.used.at(-1)).toEqual({
      tokens: 35,
      newTokens: 35,
      eur: expect.any(Number),
      peak: 5,
    });
  });

  it('tells what a stopped one used', async () => {
    const x = make([{ say: says('m1', [], 10) }, { exit: 1 }]);
    expect(await x.call()).toMatchObject({ end: 'failed' });
    expect(x.heard.used.at(-1)).toMatchObject({ tokens: 15 });
  });

  it('reads the result after more than 4 MB, and a line of more than 64 kB', async () => {
    const big = 'x'.repeat(900_000);
    const x = make([
      ...Array.from({ length: 6 }, (_, i): Act => ({
        say: says(`m${i}`, [{ type: 'text', text: big }], 1),
      })),
      written(),
      { say: result() },
    ]);
    expect(await x.call()).toEqual({ end: 'report', text: REPORT });
    expect(x.heard.used.at(-1)).toMatchObject({ tokens: 160 });
  });
});

describe('how it ended', () => {
  it('at a limit of the subscription, in each way Claude Code says it', async () => {
    for (const over of [
      { result: "You've hit your 5-hour limit · resets 7:40pm" },
      { result: "You've hit your limit · resets 3pm" },
      { result: 'Claude AI usage limit reached|1765800000' },
      { result: 'API Error', api_error_status: 429 },
    ]) {
      const x = make([{ say: result({ is_error: true, ...over }) }]);
      expect(await x.call()).toEqual({ end: 'limit', unused: false });
    }
  });

  it('never at a limit because a file or a command spoke of one', async () => {
    const x = make([
      { say: says('m1', [{ type: 'text', text: 'usage limit reached' }]) },
      {
        say: result({
          is_error: true,
          result: 'Not logged in · Please run /login',
        }),
      },
      { exit: 1 },
    ]);
    expect(await x.call()).toEqual({
      end: 'failed',
      reason: 'Claude Code stopped: Not logged in · Please run /login',
    });
  });

  it('at a limit Claude Code only says on its error output', async () => {
    const x = make([
      { stderr: "You've hit your limit · resets 3pm" },
      { exit: 1 },
    ]);
    expect(await x.call()).toEqual({ end: 'limit', unused: false });
  });

  const tasks = (n: number): Act => ({
    say: {
      type: 'system',
      subtype: 'background_tasks_changed',
      tasks: Array.from({ length: n }, (_, i) => ({ task_id: `b${i}` })),
    },
  });
  const LEFT_RUNNING = {
    end: 'failed',
    reason: expect.stringContaining('in the background'),
  };

  it('only after the turn that follows a command in the background, however slow it begins', async () => {
    const times = { after: 400, background: 5000, quiet: 15_000 };
    const waiting = [tasks(1), { say: result({ result: 'Waiting.' }) }];
    // Between the end of the command and the new turn, and between the new turn and its first answer.
    for (const before of [
      [tasks(0), { wait: 1200 }, { say: init }],
      [tasks(0), { say: init }, { wait: 1200 }],
      // Another command still runs.
      [tasks(2), tasks(1), { say: init }, { wait: 1200 }, tasks(0)],
    ]) {
      const x = make([...waiting, ...before, written(), { say: result() }], {
        times,
      });
      expect(await x.call()).toEqual({ end: 'report', text: REPORT });
    }
    // The model never answers.
    const y = make(
      [...waiting, written(), tasks(0), { say: init }, { wait: 30_000 }],
      { times: { ...times, quiet: 1000 } },
    );
    expect(await y.call()).toMatchObject({
      end: 'failed',
      reason: expect.stringContaining('went quiet'),
    });
    // It stops in that turn.
    const z = make([...waiting, written(), tasks(0), { say: init }], { times });
    expect(await z.call()).toEqual({
      end: 'failed',
      reason: 'Claude Code stopped before it was done',
    });
  });

  it('cut off for a command left running, also when Claude Code itself stops waiting', async () => {
    const left = [tasks(1), written(), { say: result() }];
    for (const acts of [
      left,
      [...left, { exit: 1 }],
      [...left, tasks(0)],
      [...left, tasks(0), { exit: 1 }],
    ])
      expect(await make(acts).call()).toEqual(LEFT_RUNNING);
    // Claude Code waits ten minutes.
    expect(BUILD_TIMES.background).toBeLessThan(9 * 60_000);
    // A limit stays a limit.
    const limit = result({ is_error: true, api_error_status: 429 });
    expect(await make([tasks(1), { say: limit }, tasks(0)]).call()).toEqual({
      end: 'limit',
      unused: false,
    });
  });

  it('only after what runs in the background', async () => {
    const times = { after: 500, background: 1500, quiet: 15_000 };
    // It waits for its tests, goes on when they end, and only then writes its report.
    const x = make(
      [
        tasks(1),
        { say: result({ result: 'Waiting.' }) },
        { wait: 900 },
        tasks(0),
        { say: says('m2', [uses('t1')]) },
        { wait: 900 },
        { say: answers('t1') },
        ...good(),
      ],
      { times },
    );
    expect(await x.call()).toEqual({ end: 'report', text: REPORT });
    // A server never ends: that is no finished report, whichever limit comes first.
    const server: Act[] = [tasks(1), ...good(), { wait: 30_000 }];
    const y = make(server, { times });
    expect(await y.call()).toEqual(LEFT_RUNNING);
    const z = make(server, { times: { ...times, background: 15_000 } });
    expect(await z.call({ timeLeftMs: 1500 })).toEqual({ end: 'timeout' });
  });

  it('out of time', async () => {
    const x = make([{ say: init }, { wait: 30_000 }]);
    expect(await x.call({ timeLeftMs: 700 })).toEqual({ end: 'timeout' });
    const none = make(good());
    expect(await none.call({ timeLeftMs: 0 })).toEqual({ end: 'timeout' });
    expect(none.order).toEqual([]);
    const y = make([{ stderr: 'Request timed out' }, { exit: 1 }]);
    expect(await y.call()).toEqual({
      end: 'failed',
      reason: 'Claude Code stopped: Request timed out',
    });
  });

  it('quiet; not while a tool runs', async () => {
    const times = { quiet: 700 };
    const x = make([{ say: init }, { wait: 30_000 }], { times });
    expect(await x.call()).toMatchObject({
      end: 'failed',
      reason: expect.stringContaining('went quiet'),
    });
    const y = make(
      [
        { say: says('m1', [uses('t1')]) },
        { wait: 1500 },
        { say: answers('t1') },
        ...good(),
      ],
      { times },
    );
    expect(await y.call()).toMatchObject({ end: 'report' });
    // The tool answered, so the clock runs again.
    const z = make(
      [
        { say: says('m1', [uses('t1')]) },
        { say: answers('t1') },
        { wait: 30_000 },
      ],
      { times },
    );
    expect(await z.call()).toMatchObject({ end: 'failed' });
  });

  it('stopped: thrown, or a limit of Shellie’s own when that is why', async () => {
    const stop = async (reason?: unknown) => {
      const c = new AbortController();
      const x = make([{ say: init }, { wait: 30_000 }]);
      return x.call({
        signal: c.signal,
        onLine: () => c.abort(reason),
      });
    };
    await expect(stop('paused')).rejects.toThrow('stopped');
    expect(await stop(new BotLimitReached('x', 'whole'))).toEqual({
      end: 'limit',
      unused: true,
    });
    expect(await stop(new BotLimitReached('x', 'rest'))).toEqual({
      end: 'limit',
      unused: false,
    });
    expect(await stop(new BotLimitReached('x', 'nothing'))).toEqual({
      end: 'no-room',
    });
    const before = make(good());
    await expect(before.call({ signal: AbortSignal.abort() })).rejects.toThrow(
      'stopped',
    );
    expect(before.order).toEqual(['session new-1']);
  });

  it('done, also when something it left running keeps it from ending', async () => {
    const x = make([...good(), { wait: 30_000 }], { times: { after: 300 } });
    expect(await x.call()).toEqual({ end: 'report', text: REPORT });
  });

  it.skipIf(isWindows)('with every process it left', async () => {
    const pidFile = path.join(root, 'pid');
    const isAlive = () =>
      spawnSync('kill', ['-0', fs.readFileSync(pidFile, 'utf8')]).status === 0;
    const x = make([{ leave: pidFile }, ...good()]);
    await x.call();
    expect(x.started().env[CALL_MARK]).toBeTruthy();
    await vi.waitFor(() => expect(isAlive()).toBe(false));
    const c = new AbortController();
    const y = make([{ leave: pidFile }, { say: init }, { wait: 30_000 }]);
    await expect(
      y.call({ signal: c.signal, onLine: () => c.abort() }),
    ).rejects.toThrow('stopped');
    await vi.waitFor(() => expect(isAlive()).toBe(false));
  });
});

describe.skipIf(isWindows)('a shell loop it left running', () => {
  const pids = () => {
    const file = path.join(root, 'loops');
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').trim().split('\n').map(Number);
  };
  const alive = (pid: number) =>
    spawnSync('kill', ['-0', String(pid)]).status === 0;
  afterEach(() => {
    for (const pid of pids())
      if (alive(pid)) spawnSync('kill', ['-9', '--', `-${pid}`]);
  });
  // Only by its group: on Linux the mark would find it.
  const over = { endMarked: async () => undefined };
  const loop = (): Act => ({ loop: path.join(root, 'loops') });
  const ended = async () => {
    expect(pids()).toHaveLength(1);
    await vi.waitFor(() => expect(pids().filter(alive)).toEqual([]));
  };

  it('ends with a call that is done', async () => {
    const x = make(
      [
        { say: init },
        { say: says('m1', [uses('t1')]) },
        loop(),
        { wait: 1500 },
        { say: answers('t1') },
        written(),
        { say: result() },
      ],
      over,
    );
    expect(await x.call()).toEqual({ end: 'report', text: REPORT });
    await ended();
  });

  it('ends with a call that is stopped before anything was looked at', async () => {
    const c = new AbortController();
    const x = make(
      [{ say: init }, loop(), { raw: 'now' }, { wait: 30_000 }],
      over,
    );
    await expect(
      x.call({
        signal: c.signal,
        onLine: (l) => {
          if (l === 'now') c.abort();
        },
      }),
    ).rejects.toThrow('stopped');
    await ended();
  });

  it('ends with a call that is out of time', async () => {
    const x = make(
      [{ say: says('m1', [uses('t1')]) }, loop(), { wait: 30_000 }],
      over,
    );
    expect(await x.call({ timeLeftMs: 2500 })).toEqual({ end: 'timeout' });
    await ended();
  });
});

describe('its log', () => {
  it('gives a very long line whole to who reads it, and keeps the start', async () => {
    const lines: string[] = [];
    const text = `${'x'.repeat(60_000)} hunter2`;
    const x = make([
      { say: says('m1', [{ type: 'text', text }]) },
      { say: result() },
    ]);
    await x.call({
      mask: (t: string) => t.replaceAll('hunter2', '[KEY]'),
      onLine: (l) => lines.push(l),
    });
    expect(() => JSON.parse(lines[0]) as unknown).not.toThrow();
    expect(lines[0]).toContain('x [KEY]');
    const { log } = await x.logs.read('c1', 'b1-build-1');
    expect(log!.length).toBeLessThan(55_000);
  });

  it('holds every line and the report with the secret values taken out, and grows over the calls of a round', async () => {
    const secret = 'top"secret\nvalue';
    const mask = (t: string) => t.replaceAll(secret, '[KEY]');
    const lines: string[] = [];
    const x = make([
      { say: says('m1', [{ type: 'text', text: `it is ${secret}` }]) },
      { raw: 'a plain line' },
      {
        write: path.join(out, 'report.json'),
        text: JSON.stringify({ result: 'done', summary: secret }),
      },
      { say: result() },
    ]);
    const end = await x.call({
      mask,
      prompt: `prompt ${secret}`,
      onLine: (l) => lines.push(l),
    });
    expect(end).toEqual({
      end: 'report',
      text: '{"result":"done","summary":"[KEY]"}',
    });
    await x.call({ mask, prompt: 'the second' });
    const kept = await x.logs.read('c1', 'b1-build-1');
    expect(kept.log).toContain('prompt [KEY]');
    expect(kept.log).toContain('it is [KEY]');
    expect(kept.log).toContain('a plain line');
    expect(kept.log).toContain('the second');
    expect(kept.output).toContain('[KEY]');
    expect(lines).toHaveLength(3);
    expect(JSON.stringify([kept, lines])).not.toMatch(/top|secret/);
  });
});
